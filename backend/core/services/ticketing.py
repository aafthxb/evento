"""Ticketing, QR token issuance, Multi-UPI round-robin rotation, and template config defaults."""
from decimal import Decimal
import re
import secrets
from urllib.parse import quote
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone
from ninja.errors import HttpError

from core.models import Event, EventUpiAccount, Registration, RegistrationStatus

IST = ZoneInfo("Asia/Kolkata")
UTR_REGEX = re.compile(r"^\d{12}$")

CONFIRMED_STATUSES = (
    RegistrationStatus.REGISTERED,
    RegistrationStatus.PARTIAL,
    RegistrationStatus.ATTENDED,
)


def issue_qr_token(event_slug: str) -> str:
    """Mint a unique, unguessable 128-bit QR token scoped with event prefix."""
    clean = re.sub(r"[^A-Z0-9]", "", (event_slug or "EV").upper())[:6] or "EVENT"
    while True:
        token = f"EV-{clean}-{secrets.token_hex(16).upper()}"
        if not Registration.objects.filter(qr_token=token).exists():
            return token


def validate_utr(raw_utr: str) -> str:
    cleaned = (raw_utr or "").strip()
    if not UTR_REGEX.match(cleaned):
        raise HttpError(400, "UTR / Reference Number must be exactly 12 digits.")
    return cleaned


def build_upi_deep_link(
    *,
    upi_id: str,
    label: str,
    amount: Decimal | float | int,
    note: str = "",
) -> str:
    amt_str = f"{Decimal(str(amount)):.2f}"
    pa = quote(upi_id.strip(), safe="")
    pn = quote((label or "Passiffy Organizer").strip(), safe="")
    tn = quote((note or "Event Registration").strip()[:60], safe="")
    return f"upi://pay?pa={pa}&pn={pn}&am={amt_str}&cu=INR&tn={tn}"


def registration_amount(reg: Registration) -> Decimal:
    """Return immutable fee snapshot captured at registration time (fallback for legacy zero rows)."""
    snapshot = getattr(reg, "amount_snapshot", None)
    if snapshot is not None:
        return Decimal(str(snapshot))
    if reg.ticket_id:
        return Decimal(str(reg.ticket.price or 0))
    return Decimal(str(reg.event.registration_fee or 0))


def _reset_stale_count_if_needed(account: EventUpiAccount, now) -> bool:
    """Reset today_count when last assignment was on an earlier IST day or >24h ago."""
    if account.today_count == 0 or account.last_assigned_at is None:
        return False
    prev_local = account.last_assigned_at.astimezone(IST).date()
    curr_local = now.astimezone(IST).date()
    elapsed_seconds = (now - account.last_assigned_at).total_seconds()
    if prev_local < curr_local or elapsed_seconds >= 86400:
        account.today_count = 0
        return True
    return False


def select_next_upi_account(event: Event) -> EventUpiAccount:
    """Pick the next active UPI pool entry using round-robin + daily cap (default 18/24h)."""
    now = timezone.now()
    with transaction.atomic():
        accounts = list(
            EventUpiAccount.objects.select_for_update()
            .filter(event_id=event.id, is_active=True)
            .order_by("id")
        )
        if not accounts:
            raise HttpError(
                409,
                "No active UPI accounts are configured for this paid event yet.",
            )

        for acc in accounts:
            if _reset_stale_count_if_needed(acc, now):
                acc.save(update_fields=["today_count", "updated_at"])

        eligible = [acc for acc in accounts if acc.today_count < acc.daily_limit]
        if not eligible:
            raise HttpError(
                409,
                "All UPI accounts in the pool have reached their daily cap. Please try again later or ask an organizer to add another UPI ID.",
            )

        # Round-robin: never-used accounts first, then oldest last_assigned_at
        eligible.sort(
            key=lambda a: (
                0 if a.last_assigned_at is None else 1,
                a.last_assigned_at or now,
                a.today_count,
                a.label.lower(),
            )
        )
        chosen = eligible[0]
        chosen.today_count += 1
        chosen.last_assigned_at = now
        chosen.save(update_fields=["today_count", "last_assigned_at", "updated_at"])
        return chosen


def compute_upi_subtotals(event: Event, regs: list[Registration] | None = None) -> list[dict]:
    """Return verified & pending collection counts and INR totals per UPI pool account."""
    accounts = list(EventUpiAccount.objects.filter(event_id=event.id).order_by("created_at", "label"))
    if regs is None:
        regs = list(
            Registration.objects.filter(event_id=event.id, assigned_upi_id__isnull=False).select_related(
                "ticket", "event"
            )
        )
    else:
        regs = [r for r in regs if r.assigned_upi_id is not None]
    now = timezone.now()
    subtotals: list[dict] = []
    for acc in accounts:
        effective_today_count = acc.today_count
        if acc.last_assigned_at is not None:
            prev_local = acc.last_assigned_at.astimezone(IST).date()
            curr_local = now.astimezone(IST).date()
            if prev_local < curr_local or (now - acc.last_assigned_at).total_seconds() >= 86400:
                effective_today_count = 0

        acc_regs = [r for r in regs if r.assigned_upi_id == acc.id]
        verified_amount = Decimal("0")
        pending_amount = Decimal("0")
        verified_count = 0
        pending_count = 0

        for r in acc_regs:
            amt = registration_amount(r)
            if r.status in CONFIRMED_STATUSES:
                verified_count += 1
                verified_amount += amt
            elif r.status == RegistrationStatus.PAYMENT_PENDING:
                pending_count += 1
                pending_amount += amt

        subtotals.append(
            {
                "upi_account_id": acc.id,
                "label": acc.label,
                "upi_id": acc.upi_id,
                "daily_limit": acc.daily_limit,
                "today_count": effective_today_count,
                "is_active": acc.is_active,
                "verified_count": verified_count,
                "verified_amount": verified_amount,
                "pending_count": pending_count,
                "pending_amount": pending_amount,
            }
        )
    return subtotals


def default_ticket_config() -> dict:
    return {
        "preset": "collegiate",
        "width": 640,
        "height": 360,
        "background_color": "#F8FBFF",
        "accent_color": "#1D4ED8",
        "fields": [
            {
                "key": "event_title",
                "label": "Event Title",
                "placeholder": "{{Event_Title}}",
                "enabled": True,
                "x": 30,
                "y": 60,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 20,
                "fontWeight": "700",
                "color": "#0F172A",
                "align": "left",
            },
            {
                "key": "attendee_name",
                "label": "Attendee Name",
                "placeholder": "{{Attendee_Name}}",
                "enabled": True,
                "x": 30,
                "y": 130,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 28,
                "fontWeight": "700",
                "color": "#1D4ED8",
                "align": "left",
            },
            {
                "key": "program_dept_year",
                "label": "Program / Dept / Year",
                "placeholder": "{{Program_Dept_Year}}",
                "enabled": True,
                "x": 30,
                "y": 180,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 13,
                "fontWeight": "500",
                "color": "#475569",
                "align": "left",
            },
            {
                "key": "competition_tier",
                "label": "Competition Tier",
                "placeholder": "{{Competition_Tier}}",
                "enabled": True,
                "x": 30,
                "y": 210,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 12,
                "fontWeight": "600",
                "color": "#334155",
                "align": "left",
            },
            {
                "key": "date_venue",
                "label": "Date & Venue",
                "placeholder": "{{Date_Venue}}",
                "enabled": True,
                "x": 30,
                "y": 280,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 12,
                "fontWeight": "500",
                "color": "#64748B",
                "align": "left",
            },
            {
                "key": "qr_code",
                "label": "QR Code Block",
                "placeholder": "{{QR_Code}}",
                "enabled": True,
                "x": 510,
                "y": 110,
                "fontFamily": "JetBrains Mono",
                "fontSize": 12,
                "fontWeight": "500",
                "color": "#0F172A",
                "align": "center",
                "qrSize": 120,
            },
        ],
    }


def default_cert_config() -> dict:
    return {
        "preset": "collegiate",
        "width": 700,
        "height": 495,
        "background_color": "#F8FBFF",
        "accent_color": "#1D4ED8",
        "fields": [
            {
                "key": "cert_id",
                "label": "Cert ID",
                "placeholder": "{{Cert_ID}}",
                "enabled": True,
                "x": 520,
                "y": 38,
                "fontFamily": "JetBrains Mono",
                "fontSize": 11,
                "fontWeight": "500",
                "color": "#475569",
                "align": "right",
            },
            {
                "key": "attendee_name",
                "label": "Attendee Name",
                "placeholder": "{{Attendee_Name}}",
                "enabled": True,
                "x": 350,
                "y": 205,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 30,
                "fontWeight": "700",
                "color": "#0F172A",
                "align": "center",
            },
            {
                "key": "program_dept_year",
                "label": "Department & Year",
                "placeholder": "{{Program_Dept_Year}}",
                "enabled": True,
                "x": 350,
                "y": 256,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 14,
                "fontWeight": "500",
                "color": "#475569",
                "align": "center",
            },
            {
                "key": "roll_number",
                "label": "Roll Number (auto-hidden if empty)",
                "placeholder": "{{Roll_Number}}",
                "enabled": True,
                "x": 350,
                "y": 286,
                "fontFamily": "JetBrains Mono",
                "fontSize": 12,
                "fontWeight": "500",
                "color": "#1D4ED8",
                "align": "center",
            },
            {
                "key": "event_title",
                "label": "Event Title",
                "placeholder": "{{Event_Title}}",
                "enabled": True,
                "x": 350,
                "y": 334,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 18,
                "fontWeight": "600",
                "color": "#0F172A",
                "align": "center",
            },
            {
                "key": "issue_date",
                "label": "Issue Date",
                "placeholder": "{{Issue_Date}}",
                "enabled": True,
                "x": 64,
                "y": 420,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 12,
                "fontWeight": "500",
                "color": "#475569",
                "align": "left",
            },
            {
                "key": "signature_seal",
                "label": "Signature / Seal",
                "placeholder": "Principal · Coordinator",
                "enabled": True,
                "x": 500,
                "y": 420,
                "fontFamily": "Plus Jakarta Sans",
                "fontSize": 12,
                "fontWeight": "600",
                "color": "#0F172A",
                "align": "center",
            },
        ],
    }
