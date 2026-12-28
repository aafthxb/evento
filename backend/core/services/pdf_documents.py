"""Department-wise OD Letter PDF and Post-Event Report PDF generators (ReportLab Platypus)."""
from __future__ import annotations

from collections import defaultdict
from io import BytesIO
from xml.sax.saxutils import escape as xml_escape
from zoneinfo import ZoneInfo

from django.utils import timezone
from django.utils.text import slugify
from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm, mm
from reportlab.platypus import (
    HRFlowable,
    Image as RLImage,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from core.models import AttendanceMode, Event, EventReport, Profile, Registration, RegistrationStatus
from core.services.pdf_certs import COLLEGE_TITLE, load_media_bytes
from core.services.ticketing import CONFIRMED_STATUSES

IST = ZoneInfo("Asia/Kolkata")
ROYAL_BLUE = colors.HexColor("#1D4ED8")
ROYAL_BLUE_DARK = colors.HexColor("#1E40AF")
SURFACE_TINT = colors.HexColor("#F0F6FF")
SLATE_900 = colors.HexColor("#0F172A")
SLATE_600 = colors.HexColor("#475569")
BORDER_SUBTLE = colors.HexColor("#C7DBFA")

_YEAR_LABELS = {1: "1st Year", 2: "2nd Year", 3: "3rd Year", 4: "4th Year"}


def _cohort_label(program_level: str, year_of_study: int | None) -> str:
    lvl = program_level or "General"
    if year_of_study:
        return f"{lvl} · {_YEAR_LABELS.get(year_of_study, f'Year {year_of_study}')}"
    return lvl


def group_attendees_for_od(event: Event, department: str | None = None) -> list[dict]:
    """Group strictly eligible attended students by Department -> UG/PG -> Year."""
    qs = (
        Registration.objects.filter(
            event_id=event.id,
            status=RegistrationStatus.ATTENDED,
        )
        .select_related("student", "student__department", "ticket")
        .order_by("student__full_name")
    )
    if event.attendance_mode == AttendanceMode.DUAL:
        qs = qs.filter(morning_scanned_at__isnull=False, afternoon_scanned_at__isnull=False)

    dept_filter = (department or "").strip().lower()
    dept_buckets: dict[str, dict] = {}

    for reg in qs:
        student = reg.student
        dept_name = (
            student.department.name
            if student.department_id
            else (student.department_name.strip() or "General")
        )
        dept_slug = (
            student.department.slug
            if student.department_id
            else (slugify(dept_name) or "general")
        )
        if dept_filter and dept_filter not in {dept_name.lower(), dept_slug.lower()}:
            continue

        if dept_name not in dept_buckets:
            dept_buckets[dept_name] = {
                "department_name": dept_name,
                "department_slug": dept_slug,
                "cohorts_map": defaultdict(list),
            }

        prog = student.program_level or "Other"
        year = student.year_of_study
        dept_buckets[dept_name]["cohorts_map"][(prog, year)].append(
            {
                "registration_id": reg.id,
                "full_name": student.full_name,
                "roll_number": student.roll_number,
                "email": student.email,
                "phone": student.phone,
                "ticket_name": reg.ticket.name if reg.ticket_id else None,
                "status": reg.status,
            }
        )

    def _prog_order(key: tuple[str, int | None]):
        prog, year = key
        p_rank = 0 if prog == "UG" else (1 if prog == "PG" else 2)
        return (p_rank, year or 99)

    result: list[dict] = []
    for dept_name in sorted(dept_buckets.keys(), key=lambda s: s.lower()):
        entry = dept_buckets[dept_name]
        cohorts = []
        total = 0
        for key in sorted(entry["cohorts_map"].keys(), key=_prog_order):
            prog, year = key
            students = sorted(entry["cohorts_map"][key], key=lambda s: s["full_name"].lower())
            total += len(students)
            cohorts.append(
                {
                    "program_level": prog,
                    "year_of_study": year,
                    "cohort_label": _cohort_label(prog, year),
                    "students": students,
                }
            )
        result.append(
            {
                "department_name": entry["department_name"],
                "department_slug": entry["department_slug"],
                "attendee_count": total,
                "cohorts": cohorts,
            }
        )
    return result


def _esc(val: object) -> str:
    return xml_escape(str(val or ""))


def _base_styles():
    styles = getSampleStyleSheet()
    return {
        "college": ParagraphStyle(
            "CollegeHeader",
            parent=styles["Heading1"],
            fontName="Helvetica-Bold",
            fontSize=14,
            leading=18,
            alignment=1,
            textColor=ROYAL_BLUE_DARK,
            spaceAfter=2,
        ),
        "sub": ParagraphStyle(
            "SubHeader",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=12,
            alignment=1,
            textColor=SLATE_600,
            spaceAfter=8,
        ),
        "h2": ParagraphStyle(
            "SectionH2",
            parent=styles["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=11,
            leading=15,
            textColor=ROYAL_BLUE_DARK,
            spaceBefore=12,
            spaceAfter=4,
        ),
        "body": ParagraphStyle(
            "BodyTextEV",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=9.5,
            leading=14,
            textColor=SLATE_900,
            spaceAfter=6,
        ),
        "small": ParagraphStyle(
            "SmallEV",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=8,
            leading=11,
            textColor=SLATE_600,
        ),
        "cell": ParagraphStyle(
            "CellEV",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=11,
            textColor=SLATE_900,
        ),
        "cell_bold": ParagraphStyle(
            "CellBoldEV",
            parent=styles["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.5,
            leading=11,
            textColor=SLATE_900,
        ),
    }


def generate_od_letters_pdf(
    event: Event,
    groups: list[dict],
    requested_by: Profile | None = None,
) -> bytes:
    """Generate print-ready formal A4 Portrait OD Letters grouped by Department -> UG/PG -> Year."""
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=1.8 * cm,
        rightMargin=1.8 * cm,
        topMargin=1.6 * cm,
        bottomMargin=1.6 * cm,
        title=f"OD Letters — {event.title}",
        author=COLLEGE_TITLE,
    )
    st = _base_styles()
    story = []

    local_start = event.start_at.astimezone(IST)
    local_end = event.end_at.astimezone(IST)
    if local_start.date() == local_end.date():
        date_str = f"{local_start.strftime('%d %B %Y')} ({local_start.strftime('%I:%M %p')} – {local_end.strftime('%I:%M %p')})"
    else:
        date_str = f"{local_start.strftime('%d %b %Y')} to {local_end.strftime('%d %b %Y')}"
    today_str = timezone.now().astimezone(IST).strftime("%d %B %Y")
    venue_str = "Online" if event.event_mode == "online" else (event.venue or "Campus")
    ref_base = slugify(event.slug).upper()[:10] or "EVENT"
    requester_name = requested_by.full_name if requested_by else event.created_by.full_name

    for idx, dept in enumerate(groups):
        if idx > 0:
            story.append(PageBreak())

        dept_name = dept["department_name"]
        story.append(Paragraph(_esc(COLLEGE_TITLE.upper()), st["college"]))
        story.append(
            Paragraph(
                f"Organizing Community: {_esc(event.community.name)}  •  On-Duty (OD) Attendance Recommendation",
                st["sub"],
            )
        )
        story.append(HRFlowable(width="100%", thickness=1.5, color=ROYAL_BLUE, spaceAfter=10))

        meta_tbl = Table(
            [
                [
                    Paragraph(f"<b>Ref:</b> EV/OD/{_esc(ref_base)}/{_esc(dept['department_slug'].upper()[:6])}", st["small"]),
                    Paragraph(f"<b>Date:</b> {_esc(today_str)}", ParagraphStyle("R", parent=st["small"], alignment=2)),
                ]
            ],
            colWidths=[11 * cm, 6.4 * cm],
        )
        meta_tbl.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
        story.append(meta_tbl)
        story.append(Spacer(1, 10))

        story.append(Paragraph(f"To,<br/><b>The Head of Department,</b><br/>Department of {_esc(dept_name)},<br/>{_esc(COLLEGE_TITLE)}.", st["body"]))
        story.append(Spacer(1, 6))
        story.append(
            Paragraph(
                f"<b>Subject:</b> Request for On-Duty (OD) Attendance — <i>{_esc(event.title)}</i> ({_esc(local_start.strftime('%d %b %Y'))})",
                st["body"],
            )
        )
        story.append(Spacer(1, 6))
        story.append(Paragraph("Respected Sir / Madam,", st["body"]))
        story.append(
            Paragraph(
                f"This is to certify that the following <b>{dept['attendee_count']}</b> student(s) from the "
                f"Department of <b>{_esc(dept_name)}</b> actively participated in <b>{_esc(event.title)}</b>, organized by "
                f"<b>{_esc(event.community.name)}</b> on <b>{_esc(date_str)}</b> at <b>{_esc(venue_str)}</b>. "
                f"Their attendance has been digitally verified"
                + (" across both Morning and Afternoon sessions." if event.attendance_mode == AttendanceMode.DUAL else ".")
                + " We kindly request you to grant them On-Duty (OD) attendance for the above period.",
                st["body"],
            )
        )
        story.append(Spacer(1, 8))

        table_rows = [
            [
                Paragraph("<b>Sl.</b>", ParagraphStyle("TH", parent=st["cell_bold"], textColor=colors.white)),
                Paragraph("<b>Student Name</b>", ParagraphStyle("TH", parent=st["cell_bold"], textColor=colors.white)),
                Paragraph("<b>Program &amp; Year</b>", ParagraphStyle("TH", parent=st["cell_bold"], textColor=colors.white)),
                Paragraph("<b>Roll Number</b>", ParagraphStyle("TH", parent=st["cell_bold"], textColor=colors.white)),
                Paragraph("<b>Tier / Session</b>", ParagraphStyle("TH", parent=st["cell_bold"], textColor=colors.white)),
            ]
        ]
        row_styles = [
            ("BACKGROUND", (0, 0), (-1, 0), ROYAL_BLUE),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("GRID", (0, 0), (-1, -1), 0.5, BORDER_SUBTLE),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ]

        sl = 1
        current_row = 1
        for cohort in dept["cohorts"]:
            # Cohort sub-header row spanning all columns
            table_rows.append(
                [
                    Paragraph(
                        f"<b>{cohort['cohort_label']}</b> ({len(cohort['students'])} student{'s' if len(cohort['students']) != 1 else ''})",
                        ParagraphStyle("CH", parent=st["cell_bold"], textColor=ROYAL_BLUE_DARK),
                    ),
                    "",
                    "",
                    "",
                    "",
                ]
            )
            row_styles.append(("SPAN", (0, current_row), (-1, current_row)))
            row_styles.append(("BACKGROUND", (0, current_row), (-1, current_row), SURFACE_TINT))
            current_row += 1

            for student in cohort["students"]:
                session_note = student["ticket_name"] or (
                    "Full Day (AM+PM)" if event.attendance_mode == AttendanceMode.DUAL else "Attended"
                )
                table_rows.append(
                    [
                        Paragraph(str(sl), st["cell"]),
                        Paragraph(_esc(student["full_name"]), st["cell"]),
                        Paragraph(_esc(cohort["cohort_label"]), st["cell"]),
                        Paragraph(_esc(student["roll_number"] or ""), st["cell"]),
                        Paragraph(_esc(session_note), st["cell"]),
                    ]
                )
                sl += 1
                current_row += 1

        tbl = Table(
            table_rows,
            colWidths=[1.1 * cm, 5.8 * cm, 3.4 * cm, 3.4 * cm, 3.7 * cm],
            repeatRows=1,
        )
        tbl.setStyle(TableStyle(row_styles))
        story.append(tbl)
        story.append(Spacer(1, 28))

        story.append(Paragraph("Thanking you,", st["body"]))
        story.append(Spacer(1, 24))

        sig_tbl = Table(
            [
                [
                    Paragraph(f"<b>{_esc(requester_name)}</b><br/>Event Coordinator<br/>{_esc(event.community.name)}", st["small"]),
                    Paragraph("<b>Signature of HOD / Principal</b><br/>With College Seal", ParagraphStyle("SR", parent=st["small"], alignment=2)),
                ]
            ],
            colWidths=[8.7 * cm, 8.7 * cm],
        )
        sig_tbl.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
        story.append(sig_tbl)

    doc.build(story)
    return buf.getvalue()


def compute_attendance_breakdown(event: Event) -> dict:
    """Compute live attendance statistics grouped by department/cohort and ticket tier."""
    regs = list(
        Registration.objects.filter(
            event_id=event.id,
            status__in=CONFIRMED_STATUSES,
        ).select_related("student", "student__department", "ticket")
    )
    total_registered = len(regs)
    attended_count = sum(1 for r in regs if r.status == RegistrationStatus.ATTENDED)
    partial_count = sum(1 for r in regs if r.status == RegistrationStatus.PARTIAL)
    absent_count = max(0, total_registered - attended_count - partial_count)
    rate_pct = round((attended_count / total_registered) * 100.0, 1) if total_registered > 0 else 0.0

    dept_counts: dict[tuple[str, str, int | None], int] = defaultdict(int)
    ticket_counts: dict[str, dict[str, int]] = defaultdict(lambda: {"registered": 0, "attended": 0})

    for reg in regs:
        t_label = reg.ticket.name if reg.ticket_id else "General Entry"
        ticket_counts[t_label]["registered"] += 1
        if reg.status == RegistrationStatus.ATTENDED:
            ticket_counts[t_label]["attended"] += 1
            student = reg.student
            d_name = (
                student.department.name
                if student.department_id
                else (student.department_name.strip() or "General")
            )
            prog = student.program_level or "Other"
            year = student.year_of_study
            dept_counts[(d_name, prog, year)] += 1

    by_department = [
        {
            "department_name": d_name,
            "program_level": prog,
            "year_of_study": year,
            "cohort_label": _cohort_label(prog, year),
            "count": count,
        }
        for (d_name, prog, year), count in sorted(
            dept_counts.items(),
            key=lambda kv: (kv[0][0].lower(), 0 if kv[0][1] == "UG" else 1, kv[0][2] or 99),
        )
    ]
    by_ticket = [
        {
            "ticket_name": name,
            "registered": vals["registered"],
            "attended": vals["attended"],
        }
        for name, vals in sorted(ticket_counts.items(), key=lambda kv: kv[0].lower())
    ]

    return {
        "total_registered": total_registered,
        "attended_count": attended_count,
        "partial_count": partial_count,
        "absent_count": absent_count,
        "attendance_rate_pct": rate_pct,
        "by_department": by_department,
        "by_ticket": by_ticket,
    }


def _fit_photo_flowable(url: str, max_w: float, max_h: float) -> RLImage | None:
    img_bytes, _ = load_media_bytes(url)
    if not img_bytes:
        return None
    try:
        pil = PILImage.open(BytesIO(img_bytes)).convert("RGB")
        pil.thumbnail((1200, 900), PILImage.Resampling.LANCZOS)
        out = BytesIO()
        pil.save(out, format="JPEG", quality=82)
        out.seek(0)
        w, h = pil.size
        scale = min(max_w / w, max_h / h)
        return RLImage(out, width=w * scale, height=h * scale)
    except Exception:
        return None


def generate_event_report_pdf(
    event: Event,
    report: EventReport | None,
    breakdown: dict,
) -> bytes:
    """Merge guided Q&A inputs, compressed photos, and live attendance breakdowns into an A4 PDF."""
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=1.8 * cm,
        rightMargin=1.8 * cm,
        topMargin=1.6 * cm,
        bottomMargin=1.6 * cm,
        title=f"Event Report — {event.title}",
        author=COLLEGE_TITLE,
    )
    st = _base_styles()
    story = []

    answers = (report.answers_json if report and isinstance(report.answers_json, dict) else {}) or {}
    photo_urls = report.get_photo_urls_list() if report is not None else []

    local_start = event.start_at.astimezone(IST)
    local_end = event.end_at.astimezone(IST)
    venue_str = "Online" if event.event_mode == "online" else (event.venue or "Campus")

    # Header
    story.append(Paragraph(COLLEGE_TITLE.upper(), st["college"]))
    story.append(Paragraph("POST-EVENT REPORT", ParagraphStyle("RT", parent=st["sub"], fontName="Helvetica-Bold", fontSize=11, textColor=ROYAL_BLUE)))
    story.append(HRFlowable(width="100%", thickness=1.5, color=ROYAL_BLUE, spaceAfter=10))

    # Event Metadata Table
    story.append(Paragraph("1. Event Overview", st["h2"]))
    meta_rows = [
        [Paragraph("<b>Event Title</b>", st["cell_bold"]), Paragraph(_esc(event.title), st["cell"])],
        [Paragraph("<b>Organizing Community</b>", st["cell_bold"]), Paragraph(_esc(f"{event.community.name} ({event.community.kind.title()})"), st["cell"])],
        [Paragraph("<b>Date &amp; Time</b>", st["cell_bold"]), Paragraph(_esc(f"{local_start.strftime('%d %b %Y, %I:%M %p')} – {local_end.strftime('%d %b %Y, %I:%M %p')} IST"), st["cell"])],
        [Paragraph("<b>Venue / Mode</b>", st["cell_bold"]), Paragraph(_esc(f"{venue_str} ({event.event_mode.replace('_', ' ').title()})"), st["cell"])],
        [Paragraph("<b>Attendance Mode</b>", st["cell_bold"]), Paragraph("Dual Session (Morning + Afternoon)" if event.attendance_mode == AttendanceMode.DUAL else "Single Scan", st["cell"])],
        [Paragraph("<b>Coordinator</b>", st["cell_bold"]), Paragraph(_esc(event.created_by.full_name), st["cell"])],
    ]
    if answers.get("resource_person"):
        meta_rows.append([Paragraph("<b>Resource Person</b>", st["cell_bold"]), Paragraph(_esc(answers["resource_person"]), st["cell"])])
    if answers.get("resource_person_designation"):
        meta_rows.append([Paragraph("<b>Designation / Org</b>", st["cell_bold"]), Paragraph(_esc(answers["resource_person_designation"]), st["cell"])])

    meta_tbl = Table(meta_rows, colWidths=[4.8 * cm, 12.6 * cm])
    meta_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), SURFACE_TINT),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER_SUBTLE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    story.append(meta_tbl)

    # Attendance KPIs
    story.append(Paragraph("2. Live Attendance Breakdown", st["h2"]))
    kpi_tbl = Table(
        [
            [
                Paragraph("<b>Confirmed</b>", st["cell_bold"]),
                Paragraph("<b>Attended</b>", st["cell_bold"]),
                Paragraph("<b>Partial</b>", st["cell_bold"]),
                Paragraph("<b>Absent</b>", st["cell_bold"]),
                Paragraph("<b>Turnout Rate</b>", st["cell_bold"]),
            ],
            [
                Paragraph(str(breakdown["total_registered"]), st["body"]),
                Paragraph(str(breakdown["attended_count"]), st["body"]),
                Paragraph(str(breakdown["partial_count"]), st["body"]),
                Paragraph(str(breakdown["absent_count"]), st["body"]),
                Paragraph(f"{breakdown['attendance_rate_pct']}%", st["body"]),
            ],
        ],
        colWidths=[3.48 * cm] * 5,
    )
    kpi_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), SURFACE_TINT),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER_SUBTLE),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(kpi_tbl)
    story.append(Spacer(1, 8))

    if breakdown["by_department"]:
        d_rows = [[
            Paragraph("<b>Department</b>", ParagraphStyle("DTH", parent=st["cell_bold"], textColor=colors.white)),
            Paragraph("<b>Program &amp; Year</b>", ParagraphStyle("DTH", parent=st["cell_bold"], textColor=colors.white)),
            Paragraph("<b>Attended Count</b>", ParagraphStyle("DTH", parent=st["cell_bold"], textColor=colors.white)),
        ]]
        for item in breakdown["by_department"]:
            d_rows.append([
                Paragraph(_esc(item["department_name"]), st["cell"]),
                Paragraph(_esc(item["cohort_label"]), st["cell"]),
                Paragraph(str(item["count"]), st["cell"]),
            ])
        d_tbl = Table(d_rows, colWidths=[7.4 * cm, 6.2 * cm, 3.8 * cm], repeatRows=1)
        d_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), ROYAL_BLUE),
                    ("GRID", (0, 0), (-1, -1), 0.5, BORDER_SUBTLE),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        story.append(d_tbl)
        story.append(Spacer(1, 8))

    if len(breakdown["by_ticket"]) > 1:
        t_rows = [[
            Paragraph("<b>Competition / Ticket Tier</b>", ParagraphStyle("TTH", parent=st["cell_bold"], textColor=colors.white)),
            Paragraph("<b>Registered</b>", ParagraphStyle("TTH", parent=st["cell_bold"], textColor=colors.white)),
            Paragraph("<b>Attended</b>", ParagraphStyle("TTH", parent=st["cell_bold"], textColor=colors.white)),
        ]]
        for item in breakdown["by_ticket"]:
            t_rows.append([
                Paragraph(_esc(item["ticket_name"]), st["cell"]),
                Paragraph(str(item["registered"]), st["cell"]),
                Paragraph(str(item["attended"]), st["cell"]),
            ])
        t_tbl = Table(t_rows, colWidths=[9.8 * cm, 3.8 * cm, 3.8 * cm], repeatRows=1)
        t_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), ROYAL_BLUE_DARK),
                    ("GRID", (0, 0), (-1, -1), 0.5, BORDER_SUBTLE),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        story.append(t_tbl)

    # Guided Q&A Narrative Sections
    qa_sections = [
        ("3. Objectives", "objectives"),
        ("4. Session Summary", "session_summary"),
        ("5. Key Outcomes &amp; Impact", "outcomes"),
        ("6. Feedback &amp; Follow-up Notes", "follow_up_notes"),
    ]
    for heading, key in qa_sections:
        val = str(answers.get(key) or "").strip()
        if val:
            story.append(Paragraph(heading, st["h2"]))
            story.append(Paragraph(_esc(val).replace("\n", "<br/>"), st["body"]))

    # Event Photos Grid (2 columns, up to 6 images)
    photo_flowables = []
    for p_url in photo_urls[:6]:
        flow = _fit_photo_flowable(str(p_url), max_w=8.2 * cm, max_h=5.6 * cm)
        if flow is not None:
            photo_flowables.append(flow)

    if photo_flowables:
        story.append(Paragraph("7. Event Photographs", st["h2"]))
        grid_rows = []
        for i in range(0, len(photo_flowables), 2):
            left = photo_flowables[i]
            right = photo_flowables[i + 1] if i + 1 < len(photo_flowables) else ""
            grid_rows.append([left, right])
        p_tbl = Table(grid_rows, colWidths=[8.7 * cm, 8.7 * cm])
        p_tbl.setStyle(
            TableStyle(
                [
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("GRID", (0, 0), (-1, -1), 0.3, BORDER_SUBTLE),
                ]
            )
        )
        story.append(p_tbl)

    story.append(Spacer(1, 22))
    story.append(HRFlowable(width="100%", thickness=0.6, color=BORDER_SUBTLE, spaceAfter=10))
    sig_tbl = Table(
        [
            [
                Paragraph(f"<b>Prepared by:</b> {_esc(event.created_by.full_name)}<br/>Coordinator, {_esc(event.community.name)}", st["small"]),
                Paragraph(
                    f"<b>Approved by:</b> {_esc(event.approver.full_name if event.approver_id else 'HOD / Principal')}<br/>Generated on {_esc(timezone.now().astimezone(IST).strftime('%d %b %Y'))}",
                    ParagraphStyle("RS", parent=st["small"], alignment=2),
                ),
            ]
        ],
        colWidths=[8.7 * cm, 8.7 * cm],
    )
    sig_tbl.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
    story.append(sig_tbl)

    doc.build(story)
    return buf.getvalue()
