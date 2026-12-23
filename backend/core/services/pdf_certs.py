"""Certificate eligibility, PDF stamping (ReportLab + pypdf + Pillow), and chunked email delivery."""
from __future__ import annotations

import base64
from io import BytesIO
import json
from pathlib import Path
import re
import time
from urllib.parse import urlparse
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.mail import EmailMessage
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
COLLEGE_TITLE = "WMO Arts and Science College, Muttil, Wayanad"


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


def load_media_bytes(url: str | None) -> tuple[bytes | None, str]:
    """Load bytes from local MEDIA_ROOT (avoids self-HTTP deadlock) or remote HTTP(S) URL."""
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
        media_root = Path(settings.MEDIA_ROOT).resolve()
        candidate = (media_root / rel_path.lstrip("/")).resolve()
        try:
            candidate.relative_to(media_root)
        except ValueError:
            return (None, "")
        if candidate.is_file():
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
        try:
            req = urllib.request.Request(raw, headers={"User-Agent": "Evento-PDF/1.0"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                return (resp.read(), ctype)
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


def _draw_default_certificate_chrome(c: canvas.Canvas, width: float, height: float, config: dict):
    preset = str(config.get("preset") or "collegiate").lower()
    bg_color = _hex_color(config.get("background_color"), "#F8FBFF")
    accent = _hex_color(config.get("accent_color"), "#1D4ED8")

    c.setFillColor(bg_color)
    c.rect(0, 0, width, height, stroke=0, fill=1)

    if preset == "minimal":
        c.setStrokeColor(colors.HexColor("#CBD5E1"))
        c.setLineWidth(1.5)
        c.rect(28, 28, width - 56, height - 56, stroke=1, fill=0)
        c.setFillColor(accent)
        c.rect(28, height - 38, width - 56, 10, stroke=0, fill=1)
    elif preset == "classic":
        c.setStrokeColor(colors.HexColor("#1E3A8A"))
        c.setLineWidth(4)
        c.rect(24, 24, width - 48, height - 48, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#B45309"))
        c.setLineWidth(1.2)
        c.rect(34, 34, width - 68, height - 68, stroke=1, fill=0)
    else:
        # Collegiate default
        c.setStrokeColor(accent)
        c.setLineWidth(3)
        c.rect(22, 22, width - 44, height - 44, stroke=1, fill=0)
        c.setStrokeColor(colors.HexColor("#93C5FD"))
        c.setLineWidth(1)
        c.rect(30, 30, width - 60, height - 60, stroke=1, fill=0)
        # Subtle royal-blue corner accents
        c.setFillColor(accent)
        c.rect(22, height - 34, width - 44, 12, stroke=0, fill=1)

    # College heading and certificate title
    c.setFillColor(colors.HexColor("#1E40AF"))
    c.setFont("Helvetica-Bold", 13)
    c.drawCentredString(width / 2, height - 92, COLLEGE_TITLE.upper())

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Times-Bold", 30)
    c.drawCentredString(width / 2, height - 140, "CERTIFICATE OF PARTICIPATION")

    c.setStrokeColor(accent)
    c.setLineWidth(1.5)
    c.line(width / 2 - 120, height - 154, width / 2 + 120, height - 154)

    c.setFillColor(colors.HexColor("#475569"))
    c.setFont("Helvetica", 12)
    c.drawCentredString(width / 2, height - 180, "This certificate is proudly presented to")

    c.setFillColor(colors.HexColor("#475569"))
    c.setFont("Helvetica", 11)
    c.drawCentredString(width / 2, height - 375, "for actively participating in")

    # Signature divider line
    c.setStrokeColor(colors.HexColor("#94A3B8"))
    c.setLineWidth(0.8)
    c.line(width - 270, 108, width - 85, 108)
    c.line(68, 108, 220, 108)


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
        if key == "register_no":
            if not text.strip():
                continue
            text = f"Reg. No: {text.strip()}"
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


def generate_certificate_pdf(reg: Registration) -> bytes:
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
        "register_no": student.register_no or "",
        "event_title": event.title,
        "competition_tier": ticket_label,
        "date_venue": f"{local_start.strftime('%b %d, %Y')} · {venue}",
        "issue_date": timezone.now().astimezone(IST).strftime("%b %d, %Y"),
        "signature_seal": "Principal · Coordinator",
    }

    template_bytes, template_ctype = load_media_bytes(event.cert_template_url)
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
    from_email = getattr(settings, "DEFAULT_FROM_EMAIL", "Evento <noreply@evento.local>")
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
            "User-Agent": "Evento-Certs/1.0",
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
    total_sent_before = eligible_qs.filter(certificate_sent_at__isnull=False).count()

    target_qs = eligible_qs if resend_already_sent else eligible_qs.filter(certificate_sent_at__isnull=True)
    chunk = list(target_qs[:safe_batch])

    sent_emails: list[str] = []
    errors: list[dict[str, str]] = []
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
            pdf_bytes = generate_certificate_pdf(reg)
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
            reg.save(update_fields=["certificate_sent_at", "updated_at"])
            sent_count += 1
            sent_emails.append(reg.student.email)
        except Exception as exc:
            failed_count += 1
            errors.append({"email": reg.student.email, "error": str(exc)})

        if rate_limit_delay_ms > 0 and idx < len(chunk) - 1:
            time.sleep(rate_limit_delay_ms / 1000.0)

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
