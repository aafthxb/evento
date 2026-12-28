# Non-destructive Step 2 (Backfill): migrate all legacy JSON/text/UUID data into 3NF tables
# and normalize edge-case values before applying strict DB constraints.

from decimal import Decimal
import re
from uuid import UUID

from django.db import migrations
from django.db.models import Q

_BATCH_MARKER_RE = re.compile(r"\[BATCH_PARENT:([0-9a-fA-F-]+)\]")

_BUILTIN_PERMISSIONS = {
    "event.create_proposal": "Create event proposals",
    "event.create_community": "Create community events",
    "event.publish_direct": "Publish events directly without approval",
    "event.approve_community": "Approve or reject community events",
    "event.manage_collaborators": "Manage event collaborators",
    "event.view_manage": "Read-only access to event management & settings pages",
    "event.edit": "Edit event details",
    "event.delete": "Delete events",
    "registration.approve": "Approve event registrations",
    "payment.verify": "Verify event payments",
    "attendance.view_all_past": "View all past event attendance records",
    "ticket.customize": "Customize event ticket templates",
    "attendance.scan": "Scan attendee QR codes for attendance",
    "certificate.manage": "Manage and issue event certificates",
    "od_letter.generate": "Generate on-duty (OD) letters",
    "report.create": "Create post-event reports",
    "communities.manage": "Manage campus departments and clubs",
    "roles.manage": "Manage RBAC roles and role assignments",
    "accounts.create": "Create user accounts and bulk import users",
    "accounts.edit": "Edit other users' profile details",
    "accounts.delete": "Delete user accounts",
    "logs.view": "View system audit logs",
    "users.view_all": "View all users across campus (read-only)",
    "users.view_department": "View users in own department (read-only)",
}
_ALL_PERMS = set(_BUILTIN_PERMISSIONS.keys())
_EVENT_PERMS = _ALL_PERMS - {
    "communities.manage",
    "roles.manage",
    "accounts.create",
    "accounts.edit",
    "accounts.delete",
    "logs.view",
    "users.view_all",
    "users.view_department",
}
_BUILTIN_ROLE_DEFAULTS = {
    "student": {"event.create_proposal"},
    "community_lead": {"event.create_proposal", "event.view_manage"},
    "teacher": {
        "event.create_proposal",
        "event.create_community",
        "event.publish_direct",
        "event.approve_community",
        "event.manage_collaborators",
        "event.view_manage",
        "event.edit",
        "registration.approve",
        "payment.verify",
        "attendance.view_all_past",
        "ticket.customize",
        "attendance.scan",
        "certificate.manage",
        "od_letter.generate",
        "report.create",
    },
    "community_coordinator": {
        "event.create_proposal",
        "event.create_community",
        "event.publish_direct",
        "event.approve_community",
        "event.manage_collaborators",
        "event.view_manage",
        "event.edit",
        "event.delete",
        "registration.approve",
        "payment.verify",
        "attendance.view_all_past",
        "ticket.customize",
        "attendance.scan",
        "certificate.manage",
        "od_letter.generate",
        "report.create",
    },
    "hod": _EVENT_PERMS | {"users.view_department", "roles.manage", "accounts.create"},
    "principal": _EVENT_PERMS | {"users.view_all", "roles.manage", "accounts.create"},
    "admin": _ALL_PERMS,
    "super_admin": _ALL_PERMS,
}


def _compact(value: str) -> str:
    return "".join(ch for ch in (value or "").lower() if ch.isalnum())


def _safe_uuid(raw) -> UUID | None:
    if raw is None:
        return None
    if isinstance(raw, UUID):
        return raw
    try:
        return UUID(str(raw).strip())
    except (TypeError, ValueError):
        return None


def backfill_to_3nf(apps, schema_editor):
    Permission = apps.get_model("core", "Permission")
    Role = apps.get_model("core", "Role")
    RolePermission = apps.get_model("core", "RolePermission")
    Community = apps.get_model("core", "Community")
    Profile = apps.get_model("core", "Profile")
    UserRole = apps.get_model("core", "UserRole")
    Event = apps.get_model("core", "Event")
    EventLink = apps.get_model("core", "EventLink")
    EventTicket = apps.get_model("core", "EventTicket")
    EventCollaborator = apps.get_model("core", "EventCollaborator")
    EventUpiAccount = apps.get_model("core", "EventUpiAccount")
    Registration = apps.get_model("core", "Registration")
    EventReport = apps.get_model("core", "EventReport")
    EventReportPhoto = apps.get_model("core", "EventReportPhoto")

    # 1. Seed Permission catalog & backfill RolePermission from Role.permissions_json
    for key, desc in _BUILTIN_PERMISSIONS.items():
        Permission.objects.get_or_create(key=key, defaults={"description": desc})

    for role in Role.objects.all():
        # Clamp rank safely into [1, 100]
        if role.rank is None or role.rank < 1:
            role.rank = 1
            role.save(update_fields=["rank"])
        elif role.rank > 100:
            role.rank = 100
            role.save(update_fields=["rank"])

        raw = getattr(role, "permissions_json", None)
        if isinstance(raw, dict) and raw:
            enabled = {k for k, v in raw.items() if v is True and k in _ALL_PERMS}
        elif isinstance(raw, list) and raw:
            enabled = {str(k) for k in raw if str(k) in _ALL_PERMS}
        else:
            enabled = set(_BUILTIN_ROLE_DEFAULTS.get(role.slug, set()))

        for perm_key in sorted(enabled):
            RolePermission.objects.get_or_create(role_id=role.id, permission_id=perm_key)

    # Deduplicate any case-colliding Role name/slug
    seen_role_names = set()
    seen_role_slugs = set()
    for role in Role.objects.all().order_by("created_at"):
        nm = (role.name or "").strip().lower()
        sl = (role.slug or "").strip().lower()
        changed = []
        if nm in seen_role_names:
            role.name = f"{role.name} ({str(role.id)[:6]})"
            changed.append("name")
        if sl in seen_role_slugs:
            role.slug = f"{role.slug}_{str(role.id)[:6]}"
            changed.append("slug")
        if changed:
            role.save(update_fields=changed)
        seen_role_names.add(role.name.strip().lower())
        seen_role_slugs.add(role.slug.strip().lower())

    # 2. Backfill UserRole.scope_community from scope_id (remove genuinely orphaned UUIDs)
    existing_comm_ids = set(Community.objects.values_list("id", flat=True))
    seen_ur_keys = set()
    for ur in UserRole.objects.all().order_by("created_at"):
        if ur.scope_type == "global":
            target_comm_id = None
        else:
            if ur.scope_id and ur.scope_id in existing_comm_ids:
                target_comm_id = ur.scope_id
            else:
                # Dangling community UUID referencing a deleted community
                ur.delete()
                continue

        dedup_key = (ur.user_id, ur.role_id, ur.scope_type, target_comm_id)
        if dedup_key in seen_ur_keys:
            ur.delete()
            continue
        seen_ur_keys.add(dedup_key)

        if ur.scope_community_id != target_comm_id:
            ur.scope_community_id = target_comm_id
            ur.save(update_fields=["scope_community"])

    # 3. Backfill club leads from Community.lead_user_ids into UserRole
    club_lead_role = Role.objects.filter(slug="community_lead").first()
    if club_lead_role is not None:
        existing_profile_ids = set(Profile.objects.values_list("id", flat=True))
        for comm in Community.objects.filter(kind="club"):
            raw_leads = getattr(comm, "lead_user_ids", None) or []
            for raw_uid in raw_leads:
                uid = _safe_uuid(raw_uid)
                if uid and uid in existing_profile_ids:
                    UserRole.objects.get_or_create(
                        user_id=uid,
                        role_id=club_lead_role.id,
                        scope_type="community",
                        scope_community_id=comm.id,
                    )

    # 4. Backfill Profile.department from department_name & sanitize UG/PG year bounds & staff_id
    depts = list(Community.objects.filter(kind="department"))
    dept_lookup = {}
    for d in depts:
        dept_lookup[d.name.strip().lower()] = d.id
        dept_lookup[d.slug.strip().lower()] = d.id
        dept_lookup[_compact(d.name)] = d.id
        dept_lookup[_compact(d.slug)] = d.id

    seen_staff_ids = set()
    for profile in Profile.objects.all().order_by("created_at"):
        update_fields = []
        if profile.department_id is None:
            raw_dept = (getattr(profile, "department_name", "") or "").strip()
            if raw_dept:
                matched_id = (
                    dept_lookup.get(raw_dept.lower())
                    or dept_lookup.get(_compact(raw_dept))
                )
                if matched_id:
                    profile.department_id = matched_id
                    update_fields.append("department")
        if profile.staff_id is not None:
            norm_sid = profile.staff_id.strip().upper() or None
            if norm_sid and norm_sid.lower() in seen_staff_ids:
                norm_sid = f"{norm_sid}-{str(profile.id)[:4].upper()}"
            if norm_sid != profile.staff_id:
                profile.staff_id = norm_sid
                update_fields.append("staff_id")
            if norm_sid:
                seen_staff_ids.add(norm_sid.lower())
        if profile.program_level == "PG" and profile.year_of_study and profile.year_of_study > 2:
            profile.year_of_study = 2
            update_fields.append("year_of_study")
        if update_fields:
            profile.save(update_fields=update_fields)

    # 5. Backfill EventLink from Event.social_links_json & media_links_json
    for event in Event.objects.all():
        changed_fields = []
        if event.registration_fee is None or event.registration_fee < 0:
            event.registration_fee = Decimal("0")
            changed_fields.append("registration_fee")
        if event.max_seats is not None and event.max_seats < 1:
            event.max_seats = None
            changed_fields.append("max_seats")
        if event.reg_open_at and event.reg_close_at and event.reg_close_at < event.reg_open_at:
            event.reg_close_at = None
            changed_fields.append("reg_close_at")
        if changed_fields:
            event.save(update_fields=changed_fields)

        if not EventLink.objects.filter(event_id=event.id).exists():
            social = getattr(event, "social_links_json", None) or {}
            if isinstance(social, dict):
                rows = []
                for idx, (k, v) in enumerate(social.items()):
                    ks = str(k or "").strip()[:64]
                    vs = str(v or "").strip()[:500]
                    if ks and vs:
                        rows.append(
                            EventLink(
                                event_id=event.id,
                                category="social",
                                key_or_type=ks,
                                label=ks,
                                value=vs,
                                sort_order=idx,
                            )
                        )
                if rows:
                    EventLink.objects.bulk_create(rows)

            media = getattr(event, "media_links_json", None) or []
            if isinstance(media, list):
                rows = []
                for idx, item in enumerate(media):
                    if not isinstance(item, dict):
                        continue
                    url = str(item.get("url") or "").strip()[:500]
                    if not url:
                        continue
                    rows.append(
                        EventLink(
                            event_id=event.id,
                            category="media",
                            key_or_type=str(item.get("type") or "link").strip()[:64],
                            label=str(item.get("label") or "").strip()[:160],
                            value=url,
                            sort_order=idx,
                        )
                    )
                if rows:
                    EventLink.objects.bulk_create(rows)

    # 6. Normalize EventTicket rows before constraints
    seen_ticket_names = set()
    for ticket in EventTicket.objects.all().order_by("created_at"):
        changed = []
        if ticket.price is None or ticket.price < 0:
            ticket.price = Decimal("0")
            changed.append("price")
        expected_paid = ticket.price > 0
        if ticket.is_paid != expected_paid:
            ticket.is_paid = expected_paid
            changed.append("is_paid")
        if ticket.capacity is not None and ticket.capacity < 1:
            ticket.capacity = None
            changed.append("capacity")
        if ticket.team_size is None or ticket.team_size < 1:
            ticket.team_size = 1
            changed.append("team_size")
        t_key = (ticket.event_id, (ticket.name or "").strip().lower())
        if t_key in seen_ticket_names:
            ticket.name = f"{ticket.name[:110]} ({str(ticket.id)[:6]})"
            changed.append("name")
            t_key = (ticket.event_id, ticket.name.strip().lower())
        seen_ticket_names.add(t_key)
        if changed:
            ticket.save(update_fields=changed)

    # 7. Normalize EventUpiAccount rows before constraints
    seen_upis = set()
    for upi in EventUpiAccount.objects.all().order_by("created_at"):
        changed = []
        norm_vpa = (upi.upi_id or "").strip().lower()
        u_key = (upi.event_id, norm_vpa)
        if u_key in seen_upis:
            norm_vpa = f"{norm_vpa[:108]}-{str(upi.id)[:6]}"
            u_key = (upi.event_id, norm_vpa)
        if norm_vpa != upi.upi_id:
            upi.upi_id = norm_vpa
            changed.append("upi_id")
        seen_upis.add(u_key)
        if upi.daily_limit is None or upi.daily_limit < 1:
            upi.daily_limit = 1
            changed.append("daily_limit")
        if changed:
            upi.save(update_fields=changed)

    # 8. Normalize EventCollaborator rows before constraints
    seen_collab_email = set()
    seen_collab_user = set()
    for collab in EventCollaborator.objects.all().order_by("created_at"):
        norm_email = (collab.email or "").strip().lower()
        e_key = (collab.event_id, norm_email)
        u_key = (collab.event_id, collab.user_id) if collab.user_id else None
        if e_key in seen_collab_email or (u_key and u_key in seen_collab_user):
            collab.delete()
            continue
        seen_collab_email.add(e_key)
        if u_key:
            seen_collab_user.add(u_key)
        if collab.email != norm_email:
            collab.email = norm_email
            collab.save(update_fields=["email"])

    # 9. Backfill Registration.amount_snapshot, payment_batch_parent & clean blank tokens
    reg_map = {}
    for reg in Registration.objects.select_related("event", "ticket").all():
        reg_map[str(reg.id)] = (reg.event_id, reg.student_id)

    for reg in Registration.objects.select_related("event", "ticket").all():
        changed = []
        raw_amount = (
            reg.ticket.price
            if reg.ticket_id is not None
            else reg.event.registration_fee
        )
        safe_amount = max(Decimal("0"), Decimal(str(raw_amount or 0)))
        if reg.amount_snapshot != safe_amount:
            reg.amount_snapshot = safe_amount
            changed.append("amount_snapshot")

        if reg.utr_number is not None:
            cleaned_utr = reg.utr_number.strip() or None
            if cleaned_utr != reg.utr_number:
                reg.utr_number = cleaned_utr
                changed.append("utr_number")
        if reg.qr_token is not None:
            cleaned_qr = reg.qr_token.strip().upper() or None
            if cleaned_qr != reg.qr_token:
                reg.qr_token = cleaned_qr
                changed.append("qr_token")

        note = reg.payment_note or ""
        match = _BATCH_MARKER_RE.search(note)
        if match:
            candidate_parent_id = match.group(1).lower()
            parent_info = reg_map.get(candidate_parent_id)
            # Only migrate marker if parent exists and belongs to the SAME event & student
            if (
                parent_info is not None
                and candidate_parent_id != str(reg.id)
                and parent_info == (reg.event_id, reg.student_id)
                and reg.payment_batch_parent_id is None
            ):
                reg.payment_batch_parent_id = candidate_parent_id
                changed.append("payment_batch_parent")
            cleaned_note = _BATCH_MARKER_RE.sub("", note).strip()
            if cleaned_note != note:
                reg.payment_note = cleaned_note
                changed.append("payment_note")

        if changed:
            reg.save(update_fields=changed)

    # 10. Backfill EventReportPhoto from EventReport.photo_urls
    for report in EventReport.objects.all():
        if not EventReportPhoto.objects.filter(report_id=report.id).exists():
            urls = getattr(report, "photo_urls", None) or []
            if isinstance(urls, list):
                rows = [
                    EventReportPhoto(
                        report_id=report.id,
                        url=str(u).strip()[:500],
                        sort_order=idx,
                    )
                    for idx, u in enumerate(urls[:6])
                    if str(u or "").strip()
                ]
                if rows:
                    EventReportPhoto.objects.bulk_create(rows)


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0018_normalize_expand"),
    ]

    operations = [
        migrations.RunPython(backfill_to_3nf, migrations.RunPython.noop),
    ]
