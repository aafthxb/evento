"""Certificate eligibility, PDF stamping (ReportLab + pypdf + Pillow), and chunked email delivery."""
from __future__ import annotations

import base64
from io import BytesIO
import ipaddress
import json
import logging
import math
from pathlib import Path
import re
import socket
import time
from urllib.parse import urlparse
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone
from PIL import Image
from pypdf import PdfReader, PdfWriter
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from core.models import AttendanceMode, Event, Registration, RegistrationStatus
from core.services.ticketing import default_cert_config

IST = ZoneInfo("Asia/Kolkata")
LANDSCAPE_A4 = landscape(A4)  # 841.89 x 595.28 pt
COLLEGE_TITLE = "WMO Arts and Science College"


def is_certificate_eligible(reg: Registration) -> tuple[bool, str]:
    """Enforce certificate eligibility (defense-in-depth for PRD AC #8)."""
    if reg.status != RegistrationStatus.ATTENDED:
        if reg.status == RegistrationStatus.PARTIAL:
            return (
                False,
                "Dual-session attendance incomplete: both Morning and Afternoon scans are required.",
            )
        return (False, "Certificate unlocks only after verified attendance.")

    if reg.event.attendance_mode == AttendanceMode.DUAL:
        if not (reg.morning_scanned_at and reg.afternoon_scanned_at):
            return (
                False,
                "Dual-session attendance incomplete: both Morning and Afternoon scans are required.",
            )

    return (True, "")


def build_cert_id(reg: Registration) -> str:
    clean_slug = re.sub(r"[^A-Z0-9]", "", (reg.event.slug or "EV").upper())[:6] or "EVENT"
    short_id = str(reg.id).split("-")[0].upper()
    return f"EV-CERT-{clean_slug}-{short_id}"


logger = logging.getLogger(__name__)

_MAX_MEDIA_FETCH_BYTES = 5 * 1024 * 1024  # 5 MB
_PRIVATE_MEDIA_SUBDIRS = ("payments/", "bug-reports/")


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _is_public_routable_url(raw_url: str) -> bool:
    """Allow only HTTPS URLs targeting configured Supabase public storage or globally routable hosts."""
    parsed = urlparse(raw_url)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https") or not parsed.hostname:
        return False

    hostname = parsed.hostname.lower().strip()
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").rstrip("/")
    public_bucket = getattr(settings, "SUPABASE_PUBLIC_BUCKET", "passiffy-public")
    if supabase_url:
        supa_prefix = f"{supabase_url}/storage/v1/object/public/{public_bucket}/"
        if raw_url.startswith(supa_prefix):
            return True
        if parsed.hostname.lower() == (urlparse(supabase_url).hostname or "").lower():
            # Block private/authenticated Supabase bucket paths from arbitrary template fetches
            return False

    if scheme != "https" and not getattr(settings, "DEBUG", False):
        return False

    # Reject literal private/loopback/link-local IPs
    try:
        ip = ipaddress.ip_address(hostname)
        return ip.is_global
    except ValueError:
        pass

    if hostname in ("localhost", "metadata.google.internal", "metadata"):
        return False

    try:
        addr_infos = socket.getaddrinfo(hostname, parsed.port or (443 if scheme == "https" else 80))
    except socket.gaierror:
        return False

    if not addr_infos:
        return False
    for info in addr_infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
            if not ip.is_global:
                return False
        except ValueError:
            return False
    return True


def load_media_bytes(url: str | None) -> tuple[bytes | None, str]:
    """Load bytes from safe local MEDIA_ROOT subdirs or SSRF-checked remote HTTP(S) URLs."""
    if not url:
        return (None, "")
    raw = url.strip()
    if not raw:
        return (None, "")

    media_prefix = (getattr(settings, "MEDIA_URL", "/media/") or "/media/").rstrip("/") + "/"
    rel_path: str | None = None

    if raw.startswith(media_prefix):
        rel_path = raw[len(media_prefix) :]
    else:
        parsed = urlparse(raw)
        if parsed.path.startswith(media_prefix) and parsed.hostname in {
            None,
            "localhost",
            "127.0.0.1",
            "testserver",
        }:
            rel_path = parsed.path[len(media_prefix) :]

    if rel_path is not None:
        normalized_rel = rel_path.lstrip("/").replace("\\", "/")
        if any(normalized_rel.startswith(prefix) for prefix in _PRIVATE_MEDIA_SUBDIRS):
            logger.warning("Blocked local private media path in PDF loader: %s", normalized_rel)
            return (None, "")
        media_root = Path(settings.MEDIA_ROOT).resolve()
        candidate = (media_root / normalized_rel).resolve()
        try:
            candidate.relative_to(media_root)
        except ValueError:
            return (None, "")
        if candidate.is_file():
            if candidate.stat().st_size > _MAX_MEDIA_FETCH_BYTES:
                return (None, "")
            ext = candidate.suffix.lower()
            ctype = {
                ".pdf": "application/pdf",
                ".png": "image/png",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".webp": "image/webp",
            }.get(ext, "application/octet-stream")
            return (candidate.read_bytes(), ctype)
        return (None, "")

    if raw.startswith("http://") or raw.startswith("https://"):
        if not _is_public_routable_url(raw):
            logger.warning("Blocked disallowed remote media URL in PDF loader: %s", raw[:160])
            return (None, "")
        try:
            opener = urllib.request.build_opener(_NoRedirectHandler())
            req = urllib.request.Request(raw, headers={"User-Agent": "Passiffy-PDF/1.0"})
            with opener.open(req, timeout=8) as resp:
                ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                data = resp.read(_MAX_MEDIA_FETCH_BYTES + 1)
                if len(data) > _MAX_MEDIA_FETCH_BYTES:
                    logger.warning("Remote media exceeded size limit in PDF loader: %s", raw[:160])
                    return (None, "")
                return (data, ctype)
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError):
            return (None, "")

    return (None, "")


def _resolve_font(family: str, weight: str | int | None) -> str:
    fam = (family or "").lower()
    is_bold = False
    try:
        is_bold = int(str(weight or "400")) >= 600
    except ValueError:
        is_bold = "bold" in str(weight or "").lower()

    if "mono" in fam or "courier" in fam:
        return "Courier-Bold" if is_bold else "Courier"
    if "georgia" in fam or "times" in fam or "serif" in fam:
        return "Times-Bold" if is_bold else "Times-Roman"
    return "Helvetica-Bold" if is_bold else "Helvetica"


def _hex_color(value: str | None, fallback: str = "#0F172A"):
    raw = (value or fallback).strip()
    try:
        return colors.HexColor(raw)
    except Exception:
        return colors.HexColor(fallback)


def _draw_corner_flourish(
    c: canvas.Canvas,
    tx: float,
    ty: float,
    sx: float,
    sy: float,
    scale: float,
):
    c.saveState()
    c.translate(tx, ty)
    c.scale(sx, sy)
    c.setStrokeColor(colors.HexColor("#8B6F47"))
    c.setLineWidth(1.6 * scale)
    p = c.beginPath()
    p.moveTo(0, 0)
    p.lineTo(42 * scale, 0)
    p.moveTo(0, 0)
    p.lineTo(0, -42 * scale)
    c.drawPath(p, stroke=1, fill=0)

    c.setStrokeColor(colors.HexColor("#B89352"))
    c.setLineWidth(1.0 * scale)
    p2 = c.beginPath()
    p2.moveTo(6 * scale, -6 * scale)
    p2.lineTo(30 * scale, -6 * scale)
    p2.moveTo(6 * scale, -6 * scale)
    p2.lineTo(6 * scale, -30 * scale)
    c.drawPath(p2, stroke=1, fill=0)

    c.setFillColor(colors.HexColor("#8B6F47"))
    c.rect(0, -5 * scale, 5 * scale, 5 * scale, stroke=0, fill=1)
    c.circle(10 * scale, -10 * scale, 2.2 * scale, stroke=0, fill=1)
    c.restoreState()


def _draw_custom_bg_certificate_overlay(
    c: canvas.Canvas,
    width: float,
    height: float,
    config: dict,
):
    """Subtle translucent preset framing rendered over a custom background image."""
    preset = str(config.get("preset") or "collegiate").lower()
    sx = width / 700.0
    sy = height / 495.0
    sc = (sx + sy) / 2.0

    c.saveState()
    if hasattr(c, "setStrokeAlpha"):
        c.setStrokeAlpha(0.58)
    if hasattr(c, "setFillAlpha"):
        c.setFillAlpha(0.55)

    if preset == "minimal":
        c.setStrokeColor(colors.HexColor("#CBD5E1"))
        c.setLineWidth(1.0 * sc)
        c.rect(18 * sx, 18 * sy, width - 36 * sx, height - 36 * sy, stroke=1, fill=0)
        c.setFillColor(colors.HexColor("#1D4ED8"))
        c.rect(18 * sx, 18 * sy, 4.5 * sx, height - 36 * sy, stroke=0, fill=1)
    elif preset == "classic":
        c.setStrokeColor(colors.HexColor("#334155"))
        c.setLineWidth(2.0 * sc)
        c.rect(14 * sx, 14 * sy, width - 28 * sx, height - 28 * sy, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#B89352"))
        c.setLineWidth(1.2 * sc)
        c.rect(21 * sx, 21 * sy, width - 42 * sx, height - 42 * sy, stroke=1, fill=0)
        _draw_corner_flourish(c, 24 * sx, height - 24 * sy, 1, 1, sc)
        _draw_corner_flourish(c, width - 24 * sx, height - 24 * sy, -1, 1, sc)
        _draw_corner_flourish(c, 24 * sx, 24 * sy, 1, -1, sc)
        _draw_corner_flourish(c, width - 24 * sx, 24 * sy, -1, -1, sc)
    else:
        # Collegiate
        c.setStrokeColor(colors.HexColor("#1E3A8A"))
        c.setLineWidth(3.0 * sc)
        c.rect(14 * sx, 14 * sy, width - 28 * sx, height - 28 * sy, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#1D4ED8"))
        c.setLineWidth(1.0 * sc)
        c.rect(22 * sx, 22 * sy, width - 44 * sx, height - 44 * sy, stroke=1, fill=0)
        c.setFillColor(colors.HexColor("#1E3A8A"))
        c.rect(14 * sx, height - 22 * sy, width - 28 * sx, 8 * sy, stroke=0, fill=1)
        sq = 12 * sc
        c.rect(14 * sx, height - 14 * sy - sq, sq, sq, stroke=0, fill=1)
        c.rect(width - 14 * sx - sq, height - 14 * sy - sq, sq, sq, stroke=0, fill=1)
        c.rect(14 * sx, 14 * sy, sq, sq, stroke=0, fill=1)
        c.rect(width - 14 * sx - sq, 14 * sy, sq, sq, stroke=0, fill=1)

    c.restoreState()


def _draw_default_certificate_chrome(c: canvas.Canvas, width: float, height: float, config: dict):
    preset = str(config.get("preset") or "collegiate").lower()
    sx = width / 700.0
    sy = height / 495.0
    sc = (sx + sy) / 2.0
    cx = width / 2.0
    sig_y = height - 412.0 * sy

    if preset == "minimal":
        c.setFillColor(colors.HexColor("#FFFFFF"))
        c.rect(0, 0, width, height, stroke=0, fill=1)

        # Ultra-clean hairline outer frame
        c.setStrokeColor(colors.HexColor("#E2E8F0"))
        c.setLineWidth(1.0 * sc)
        c.rect(18 * sx, 18 * sy, width - 36 * sx, height - 36 * sy, stroke=1, fill=0)

        # Single refined vertical royal-blue accent bar on the left
        c.setFillColor(colors.HexColor("#1D4ED8"))
        c.rect(18 * sx, 18 * sy, 4.5 * sx, height - 36 * sy, stroke=0, fill=1)

        # Short top-center accent bar
        c.rect(cx - 24 * sx, height - 64.5 * sy, 48 * sx, 2.5 * sy, stroke=0, fill=1)

        # Eyebrow, heading & subtle rule
        c.setFillColor(colors.HexColor("#64748B"))
        c.setFont("Helvetica-Bold", 9.5 * sc)
        c.drawCentredString(cx, height - 90 * sy, COLLEGE_TITLE.upper())

        c.setFillColor(colors.HexColor("#0F172A"))
        c.setFont("Helvetica-Bold", 24 * sc)
        c.drawCentredString(cx, height - 128 * sy, "Certificate of Participation")

        c.setStrokeColor(colors.HexColor("#CBD5E1"))
        c.setLineWidth(0.9 * sc)
        c.line(cx - 64 * sx, height - 148 * sy, cx + 64 * sx, height - 148 * sy)

        c.setFillColor(colors.HexColor("#64748B"))
        c.setFont("Helvetica", 11.5 * sc)
        c.drawCentredString(cx, height - 175 * sy, "Proudly presented to")

        c.setFont("Helvetica", 10.5 * sc)
        c.drawCentredString(cx, height - 320 * sy, "in recognition of active participation in")

        # Clean hairline signature baselines
        c.setStrokeColor(colors.HexColor("#CBD5E1"))
        c.setLineWidth(0.9 * sc)
        c.line(64 * sx, sig_y, 210 * sx, sig_y)
        c.line(424 * sx, sig_y, 576 * sx, sig_y)

        # Minimal bottom-right gallery mark
        c.setFillColor(colors.HexColor("#94A3B8"))
        c.rect(width - 50 * sx, 40.5 * sy, 12 * sx, 1.5 * sy, stroke=0, fill=1)
        return

    if preset == "classic":
        # Archival ivory stock + inner parchment mat
        c.setFillColor(colors.HexColor("#FAF6EC"))
        c.rect(0, 0, width, height, stroke=0, fill=1)
        c.setFillColor(colors.HexColor("#FFFDF8"))
        c.rect(28 * sx, 28 * sy, width - 56 * sx, height - 56 * sy, stroke=0, fill=1)

        # Triple archival border
        c.setStrokeColor(colors.HexColor("#334155"))
        c.setLineWidth(3.0 * sc)
        c.rect(14 * sx, 14 * sy, width - 28 * sx, height - 28 * sy, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#B89352"))
        c.setLineWidth(1.35 * sc)
        c.rect(21 * sx, 21 * sy, width - 42 * sx, height - 42 * sy, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#D8C39A"))
        c.setLineWidth(0.75 * sc)
        c.rect(28 * sx, 28 * sy, width - 56 * sx, height - 56 * sy, stroke=1, fill=0)

        # Ornate corner brackets
        _draw_corner_flourish(c, 24 * sx, height - 24 * sy, 1, 1, sc)
        _draw_corner_flourish(c, width - 24 * sx, height - 24 * sy, -1, 1, sc)
        _draw_corner_flourish(c, 24 * sx, 24 * sy, 1, -1, sc)
        _draw_corner_flourish(c, width - 24 * sx, 24 * sy, -1, -1, sc)

        # Top classical lozenge motif & wing rules
        motif_y = height - 62 * sy
        c.setStrokeColor(colors.HexColor("#B89352"))
        c.setLineWidth(0.9 * sc)
        c.line(cx - 150 * sx, motif_y, cx - 26 * sx, motif_y)
        c.line(cx + 26 * sx, motif_y, cx + 150 * sx, motif_y)
        loz = c.beginPath()
        loz.moveTo(cx, motif_y + 13 * sy)
        loz.lineTo(cx + 13 * sx, motif_y)
        loz.lineTo(cx, motif_y - 13 * sy)
        loz.lineTo(cx - 13 * sx, motif_y)
        loz.close()
        c.setFillColor(colors.HexColor("#FAF6EC"))
        c.setStrokeColor(colors.HexColor("#8B6F47"))
        c.setLineWidth(1.2 * sc)
        c.drawPath(loz, stroke=1, fill=1)
        c.setFillColor(colors.HexColor("#8B6F47"))
        c.circle(cx, motif_y, 2.2 * sc, stroke=0, fill=1)

        # Classical serif heading stack
        c.setFillColor(colors.HexColor("#8B6F47"))
        c.setFont("Times-Bold", 9.5 * sc)
        c.drawCentredString(cx, height - 95 * sy, COLLEGE_TITLE.upper())

        c.setFillColor(colors.HexColor("#1E293B"))
        c.setFont("Times-Bold", 26 * sc)
        c.drawCentredString(cx, height - 130 * sy, "Certificate of Participation")

        c.setStrokeColor(colors.HexColor("#B89352"))
        c.setLineWidth(1.1 * sc)
        c.line(cx - 120 * sx, height - 148 * sy, cx + 120 * sx, height - 148 * sy)
        c.setStrokeColor(colors.HexColor("#D8C39A"))
        c.setLineWidth(0.65 * sc)
        c.line(cx - 84 * sx, height - 152 * sy, cx + 84 * sx, height - 152 * sy)

        c.setFillColor(colors.HexColor("#57534E"))
        c.setFont("Times-Italic", 12 * sc)
        c.drawCentredString(cx, height - 175 * sy, "This certificate is proudly presented to")

        c.setFont("Times-Italic", 11 * sc)
        c.drawCentredString(cx, height - 320 * sy, "in recognition of active participation in")

        # Balanced bronze signature baseline rules
        c.setStrokeColor(colors.HexColor("#8B6F47"))
        c.setLineWidth(0.95 * sc)
        c.line(64 * sx, sig_y, 214 * sx, sig_y)
        c.line(424 * sx, sig_y, 576 * sx, sig_y)

        # Archival scalloped gold seal medallion with twin ribbon tails
        seal_cy = sig_y - 2 * sy
        left_rib = c.beginPath()
        left_rib.moveTo(cx - 11 * sx, seal_cy - 14 * sy)
        left_rib.lineTo(cx - 17 * sx, seal_cy - 38 * sy)
        left_rib.lineTo(cx - 9 * sx, seal_cy - 33 * sy)
        left_rib.lineTo(cx - 2 * sx, seal_cy - 39 * sy)
        left_rib.lineTo(cx - 2 * sx, seal_cy - 14 * sy)
        left_rib.close()
        c.setFillColor(colors.HexColor("#8B6F47"))
        c.drawPath(left_rib, stroke=0, fill=1)

        right_rib = c.beginPath()
        right_rib.moveTo(cx + 11 * sx, seal_cy - 14 * sy)
        right_rib.lineTo(cx + 17 * sx, seal_cy - 38 * sy)
        right_rib.lineTo(cx + 9 * sx, seal_cy - 33 * sy)
        right_rib.lineTo(cx + 2 * sx, seal_cy - 39 * sy)
        right_rib.lineTo(cx + 2 * sx, seal_cy - 14 * sy)
        right_rib.close()
        c.setFillColor(colors.HexColor("#7A5F3B"))
        c.drawPath(right_rib, stroke=0, fill=1)

        seal = c.beginPath()
        spikes = 16
        outer_r = 23 * sc
        inner_r = 19.5 * sc
        for i in range(spikes * 2):
            r = outer_r if i % 2 == 0 else inner_r
            ang = (math.pi * i) / spikes - math.pi / 2
            px = cx + r * math.cos(ang)
            py = seal_cy + r * math.sin(ang)
            if i == 0:
                seal.moveTo(px, py)
            else:
                seal.lineTo(px, py)
        seal.close()
        c.setFillColor(colors.HexColor("#B89352"))
        c.setStrokeColor(colors.HexColor("#8B6F47"))
        c.setLineWidth(0.9 * sc)
        c.drawPath(seal, stroke=1, fill=1)

        c.setStrokeColor(colors.HexColor("#8B6F47"))
        c.setLineWidth(0.85 * sc)
        c.circle(cx, seal_cy, 16 * sc, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#FFFDF8"))
        c.setLineWidth(0.75 * sc)
        c.circle(cx, seal_cy, 12 * sc, stroke=1, fill=0)
        return

    # Collegiate default
    c.setFillColor(colors.HexColor("#F8FBFF"))
    c.rect(0, 0, width, height, stroke=0, fill=1)
    c.setFillColor(colors.HexColor("#FFFFFF"))
    c.rect(28 * sx, 28 * sy, width - 56 * sx, height - 56 * sy, stroke=0, fill=1)

    # Deep navy outer border + royal-blue inner border + pinstripe
    c.setStrokeColor(colors.HexColor("#1E3A8A"))
    c.setLineWidth(3.5 * sc)
    c.rect(14 * sx, 14 * sy, width - 28 * sx, height - 28 * sy, stroke=1, fill=0)
    c.setStrokeColor(colors.HexColor("#1D4ED8"))
    c.setLineWidth(1.0 * sc)
    c.rect(22 * sx, 22 * sy, width - 44 * sx, height - 44 * sy, stroke=1, fill=0)
    c.setStrokeColor(colors.HexColor("#BFDBFE"))
    c.setLineWidth(0.75 * sc)
    c.rect(27 * sx, 27 * sy, width - 54 * sx, height - 54 * sy, stroke=1, fill=0)

    # Top accent bar + corner accent blocks
    c.setFillColor(colors.HexColor("#1E3A8A"))
    c.rect(14 * sx, height - 26 * sy, width - 28 * sx, 12 * sy, stroke=0, fill=1)
    sq = 14 * sc
    c.rect(14 * sx, height - 14 * sy - sq, sq, sq, stroke=0, fill=1)
    c.rect(width - 14 * sx - sq, height - 14 * sy - sq, sq, sq, stroke=0, fill=1)
    c.rect(14 * sx, 14 * sy, sq, sq, stroke=0, fill=1)
    c.rect(width - 14 * sx - sq, 14 * sy, sq, sq, stroke=0, fill=1)

    # Centered heraldic shield / crest motif
    crest_y = height - 62 * sy
    c.setStrokeColor(colors.HexColor("#93C5FD"))
    c.setLineWidth(1.0 * sc)
    c.line(cx - 165 * sx, crest_y, cx - 32 * sx, crest_y)
    c.line(cx + 32 * sx, crest_y, cx + 165 * sx, crest_y)
    c.setFillColor(colors.HexColor("#1D4ED8"))
    c.circle(cx - 32 * sx, crest_y, 2 * sc, stroke=0, fill=1)
    c.circle(cx + 32 * sx, crest_y, 2 * sc, stroke=0, fill=1)

    shield = c.beginPath()
    shield.moveTo(cx, height - 40 * sy)
    shield.lineTo(cx + 18 * sx, height - 46 * sy)
    shield.lineTo(cx + 18 * sx, height - 63 * sy)
    shield.curveTo(
        cx + 18 * sx, height - 75 * sy,
        cx + 8 * sx, height - 81 * sy,
        cx, height - 85 * sy,
    )
    shield.curveTo(
        cx - 8 * sx, height - 81 * sy,
        cx - 18 * sx, height - 75 * sy,
        cx - 18 * sx, height - 63 * sy,
    )
    shield.lineTo(cx - 18 * sx, height - 46 * sy)
    shield.close()
    c.setFillColor(colors.HexColor("#1E3A8A"))
    c.setStrokeColor(colors.HexColor("#93C5FD"))
    c.setLineWidth(1.2 * sc)
    c.drawPath(shield, stroke=1, fill=1)

    gem = c.beginPath()
    gem.moveTo(cx, crest_y + 9 * sy)
    gem.lineTo(cx + 5 * sx, crest_y)
    gem.lineTo(cx, crest_y - 9 * sy)
    gem.lineTo(cx - 5 * sx, crest_y)
    gem.close()
    c.setFillColor(colors.HexColor("#93C5FD"))
    c.drawPath(gem, stroke=0, fill=1)
    c.setFillColor(colors.white)
    c.circle(cx, crest_y, 2.2 * sc, stroke=0, fill=1)

    # Academic eyebrow & certificate title
    c.setFillColor(colors.HexColor("#1D4ED8"))
    c.setFont("Helvetica-Bold", 10 * sc)
    c.drawCentredString(cx, height - 101 * sy, COLLEGE_TITLE.upper())

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Times-Bold", 24 * sc)
    c.drawCentredString(cx, height - 134 * sy, "CERTIFICATE OF PARTICIPATION")

    c.setStrokeColor(colors.HexColor("#1D4ED8"))
    c.setLineWidth(1.5 * sc)
    c.line(cx - 110 * sx, height - 148 * sy, cx + 110 * sx, height - 148 * sy)

    c.setFillColor(colors.HexColor("#475569"))
    c.setFont("Helvetica", 11.5 * sc)
    c.drawCentredString(cx, height - 175 * sy, "This certificate is proudly presented to")

    c.setFont("Helvetica", 11 * sc)
    c.drawCentredString(cx, height - 320 * sy, "for actively participating in")

    # Balanced signature baseline rules & small center emblem
    c.setStrokeColor(colors.HexColor("#64748B"))
    c.setLineWidth(1.0 * sc)
    c.line(64 * sx, sig_y, 214 * sx, sig_y)
    c.line(424 * sx, sig_y, 576 * sx, sig_y)

    c.setFillColor(colors.HexColor("#EFF6FF"))
    c.setStrokeColor(colors.HexColor("#1E3A8A"))
    c.setLineWidth(1.2 * sc)
    c.circle(cx, sig_y - 8 * sy, 14 * sc, stroke=1, fill=1)
    c.setFillColor(colors.HexColor("#1E3A8A"))
    c.circle(cx, sig_y - 8 * sy, 3.5 * sc, stroke=0, fill=1)


def _resolve_qr_size(field: dict, default: float = 88.0) -> float:
    for key in ("qrSize", "size", "width"):
        val = field.get(key)
        if val is None or isinstance(val, bool):
            continue
        try:
            parsed = float(val)
        except (TypeError, ValueError):
            continue
        if parsed > 0:
            return max(48.0, min(240.0, parsed))
    return default


def _stamp_fields(
    c: canvas.Canvas,
    width: float,
    height: float,
    config: dict,
    values: dict[str, str],
):
    base_w = float(config.get("width") or 700)
    base_h = float(config.get("height") or 495)
    scale_x = width / base_w if base_w > 0 else 1.0
    scale_y = height / base_h if base_h > 0 else 1.0

    fields = config.get("fields") or []
    for field in fields:
        if not field.get("enabled", True):
            continue
        key = str(field.get("key") or "")
        if key == "qr_code":
            qr_val = (values.get("qr_code") or values.get("cert_id") or "").strip()
            if not qr_val:
                continue
            scale = (scale_x + scale_y) / 2.0
            logical_qr = _resolve_qr_size(field, default=88.0)
            qr_pt = logical_qr * scale
            pad_pt = 6.0 * scale
            box_pt = qr_pt + pad_pt * 2

            max_box = max(24.0, min(width, height) - 8.0)
            if box_pt > max_box:
                box_pt = max_box
                qr_pt = max(16.0, box_pt - pad_pt * 2)

            align = str(field.get("align") or "left").lower()
            raw_x_pt = float(field.get("x") or 0) * scale_x
            if align == "center":
                raw_x_pt -= box_pt / 2.0
            elif align == "right":
                raw_x_pt -= box_pt
            x_pt = max(4.0, min(max(4.0, width - box_pt - 4.0), raw_x_pt))

            raw_y_pt = height - (float(field.get("y") or 0) * scale_y) - box_pt
            y_pt = max(4.0, min(max(4.0, height - box_pt - 4.0), raw_y_pt))

            c.saveState()
            c.setFillColor(colors.white)
            c.setStrokeColor(colors.HexColor("#C7DBFA"))
            c.setLineWidth(0.75)
            c.rect(x_pt, y_pt, box_pt, box_pt, stroke=1, fill=1)
            c.restoreState()

            qr_widget = qr.QrCodeWidget(qr_val)
            bounds = qr_widget.getBounds()
            bw = bounds[2] - bounds[0]
            bh = bounds[3] - bounds[1]
            drawing = Drawing(
                qr_pt,
                qr_pt,
                transform=[qr_pt / bw, 0, 0, qr_pt / bh, 0, 0],
            )
            drawing.add(qr_widget)
            renderPDF.draw(drawing, c, x_pt + pad_pt, y_pt + pad_pt)
            continue

        text = values.get(key, "")
        if key in ("roll_number", "register_no"):
            text = values.get("roll_number", "")
            if not text.strip():
                continue
            text = f"Roll No: {text.strip()}"
        elif key == "signature_seal" and not text:
            text = str(field.get("placeholder") or "Principal · Coordinator")
        elif not text:
            placeholder = str(field.get("placeholder") or "")
            if placeholder and not (placeholder.startswith("{{") and placeholder.endswith("}}")):
                text = placeholder
        if not text:
            continue

        x_pt = float(field.get("x") or 0) * scale_x
        raw_y = float(field.get("y") or 0)
        font_size = max(8.0, float(field.get("fontSize") or 14) * ((scale_x + scale_y) / 2))
        y_pt = height - (raw_y * scale_y) - (font_size * 0.35)

        font_name = _resolve_font(str(field.get("fontFamily") or "Helvetica"), field.get("fontWeight"))
        c.setFont(font_name, font_size)
        c.setFillColor(_hex_color(field.get("color"), "#0F172A"))

        align = str(field.get("align") or "left").lower()
        if align == "center":
            c.drawCentredString(x_pt, y_pt, text)
        elif align == "right":
            c.drawRightString(x_pt, y_pt, text)
        else:
            c.drawString(x_pt, y_pt, text)


def generate_certificate_pdf(
    reg: Registration,
    *,
    cached_template: tuple[bytes | None, str] | None = None,
) -> bytes:
    """Render a Landscape A4 certificate PDF for an eligible attended registration."""
    event = reg.event
    student = reg.student
    config = event.cert_config_json if event.cert_config_json else default_cert_config()
    page_w, page_h = LANDSCAPE_A4

    cert_id = build_cert_id(reg)
    local_start = event.start_at.astimezone(IST)
    venue = "Online" if event.event_mode == "online" else (event.venue or "Campus")
    ticket_label = reg.ticket.name if reg.ticket_id else "Participant"

    values = {
        "cert_id": cert_id,
        "qr_code": reg.qr_token or cert_id,
        "attendee_name": student.full_name,
        "program_dept_year": student.academic_label or student.department_name or "Student",
        "roll_number": student.roll_number or "",
        "event_title": event.title,
        "competition_tier": ticket_label,
        "date_venue": f"{local_start.strftime('%b %d, %Y')} · {venue}",
        "issue_date": timezone.now().astimezone(IST).strftime("%b %d, %Y"),
        "signature_seal": "Principal · Coordinator",
    }

    template_bytes, template_ctype = (
        cached_template
        if cached_template is not None
        else load_media_bytes(event.cert_template_url)
    )
    is_pdf_template = bool(
        template_bytes
        and (
            template_ctype == "application/pdf"
            or (event.cert_template_url or "").lower().split("?")[0].endswith(".pdf")
            or template_bytes[:4] == b"%PDF"
        )
    )

    if is_pdf_template and template_bytes is not None:
        # Stamp transparent overlay onto page 0 of the custom PDF template
        overlay_buf = BytesIO()
        overlay_canvas = canvas.Canvas(overlay_buf, pagesize=(page_w, page_h))
        reader = PdfReader(BytesIO(template_bytes))
        base_page = reader.pages[0]
        pw = float(base_page.mediabox.width)
        ph = float(base_page.mediabox.height)
        overlay_canvas.setPageSize((pw, ph))
        _stamp_fields(overlay_canvas, pw, ph, config, values)
        overlay_canvas.save()
        overlay_buf.seek(0)

        overlay_reader = PdfReader(overlay_buf)
        base_page.merge_page(overlay_reader.pages[0])
        writer = PdfWriter()
        writer.add_page(base_page)
        out_buf = BytesIO()
        writer.write(out_buf)
        return out_buf.getvalue()

    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=(page_w, page_h))
    c.setTitle(f"Certificate — {student.full_name} — {event.title}")
    c.setAuthor(COLLEGE_TITLE)

    drawn_bg = False
    if template_bytes:
        try:
            pil_img = Image.open(BytesIO(template_bytes)).convert("RGB")
            img_reader = ImageReader(pil_img)
            c.drawImage(img_reader, 0, 0, width=page_w, height=page_h, preserveAspectRatio=False)
            drawn_bg = True
        except Exception:
            drawn_bg = False

    if not drawn_bg:
        _draw_default_certificate_chrome(c, page_w, page_h, config)
    elif bool(config.get("showPresetOverlay")):
        _draw_custom_bg_certificate_overlay(c, page_w, page_h, config)

    _stamp_fields(c, page_w, page_h, config, values)
    c.showPage()
    c.save()
    return buf.getvalue()


def _send_via_resend(
    *,
    recipient: str,
    subject: str,
    text_body: str,
    filename: str,
    pdf_bytes: bytes,
) -> None:
    api_key = (getattr(settings, "RESEND_API_KEY", "") or "").strip()
    from_email = getattr(settings, "DEFAULT_FROM_EMAIL", "Passiffy <noreply@passiffy.local>")
    payload = {
        "from": from_email,
        "to": [recipient],
        "subject": subject,
        "text": text_body,
        "attachments": [
            {
                "filename": filename,
                "content": base64.b64encode(pdf_bytes).decode("ascii"),
            }
        ],
    }
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "Passiffy-Certs/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        if resp.status not in (200, 201, 202):
            raise RuntimeError(f"Resend API returned status {resp.status}.")


def send_certificate_email_batch(
    event: Event,
    *,
    batch_size: int = 15,
    resend_already_sent: bool = False,
    rate_limit_delay_ms: int = 0,
) -> dict:
    """Chunked, rate-limited certificate email delivery safe for Vercel serverless timeouts."""
    safe_batch = max(1, min(20, int(batch_size or 15)))

    eligible_qs = (
        Registration.objects.filter(
            event_id=event.id,
            status=RegistrationStatus.ATTENDED,
        )
        .select_related("event", "event__community", "student", "student__department", "ticket")
        .order_by("created_at", "id")
    )
    if event.attendance_mode == AttendanceMode.DUAL:
        eligible_qs = eligible_qs.filter(
            morning_scanned_at__isnull=False,
            afternoon_scanned_at__isnull=False,
        )

    total_eligible = eligible_qs.count()
    if not getattr(settings, "ENABLE_NON_AUTH_EMAILS", False):
        total_sent = eligible_qs.filter(certificate_sent_at__isnull=False).count()
        return {
            "event_id": event.id,
            "batch_size": safe_batch,
            "processed_count": 0,
            "sent_count": 0,
            "failed_count": 0,
            "total_eligible": total_eligible,
            "total_sent": total_sent,
            "remaining_count": max(0, total_eligible - total_sent),
            "sent_emails": [],
            "errors": [],
            "emails_disabled": True,
            "detail": (
                "Certificate email delivery is currently disabled. "
                "Eligible attendees can download PDFs directly from the in-app Certificates page."
            ),
        }

    target_qs = eligible_qs if resend_already_sent else eligible_qs.filter(certificate_sent_at__isnull=True)
    with transaction.atomic():
        chunk = list(target_qs.select_for_update(skip_locked=True)[:safe_batch])
        # Fetch template bytes ONCE per batch instead of per student
        cached_template = load_media_bytes(event.cert_template_url) if chunk else (None, "")

        sent_emails: list[str] = []
        errors: list[dict[str, str]] = []
        sent_regs: list[Registration] = []
        sent_count = 0
        failed_count = 0

        use_resend = (
            getattr(settings, "EMAIL_PROVIDER", "resend").strip().lower() == "resend"
            and bool((getattr(settings, "RESEND_API_KEY", "") or "").strip())
        )

        for idx, reg in enumerate(chunk):
            ok, reason = is_certificate_eligible(reg)
            if not ok:
                failed_count += 1
                errors.append({"email": reg.student.email, "error": reason})
                continue

            cert_id = build_cert_id(reg)
            filename = f"certificate-{event.slug}-{cert_id}.pdf"
            subject = f"[{settings.APP_NAME}] Participation Certificate — {event.title}"
            body = (
                f"Dear {reg.student.full_name},\n\n"
                f"Thank you for participating in {event.title} organized by {event.community.name}.\n"
                f"Please find your verified Certificate of Participation attached.\n\n"
                f"Certificate ID: {cert_id}\n"
                f"You can also download it anytime from the Certificates tab in {settings.APP_NAME}.\n\n"
                f"Regards,\n{COLLEGE_TITLE}"
            )

            try:
                pdf_bytes = generate_certificate_pdf(reg, cached_template=cached_template)
                if use_resend:
                    _send_via_resend(
                        recipient=reg.student.email,
                        subject=subject,
                        text_body=body,
                        filename=filename,
                        pdf_bytes=pdf_bytes,
                    )
                else:
                    msg = EmailMessage(
                        subject=subject,
                        body=body,
                        from_email=settings.DEFAULT_FROM_EMAIL,
                        to=[reg.student.email],
                    )
                    msg.attach(filename, pdf_bytes, "application/pdf")
                    msg.send(fail_silently=False)

                reg.certificate_sent_at = timezone.now()
                sent_regs.append(reg)
                sent_count += 1
                sent_emails.append(reg.student.email)
            except Exception:
                logger.exception(
                    "Certificate email delivery failed for event_id=%s reg_id=%s",
                    event.id,
                    reg.id,
                )
                failed_count += 1
                errors.append({"email": reg.student.email, "error": "Email delivery failed."})

            if rate_limit_delay_ms > 0 and idx < len(chunk) - 1:
                time.sleep(rate_limit_delay_ms / 1000.0)

        if sent_regs:
            Registration.objects.bulk_update(sent_regs, ["certificate_sent_at", "updated_at"])

    total_sent_after = eligible_qs.filter(certificate_sent_at__isnull=False).count()
    remaining_count = max(0, total_eligible - total_sent_after)

    return {
        "event_id": event.id,
        "batch_size": safe_batch,
        "processed_count": len(chunk),
        "sent_count": sent_count,
        "failed_count": failed_count,
        "total_eligible": total_eligible,
        "total_sent": total_sent_after,
        "remaining_count": remaining_count,
        "sent_emails": sent_emails,
        "errors": errors,
    }
