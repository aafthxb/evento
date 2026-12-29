"""Unit and API tests for models, RBAC/event scoping, auth, and communities."""
from datetime import timedelta
import json
import uuid

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import Client, TestCase
from django.utils import timezone

from config.permissions import (
    ALL_PERMISSIONS,
    has_event_permission,
    has_permission,
)
from core.models import (
    AttendanceMode,
    AuditLog,
    BaseRole,
    CollaboratorRole,
    Community,
    CommunityKind,
    Event,
    EventCollaborator,
    EventReport,
    EventStatus,
    EventTicket,
    EventUpiAccount,
    Notification,
    NotificationKind,
    Profile,
    ProgramLevel,
    Registration,
    RegistrationStatus,
    Role,
    ScopeType,
    UserRole,
)
from core.services.bootstrap import seed_builtin_roles, seed_starter_communities


class PassiffyBackendTests(TestCase):
    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.commerce = Community.objects.get(slug="commerce")
        self.mulearn = Community.objects.get(slug="mulearn")

        self.admin = Profile.objects.create_superuser(
            email="admin@example.com",
            password="StrongPassword123!",
            full_name="Site Admin",
        )
        self.hod_bca = Profile.objects.create_user(
            email="hod.bca@example.com",
            password="StrongPassword123!",
            full_name="BCA HOD",
            base_role=BaseRole.HOD,
        )
        hod_role = Role.objects.get(slug="hod")
        UserRole.objects.create(
            user=self.hod_bca,
            role=hod_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )

        self.teacher = Profile.objects.create_user(
            email="teacher@example.com",
            password="StrongPassword123!",
            full_name="Faculty Member",
            base_role=BaseRole.TEACHER,
        )
        self.student_a = Profile.objects.create_user(
            email="student.a@example.com",
            password="StrongPassword123!",
            full_name="Student A",
            phone="+919847000001",
            program_level=ProgramLevel.UG,
            department=self.bca,
            year_of_study=3,
            roll_number=None,
        )
        self.student_b = Profile.objects.create_user(
            email="student.b@example.com",
            password="StrongPassword123!",
            full_name="Student B",
            phone="+919847000002",
            program_level=ProgramLevel.PG,
            department=self.commerce,
            year_of_study=2,
            roll_number="",  # normalized to None
        )

        now = timezone.now()
        self.event_bca = Event.objects.create(
            slug="bca-tech-talk",
            title="BCA Tech Talk",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=3),
            community=self.bca,
            status=EventStatus.PUBLISHED,
            created_by=self.teacher,
        )
        self.event_commerce = Event.objects.create(
            slug="commerce-summit",
            title="Commerce Summit",
            start_at=now + timedelta(days=5),
            end_at=now + timedelta(days=5, hours=4),
            community=self.commerce,
            status=EventStatus.PUBLISHED,
            created_by=self.admin,
        )

    def test_optional_roll_number_allows_multiple_nulls_and_pg_year_validation(self):
        self.assertIsNone(self.student_a.roll_number)
        self.assertIsNone(self.student_b.roll_number)

        bad_pg = Profile(
            full_name="Invalid PG",
            email="bad.pg@passiffy.test",
            program_level=ProgramLevel.PG,
            department=self.bca,
            year_of_study=3,
        )
        with self.assertRaises(ValidationError):
            bad_pg.full_clean()

    def test_prd_section_19_models_and_constraints(self):
        ticket = EventTicket.objects.create(
            event=self.event_bca,
            name="Coding Contest",
            price=100,
            is_paid=True,
            capacity=50,
            team_size=2,
        )
        upi = EventUpiAccount.objects.create(
            event=self.event_bca,
            label="Club Lead UPI",
            upi_id="lead@okaxis",
        )
        reg = Registration.objects.create(
            event=self.event_bca,
            ticket=ticket,
            student=self.student_a,
            assigned_upi=upi,
            utr_number="123456789012",
            status=RegistrationStatus.PAYMENT_PENDING,
        )
        self.assertEqual(reg.utr_number, "123456789012")

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                Registration.objects.create(
                    event=self.event_bca,
                    ticket=ticket,
                    student=self.student_b,
                    utr_number="123456789012",
                    status=RegistrationStatus.PAYMENT_PENDING,
                )

        report = EventReport.objects.create(
            event=self.event_bca,
            answers_json={"objectives": "Hands-on coding"},
            created_by=self.teacher,
        )
        report.sync_photo_urls(["https://example.com/p1.jpg"])
        self.assertEqual(report.event_id, self.event_bca.id)

    def test_strict_event_collaborator_scoping_and_custom_role(self):
        EventCollaborator.objects.create(
            event=self.event_bca,
            email=self.student_a.email,
            user=self.student_a,
            event_role=CollaboratorRole.EDITOR,
            added_by=self.teacher,
        )
        # Allowed on BCA event for editor perms only
        self.assertTrue(has_event_permission(self.student_a, self.event_bca, "event.edit"))
        self.assertTrue(has_event_permission(self.student_a, self.event_bca, "ticket.customize"))
        self.assertFalse(has_event_permission(self.student_a, self.event_bca, "event.delete"))
        self.assertFalse(has_event_permission(self.student_a, self.event_bca, "attendance.scan"))
        # Zero leakage to Commerce event
        self.assertFalse(has_event_permission(self.student_a, self.event_commerce, "event.edit"))

        # HOD delegation is scoped strictly to BCA community
        self.assertTrue(has_event_permission(self.hod_bca, self.event_bca, "event.approve_community"))
        self.assertFalse(has_event_permission(self.hod_bca, self.event_commerce, "event.approve_community"))

        # Custom role toggleable permission flag
        custom_role = Role.objects.create(
            name="Finance Verifier",
            slug="finance_verifier",
            is_custom=True,
        )
        custom_role.set_permissions({"payment.verify": True, "roles.manage": False})
        UserRole.objects.create(
            user=self.student_b,
            role=custom_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.assertTrue(has_permission(self.student_b, "payment.verify"))
        self.assertFalse(has_permission(self.student_b, "roles.manage"))

    def test_auth_signup_links_pending_collaborator_and_jwt_refresh(self):
        EventCollaborator.objects.create(
            event=self.event_bca,
            email="newstudent@gmail.com",
            user=None,
            event_role=CollaboratorRole.SCANNER,
            added_by=self.teacher,
        )
        # Public self-signup is now disabled
        public_res = self.client.post(
            "/api/auth/signup",
            data=json.dumps(
                {
                    "full_name": "New Student",
                    "email": "newstudent@gmail.com",
                    "phone": "+91 98470 55555",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 2,
                    "roll_number": "WMO26BCA555",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(public_res.status_code, 403, public_res.content)

        # Admin provisions account -> auto-links pending collaborator
        admin_token = self._login("admin@example.com")
        res = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "full_name": "New Student",
                    "email": "newstudent@gmail.com",
                    "phone": "+91 98470 55555",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 2,
                    "roll_number": "WMO26BCA555",
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(res.status_code, 201, res.content)
        body = res.json()
        self.assertEqual(body["user"]["linked_collaborations_count"], 1)
        self.assertEqual(body["user"]["roll_number"], "WMO26BCA555")
        self.assertEqual(body["user"]["department_name"], "BCA")
        self.assertIsNone(body["generated_password"])

        new_user = Profile.objects.get(email="newstudent@gmail.com")
        self.assertTrue(has_event_permission(new_user, self.event_bca, "attendance.scan"))
        self.assertFalse(has_event_permission(new_user, self.event_commerce, "attendance.scan"))

        # Provisioned user can log in, hit /me, and /refresh
        login_res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "newstudent@gmail.com", "password": "SafePassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(login_res.status_code, 200, login_res.content)
        tokens = login_res.json()

        me_res = self.client.get(
            "/api/auth/me",
            HTTP_AUTHORIZATION=f"Bearer {tokens['access']}",
        )
        self.assertEqual(me_res.status_code, 200)
        self.assertEqual(me_res.json()["email"], "newstudent@gmail.com")

        ref_res = self.client.post(
            "/api/auth/refresh",
            data=json.dumps({"refresh": tokens["refresh"]}),
            content_type="application/json",
        )
        self.assertEqual(ref_res.status_code, 200)
        self.assertIn("access", ref_res.json())

    def test_communities_public_list_and_permission_gated_create(self):
        res = self.client.get("/api/communities/?kind=department")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(any(c["slug"] == "bca" for c in res.json()))

        # Student login cannot create community
        stu_resp = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "student.a@example.com", "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(stu_resp.status_code, 200, stu_resp.content)
        stu_login = stu_resp.json()
        deny_res = self.client.post(
            "/api/communities/",
            data=json.dumps({"name": "Robotics", "kind": "club"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_login['access']}",
        )
        self.assertEqual(deny_res.status_code, 403)

        # Admin login can create community
        admin_resp = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "admin@example.com", "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(admin_resp.status_code, 200, admin_resp.content)
        admin_login = admin_resp.json()
        ok_res = self.client.post(
            "/api/communities/",
            data=json.dumps({"name": "Robotics", "kind": "club", "description": "Campus robotics club"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_login['access']}",
        )
        self.assertEqual(ok_res.status_code, 201, ok_res.content)
        self.assertEqual(ok_res.json()["slug"], "robotics")

    def _login(self, email: str, password: str = "StrongPassword123!") -> str:
        resp = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.json()["access"]

    def test_public_events_timeline_filtering_and_slug_visibility(self):
        now = timezone.now()
        ongoing_ev = Event.objects.create(
            slug="live-workshop",
            title="Live Workshop",
            start_at=now - timedelta(hours=1),
            end_at=now + timedelta(hours=2),
            community=self.bca,
            status=EventStatus.PUBLISHED,
            is_paid=False,
            created_by=self.teacher,
        )
        past_ev = Event.objects.create(
            slug="past-hackathon",
            title="Past Hackathon",
            start_at=now - timedelta(days=5),
            end_at=now - timedelta(days=4),
            community=self.mulearn,
            status=EventStatus.COMPLETED,
            is_paid=True,
            registration_fee=100,
            created_by=self.teacher,
        )
        draft_ev = Event.objects.create(
            slug="secret-draft",
            title="Secret Draft",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=2),
            community=self.bca,
            status=EventStatus.DRAFT,
            created_by=self.teacher,
        )

        # Timeline buckets
        up_slugs = {e["slug"] for e in self.client.get("/api/events/?timeline=upcoming").json()}
        self.assertIn(self.event_bca.slug, up_slugs)
        self.assertNotIn(ongoing_ev.slug, up_slugs)
        self.assertNotIn(past_ev.slug, up_slugs)
        self.assertNotIn(draft_ev.slug, up_slugs)

        on_slugs = {e["slug"] for e in self.client.get("/api/events/?timeline=ongoing").json()}
        self.assertIn(ongoing_ev.slug, on_slugs)

        past_slugs = {e["slug"] for e in self.client.get("/api/events/?timeline=past").json()}
        self.assertIn(past_ev.slug, past_slugs)

        free_slugs = {e["slug"] for e in self.client.get("/api/events/?free_only=true").json()}
        self.assertIn(ongoing_ev.slug, free_slugs)
        self.assertNotIn(past_ev.slug, free_slugs)

        # Public cannot see draft; creator can preview draft via Bearer token
        self.assertEqual(self.client.get("/api/events/by-slug/secret-draft").status_code, 404)
        teacher_token = self._login("teacher@example.com")
        self.assertEqual(
            self.client.get(
                "/api/events/by-slug/secret-draft",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            ).status_code,
            200,
        )

    def test_event_approval_routing_and_collaborator_scoping(self):
        stu_token = self._login("student.a@example.com")
        hod_token = self._login("hod.bca@example.com")
        teacher_token = self._login("teacher@example.com")
        now = timezone.now()

        # Student creating with publish=True must route to pending_approval (not published)
        create_res = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Student Proposed Seminar",
                    "community_id": str(self.bca.id),
                    "start_at": (now + timedelta(days=4)).isoformat(),
                    "end_at": (now + timedelta(days=4, hours=2)).isoformat(),
                    "publish": True,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(create_res.status_code, 201, create_res.content)
        proposal = create_res.json()
        self.assertEqual(proposal["status"], "pending_approval")

        # Student cannot self-approve
        deny_approve = self.client.post(
            f"/api/events/{proposal['id']}/status",
            data=json.dumps({"action": "approve"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(deny_approve.status_code, 403)

        # BCA HOD can approve
        ok_approve = self.client.post(
            f"/api/events/{proposal['id']}/status",
            data=json.dumps({"action": "approve", "approval_notes": "Approved by HOD"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(ok_approve.status_code, 200, ok_approve.content)
        self.assertEqual(ok_approve.json()["status"], "published")

        # Teacher invites pending (unregistered) email + existing student_a as editor
        pending_res = self.client.post(
            f"/api/events/{self.event_bca.id}/collaborators",
            data=json.dumps({"email": "future.user@example.com", "event_role": "scanner"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(pending_res.status_code, 201, pending_res.content)
        self.assertTrue(pending_res.json()["is_pending"])
        self.assertIsNone(pending_res.json()["user_id"])

        editor_res = self.client.post(
            f"/api/events/{self.event_bca.id}/collaborators",
            data=json.dumps({"email": "student.a@example.com", "event_role": "editor"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(editor_res.status_code, 201, editor_res.content)
        self.assertFalse(editor_res.json()["is_pending"])

        # Editor can PATCH this event, cannot DELETE it, and cannot PATCH another event
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event_bca.id}",
                data=json.dumps({"venue": "Seminar Hall"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/events/{self.event_bca.id}",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event_commerce.id}",
                data=json.dumps({"venue": "Blocked"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )

    def test_event_status_transitions_rbac_and_audit_logs(self):
        stu_a_token = self._login("student.a@example.com")
        stu_b_token = self._login("student.b@example.com")
        hod_token = self._login("hod.bca@example.com")
        now = timezone.now()

        # Student creates a draft event
        create_res = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Status Transition Workshop",
                    "community_id": str(self.bca.id),
                    "start_at": (now + timedelta(days=6)).isoformat(),
                    "end_at": (now + timedelta(days=6, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(create_res.status_code, 201, create_res.content)
        ev_id = create_res.json()["id"]
        ev_slug = create_res.json()["slug"]
        self.assertEqual(create_res.json()["status"], "draft")
        self.assertFalse(create_res.json()["can_publish_direct"])

        # Add Student B as an Editor collaborator on a separate draft to check editor direct publish block
        editor_draft = Event.objects.create(
            slug="editor-status-draft",
            title="Editor Status Draft",
            start_at=now + timedelta(days=7),
            end_at=now + timedelta(days=7, hours=2),
            community=self.bca,
            status=EventStatus.DRAFT,
            created_by=self.teacher,
        )
        EventCollaborator.objects.create(
            event=editor_draft,
            email=self.student_b.email,
            user=self.student_b,
            event_role=CollaboratorRole.EDITOR,
            added_by=self.teacher,
        )

        # 1. Blocked draft -> published without event.publish_direct (owner & editor)
        owner_pub = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "publish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(owner_pub.status_code, 403, owner_pub.content)
        self.assertEqual(Event.objects.get(id=ev_id).status, EventStatus.DRAFT)

        editor_pub = self.client.post(
            f"/api/events/{editor_draft.id}/status",
            data=json.dumps({"action": "publish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(editor_pub.status_code, 403, editor_pub.content)
        editor_draft.refresh_from_db()
        self.assertEqual(editor_draft.status, EventStatus.DRAFT)

        # 2. Submit + Withdraw (draft -> pending_approval -> draft)
        sub_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "submit"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(sub_res.status_code, 200, sub_res.content)
        self.assertEqual(sub_res.json()["status"], "pending_approval")
        self.assertFalse(sub_res.json()["can_edit"])

        # Unrelated student cannot withdraw
        deny_withdraw = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "withdraw"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(deny_withdraw.status_code, 403, deny_withdraw.content)

        # Owner can withdraw back to draft and regains can_edit
        wd_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "withdraw"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(wd_res.status_code, 200, wd_res.content)
        self.assertEqual(wd_res.json()["status"], "draft")
        self.assertTrue(wd_res.json()["can_edit"])

        # 3. Direct publish with event.publish_direct (HOD in scope)
        hod_pub = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "publish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(hod_pub.status_code, 200, hod_pub.content)
        self.assertEqual(hod_pub.json()["status"], "published")
        self.assertTrue(hod_pub.json()["can_publish_direct"])
        self.assertEqual(self.client.get(f"/api/events/by-slug/{ev_slug}").status_code, 200)

        # 4. Unpublish (published -> draft)
        # Unrelated student cannot unpublish
        deny_unpub = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "unpublish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(deny_unpub.status_code, 403, deny_unpub.content)

        # Approver (HOD) can unpublish; public slug becomes 404
        unpub_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "unpublish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(unpub_res.status_code, 200, unpub_res.content)
        self.assertEqual(unpub_res.json()["status"], "draft")
        self.assertEqual(self.client.get(f"/api/events/by-slug/{ev_slug}").status_code, 404)

        # Re-publish and grant Student B editor role to test published -> completed -> draft / reopen
        self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "publish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        EventCollaborator.objects.create(
            event_id=ev_id,
            email=self.student_b.email,
            user=self.student_b,
            event_role=CollaboratorRole.EDITOR,
            added_by=self.hod_bca,
        )

        # Editor collaborator cannot unpublish published -> draft (hardened RBAC)
        ed_unpub = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "unpublish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(ed_unpub.status_code, 403, ed_unpub.content)

        # Approver (HOD) unpublishes, republishes, and Editor marks completed
        hod_unpub = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "unpublish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(hod_unpub.status_code, 200, hod_unpub.content)
        self.assertEqual(hod_unpub.json()["status"], "draft")
        self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "publish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        comp_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "complete"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(comp_res.status_code, 200, comp_res.content)
        self.assertEqual(comp_res.json()["status"], "completed")

        # 5. Reopen (completed -> published): blocked for editor, allowed for HOD
        deny_reopen = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "reopen"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(deny_reopen.status_code, 403, deny_reopen.content)

        # Editor cannot move completed -> draft or direct publish from draft
        ed_comp_draft = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "unpublish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(ed_comp_draft.status_code, 403, ed_comp_draft.content)
        hod_comp_draft = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "unpublish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(hod_comp_draft.status_code, 200, hod_comp_draft.content)
        self.assertEqual(hod_comp_draft.json()["status"], "draft")
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "publish"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
            ).status_code,
            403,
        )

        # HOD republishes, completes, and reopens
        self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "publish"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "complete"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        reopen_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "reopen"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(reopen_res.status_code, 200, reopen_res.content)
        self.assertEqual(reopen_res.json()["status"], "published")

        # 6. Audit logs record previous_status and status
        for expected_action in (
            "event.withdraw",
            "event.unpublish",
            "event.complete",
            "event.reopen",
        ):
            log_entry = (
                AuditLog.objects.filter(target_id=str(ev_id), action=expected_action)
                .order_by("-created_at")
                .first()
            )
            self.assertIsNotNone(log_entry, f"Missing audit log for {expected_action}")
            self.assertIn("previous_status", log_entry.metadata)
            self.assertIn("status", log_entry.metadata)

    def test_teacher_past_event_participant_lookup_and_email_handover(self):
        now = timezone.now()
        past_ev = Event.objects.create(
            slug="past-commerce-expo",
            title="Past Commerce Expo",
            start_at=now - timedelta(days=3),
            end_at=now - timedelta(days=2),
            community=self.commerce,
            status=EventStatus.COMPLETED,
            created_by=self.admin,
        )
        Registration.objects.create(
            event=past_ev,
            student=self.student_a,
            status=RegistrationStatus.ATTENDED,
        )
        Registration.objects.create(
            event=past_ev,
            student=self.student_b,
            status=RegistrationStatus.WAITLISTED,
        )

        teacher_token = self._login("teacher@example.com")
        stu_token = self._login("student.a@example.com")
        admin_token = self._login("admin@example.com")

        # Teacher can read verified participants of ANY past event (even another dept)
        res = self.client.get(
            f"/api/events/{past_ev.id}/participants",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(res.status_code, 200, res.content)
        emails = [p["email"] for p in res.json()]
        self.assertEqual(emails, [self.student_a.email])

        # Non-organizer teacher gets read-only access (event.view_manage) on other dept events, 403 on mutation
        self.assertEqual(
            self.client.get(
                f"/api/events/{self.event_commerce.id}/participants",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event_commerce.id}",
                data=json.dumps({"title": "Blocked Teacher Edit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            ).status_code,
            403,
        )
        # Student blocked from reading past participant list
        self.assertEqual(
            self.client.get(
                f"/api/events/{past_ev.id}/participants",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )

        # Admin leadership handover by email
        handover = self.client.post(
            f"/api/communities/{self.mulearn.id}/leadership",
            data=json.dumps(
                {
                    "coordinator_email": self.teacher.email,
                    "lead_emails": [self.student_a.email],
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(handover.status_code, 200, handover.content)
        self.assertEqual(handover.json()["coordinator_name"], self.teacher.full_name)
        self.assertIn(str(self.student_a.id), handover.json()["lead_user_ids"])

        # Department communities ignore/clear student leads and do not grant community_lead
        dept_create = self.client.post(
            "/api/communities/",
            data=json.dumps(
                {
                    "name": "Mechanical Engineering",
                    "kind": "department",
                    "coordinator_id": str(self.teacher.id),
                    "lead_user_ids": [str(self.student_b.id)],
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(dept_create.status_code, 201, dept_create.content)
        self.assertEqual(dept_create.json()["lead_user_ids"], [])
        dept_id = dept_create.json()["id"]

        dept_handover = self.client.post(
            f"/api/communities/{dept_id}/leadership",
            data=json.dumps(
                {
                    "coordinator_email": self.teacher.email,
                    "lead_emails": [self.student_b.email],
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(dept_handover.status_code, 200, dept_handover.content)
        self.assertEqual(dept_handover.json()["lead_user_ids"], [])
        self.assertFalse(
            UserRole.objects.filter(
                user=self.student_b,
                role__slug="community_lead",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=dept_id,
            ).exists()
        )

    def test_waitlist_paid_multitier_upi_rotation_and_utr_verification(self):
        now = timezone.now()
        fest = Event.objects.create(
            slug="techfest-2026",
            title="TechFest 2026",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=6),
            community=self.mulearn,
            status=EventStatus.PUBLISHED,
            enable_waitlist=True,
            is_paid=True,
            has_multiple_tickets=True,
            created_by=self.teacher,
        )
        t_coding = EventTicket.objects.create(
            event=fest, name="Coding", price=100, is_paid=True, capacity=1, team_size=1
        )
        t_quiz = EventTicket.objects.create(
            event=fest, name="Tech Quiz", price=0, is_paid=False, capacity=10, team_size=2
        )
        upi_1 = EventUpiAccount.objects.create(
            event=fest, label="Pool 1", upi_id="pool1@okaxis", daily_limit=1
        )
        upi_2 = EventUpiAccount.objects.create(
            event=fest, label="Pool 2", upi_id="pool2@okicici", daily_limit=1
        )

        stu_a_token = self._login("student.a@example.com")
        stu_b_token = self._login("student.b@example.com")
        teacher_token = self._login("teacher@example.com")

        # 1. Waitlist-first: Student A selects Paid Coding + Free Quiz -> held as waitlisted, no QR, no UPI
        reg_res = self.client.post(
            f"/api/events/{fest.id}/register",
            data=json.dumps({"ticket_ids": [str(t_coding.id), str(t_quiz.id)]}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(reg_res.status_code, 201, reg_res.content)
        regs = reg_res.json()
        self.assertEqual(len(regs), 2)
        coding_reg = next(r for r in regs if r["ticket_name"] == "Coding")
        quiz_reg = next(r for r in regs if r["ticket_name"] == "Tech Quiz")
        self.assertEqual(coding_reg["status"], "waitlisted")
        self.assertIsNone(coding_reg["qr_token"])
        self.assertIsNone(coding_reg["assigned_upi_vpa"])

        # Capacity cap (1) blocks Student B on Coding
        cap_res = self.client.post(
            f"/api/events/{fest.id}/register",
            data=json.dumps({"ticket_ids": [str(t_coding.id)]}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(cap_res.status_code, 409)

        # 2. Approve waitlisted paid Coding -> rotates to UPI Pool 1 & moves to payment_pending
        app_coding = self.client.post(
            f"/api/events/{fest.id}/registrations/{coding_reg['id']}/review",
            data=json.dumps({"action": "approve_waitlist"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(app_coding.status_code, 200, app_coding.content)
        self.assertEqual(app_coding.json()["status"], "payment_pending")
        self.assertEqual(app_coding.json()["assigned_upi_vpa"], upi_1.upi_id)
        self.assertIn("upi://pay?", app_coding.json()["upi_deep_link"])

        # Approve waitlisted free Quiz -> immediately confirmed with QR token
        app_quiz = self.client.post(
            f"/api/events/{fest.id}/registrations/{quiz_reg['id']}/review",
            data=json.dumps({"action": "approve_waitlist"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(app_quiz.status_code, 200)
        self.assertEqual(app_quiz.json()["status"], "registered")
        self.assertIsNotNone(app_quiz.json()["qr_token"])

        # 3. Invalid UTR rejected
        bad_utr = self.client.post(
            f"/api/events/{fest.id}/payments/submit",
            data=json.dumps({"registration_ids": [coding_reg["id"]], "utr_number": "12345"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertIn(bad_utr.status_code, (400, 422))

        # Valid 12-digit UTR submitted
        good_utr = self.client.post(
            f"/api/events/{fest.id}/payments/submit",
            data=json.dumps({"registration_ids": [coding_reg["id"]], "utr_number": "998877665544"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(good_utr.status_code, 200, good_utr.content)

        # 4. Verifier confirms payment -> issues QR pass & updates per-UPI subtotal
        ver = self.client.post(
            f"/api/events/{fest.id}/registrations/{coding_reg['id']}/review",
            data=json.dumps({"action": "verify_payment"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(ver.status_code, 200, ver.content)
        self.assertEqual(ver.json()["status"], "registered")
        self.assertIsNotNone(ver.json()["qr_token"])

        queue = self.client.get(
            f"/api/events/{fest.id}/verification-queue",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        ).json()
        self.assertEqual(float(queue["verified_total"]), 100.0)
        pool1_sub = next(u for u in queue["upi_subtotals"] if u["upi_id"] == upi_1.upi_id)
        self.assertEqual(float(pool1_sub["verified_amount"]), 100.0)

        # 5. Round-robin picks Pool 2 next (Pool 1 hit daily_limit=1)
        fest.enable_waitlist = False
        fest.has_multiple_tickets = False
        fest.registration_fee = 50
        fest.save()
        reg_b = self.client.post(
            f"/api/events/{fest.id}/register",
            data=json.dumps({}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(reg_b.status_code, 201, reg_b.content)
        self.assertEqual(reg_b.json()[0]["assigned_upi_vpa"], upi_2.upi_id)

        # Duplicate UTR rejected
        dup_utr = self.client.post(
            f"/api/events/{fest.id}/payments/submit",
            data=json.dumps({"registration_ids": [reg_b.json()[0]["id"]], "utr_number": "998877665544"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_b_token}",
        )
        self.assertEqual(dup_utr.status_code, 409)

    def test_template_config_persistence_and_preview_hook(self):
        teacher_token = self._login("teacher@example.com")
        save_res = self.client.patch(
            f"/api/events/{self.event_bca.id}/templates",
            data=json.dumps(
                {
                    "cert_config_json": {
                        "preset": "minimal",
                        "width": 700,
                        "height": 495,
                        "fields": [
                            {
                                "key": "attendee_name",
                                "label": "Attendee Name",
                                "enabled": True,
                                "x": 320,
                                "y": 210,
                                "fontSize": 28,
                                "color": "#1D4ED8",
                            }
                        ],
                    }
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(save_res.status_code, 200, save_res.content)
        self.assertEqual(save_res.json()["cert_config_json"]["preset"], "minimal")

        # Default unsaved ticket template returned on student registration
        Registration.objects.create(
            event=self.event_bca,
            student=self.student_a,
            qr_token="EV-TPL-DEFAULT1",
            status=RegistrationStatus.REGISTERED,
        )
        from django.core import mail
        from django.test import override_settings

        # Default (ENABLE_NON_AUTH_EMAILS=False): preview does not send outbound email
        mail.outbox.clear()
        prev_res = self.client.post(
            f"/api/events/{self.event_bca.id}/templates/preview",
            data=json.dumps(
                {
                    "kind": "certificate",
                    "student_id": str(self.student_a.id),
                    "send_test_email": True,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(prev_res.status_code, 200, prev_res.content)
        self.assertEqual(prev_res.json()["values"]["attendee_name"], self.student_a.full_name)
        self.assertEqual(prev_res.json()["values"]["roll_number"], "")
        self.assertFalse(prev_res.json()["email_sent"])
        self.assertEqual(len(mail.outbox), 0)

        # Opt-in flag re-enables template preview test email
        with override_settings(ENABLE_NON_AUTH_EMAILS=True):
            prev_enabled = self.client.post(
                f"/api/events/{self.event_bca.id}/templates/preview",
                data=json.dumps(
                    {
                        "kind": "certificate",
                        "student_id": str(self.student_a.id),
                        "send_test_email": True,
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            )
        self.assertEqual(prev_enabled.status_code, 200, prev_enabled.content)
        self.assertTrue(prev_enabled.json()["email_sent"])
        self.assertEqual(len(mail.outbox), 1)

        stu_token = self._login("student.a@example.com")
        my_tickets_default = self.client.get(
            "/api/registrations/me",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(my_tickets_default.status_code, 200, my_tickets_default.content)
        default_item = next(
            r for r in my_tickets_default.json() if r["event_id"] == str(self.event_bca.id)
        )
        self.assertIsNone(default_item["ticket_template_url"])
        self.assertEqual(default_item["ticket_config_json"]["width"], 640)
        self.assertEqual(default_item["ticket_config_json"]["height"], 360)
        self.assertEqual(default_item["ticket_config_json"]["preset"], "collegiate")
        self.assertGreater(len(default_item["ticket_config_json"]["fields"]), 0)

        # Saved custom ticket template returned on student registration
        custom_ticket_cfg = {
            "preset": "minimal",
            "width": 640,
            "height": 360,
            "fields": [
                {
                    "key": "event_title",
                    "label": "Event Title",
                    "enabled": True,
                    "x": 40,
                    "y": 50,
                    "fontFamily": "Plus Jakarta Sans",
                    "fontSize": 20,
                    "fontWeight": "700",
                    "color": "#0F172A",
                    "align": "left",
                },
                {
                    "key": "qr_code",
                    "label": "QR Code Block",
                    "enabled": True,
                    "x": 500,
                    "y": 110,
                    "fontFamily": "JetBrains Mono",
                    "fontSize": 12,
                    "fontWeight": "500",
                    "color": "#0F172A",
                    "align": "center",
                },
            ],
        }
        save_ticket_res = self.client.patch(
            f"/api/events/{self.event_bca.id}/templates",
            data=json.dumps({"ticket_config_json": custom_ticket_cfg}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(save_ticket_res.status_code, 200, save_ticket_res.content)

        my_tickets_custom = self.client.get(
            "/api/registrations/me",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(my_tickets_custom.status_code, 200, my_tickets_custom.content)
        custom_item = next(
            r for r in my_tickets_custom.json() if r["event_id"] == str(self.event_bca.id)
        )
        self.assertEqual(custom_item["ticket_config_json"]["preset"], "minimal")
        self.assertEqual(custom_item["ticket_config_json"]["fields"][0]["x"], 40)
        self.assertEqual(custom_item["ticket_config_json"]["fields"][1]["x"], 500)

    # -----------------------------------------------------------------------
    # Phase 4 & 5: Attendance Scanner, Dual Session, Certs, OD Letters, Reports
    # -----------------------------------------------------------------------

    def test_single_scan_tier_filter_and_scanner_isolation(self):
        # Create second event & delegated scanner scoped ONLY to self.event_bca
        other_event = Event.objects.create(
            slug="other-commerce-event",
            title="Commerce Summit",
            start_at=timezone.now() + timedelta(days=5),
            end_at=timezone.now() + timedelta(days=5, hours=2),
            community=self.commerce,
            status=EventStatus.PUBLISHED,
            created_by=self.teacher,
        )
        scanner_user = Profile.objects.create_user(
            email="scanner@example.com",
            password="StrongPassword123!",
            full_name="Event Scanner",
            base_role=BaseRole.STUDENT,
        )
        EventCollaborator.objects.create(
            event=self.event_bca,
            email=scanner_user.email,
            user=scanner_user,
            event_role=CollaboratorRole.SCANNER,
            added_by=self.teacher,
        )

        tier_a = EventTicket.objects.create(
            event=self.event_bca,
            name="Hackathon",
            price=0,
            is_paid=False,
        )
        tier_b = EventTicket.objects.create(
            event=self.event_bca,
            name="Quiz",
            price=0,
            is_paid=False,
        )
        reg_a = Registration.objects.create(
            event=self.event_bca,
            ticket=tier_a,
            student=self.student_a,
            qr_token="EV-BCA-TIER0001",
            status=RegistrationStatus.REGISTERED,
        )
        reg_other = Registration.objects.create(
            event=other_event,
            student=self.student_b,
            qr_token="EV-COM-OTHER001",
            status=RegistrationStatus.REGISTERED,
        )

        scanner_token = self._login("scanner@example.com")

        # Strict event_id isolation: scanner blocked from other_event
        blocked_roster = self.client.get(
            f"/api/events/{other_event.id}/attendance/roster",
            HTTP_AUTHORIZATION=f"Bearer {scanner_token}",
        )
        self.assertEqual(blocked_roster.status_code, 403)

        blocked_scan = self.client.post(
            f"/api/events/{other_event.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_other.qr_token}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {scanner_token}",
        )
        self.assertEqual(blocked_scan.status_code, 403)

        # Wrong-event QR token rejected
        wrong_ev = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_other.qr_token}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {scanner_token}",
        )
        self.assertEqual(wrong_ev.status_code, 404)

        # Ticket tier mismatch rejected with 409
        mismatch = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "ticket_id": str(tier_b.id)}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {scanner_token}",
        )
        self.assertEqual(mismatch.status_code, 409)

        # Valid single-mode scan marks attended
        ok_scan = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "ticket_id": str(tier_a.id)}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {scanner_token}",
        )
        self.assertEqual(ok_scan.status_code, 200, ok_scan.content)
        self.assertEqual(ok_scan.json()["status"], "attended")
        self.assertEqual(ok_scan.json()["outcome"], "attended")

        # Duplicate scan returns clean 409 already_attended warning (never 500)
        dup_scan = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {scanner_token}",
        )
        self.assertEqual(dup_scan.status_code, 409, dup_scan.content)
        self.assertTrue(dup_scan.json()["already_scanned"])
        self.assertEqual(dup_scan.json()["outcome"], "already_attended")
        self.assertIn("already", dup_scan.json()["detail"].lower())

    def test_dual_session_enforcement_and_certificate_lock(self):
        self.event_bca.attendance_mode = "dual"
        self.event_bca.save(update_fields=["attendance_mode"])

        reg_a = Registration.objects.create(
            event=self.event_bca,
            student=self.student_a,
            qr_token="EV-DUAL-0000001",
            status=RegistrationStatus.REGISTERED,
        )
        teacher_token = self._login("teacher@example.com")
        stu_a_token = self._login("student.a@example.com")

        # Morning scan -> partial
        m1 = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "session": "morning"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(m1.status_code, 200, m1.content)
        self.assertEqual(m1.json()["status"], "partial")
        self.assertEqual(m1.json()["outcome"], "partial")

        # Duplicate morning scan returns 409 and stays partial (does NOT unlock afternoon/attended)
        m2 = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "session": "morning"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(m2.status_code, 409, m2.content)
        self.assertEqual(m2.json()["status"], "partial")
        self.assertTrue(m2.json()["already_scanned"])
        self.assertEqual(m2.json()["outcome"], "already_scanned_session")
        self.assertIn("already", m2.json()["detail"].lower())

        # PRD AC #8: partial registration CANNOT download certificate or be emailed
        locked_dl = self.client.get(
            f"/api/certificates/{reg_a.id}/download",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(locked_dl.status_code, 403)

        my_certs_partial = self.client.get(
            "/api/certificates/me",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(my_certs_partial.status_code, 200)
        self.assertEqual(len(my_certs_partial.json()), 1)
        self.assertFalse(my_certs_partial.json()[0]["is_eligible"])

        batch_skip = self.client.post(
            f"/api/events/{self.event_bca.id}/certificates/send-batch",
            data=json.dumps({"batch_size": 10}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(batch_skip.status_code, 200)
        self.assertEqual(batch_skip.json()["total_eligible"], 0)
        self.assertEqual(batch_skip.json()["sent_count"], 0)

        # Afternoon scan -> attended, unlocking certificate PDF
        aft = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "session": "afternoon"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(aft.status_code, 200)
        self.assertEqual(aft.json()["status"], "attended")
        self.assertEqual(aft.json()["outcome"], "attended")

        # Repeat afternoon/auto scan after both sessions completed returns 409
        aft_dup = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "session": "afternoon"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(aft_dup.status_code, 409, aft_dup.content)
        self.assertTrue(aft_dup.json()["already_scanned"])
        self.assertEqual(aft_dup.json()["outcome"], "already_scanned_session")
        self.assertIn("already", aft_dup.json()["detail"].lower())

        auto_dup = self.client.post(
            f"/api/events/{self.event_bca.id}/attendance/scan",
            data=json.dumps({"qr_token": reg_a.qr_token, "session": "auto"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(auto_dup.status_code, 409, auto_dup.content)
        self.assertTrue(auto_dup.json()["already_scanned"])
        self.assertEqual(auto_dup.json()["outcome"], "already_attended")
        self.assertIn("already", auto_dup.json()["detail"].lower())

        ok_dl = self.client.get(
            f"/api/certificates/{reg_a.id}/download",
            HTTP_AUTHORIZATION=f"Bearer {stu_a_token}",
        )
        self.assertEqual(ok_dl.status_code, 200)
        self.assertEqual(ok_dl["Content-Type"], "application/pdf")
        self.assertTrue(ok_dl.content.startswith(b"%PDF-"))

    def test_manual_override_chunked_cert_emails_od_and_reports(self):
        from django.core import mail

        # Make event past so faculty read-only lookup also executes cleanly
        past_ev = Event.objects.create(
            slug="past-campus-symposium",
            title="Past Campus Symposium",
            start_at=timezone.now() - timedelta(days=3),
            end_at=timezone.now() - timedelta(days=3) + timedelta(hours=4),
            community=self.bca,
            status=EventStatus.COMPLETED,
            attendance_mode="single",
            created_by=self.teacher,
            venue="Main Auditorium",
        )
        reg_a = Registration.objects.create(
            event=past_ev,
            student=self.student_a,
            qr_token="EV-PAST-000001",
            status=RegistrationStatus.REGISTERED,
        )
        reg_b = Registration.objects.create(
            event=past_ev,
            student=self.student_b,
            qr_token="EV-PAST-000002",
            status=RegistrationStatus.REGISTERED,
        )
        teacher_token = self._login("teacher@example.com")

        # Roster search by phone / email
        roster_phone = self.client.get(
            f"/api/events/{past_ev.id}/attendance/roster?search=9847000001",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(roster_phone.status_code, 200)
        self.assertEqual(len(roster_phone.json()["entries"]), 1)
        self.assertEqual(roster_phone.json()["entries"][0]["email"], "student.a@example.com")

        # Manual override check-in for both students
        for reg in (reg_a, reg_b):
            res = self.client.post(
                f"/api/events/{past_ev.id}/attendance/scan",
                data=json.dumps({"registration_id": str(reg.id), "source": "manual"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            )
            self.assertEqual(res.status_code, 200, res.content)
            self.assertEqual(res.json()["status"], "attended")

        # Faculty read-only participant lookup reflects updated attended statuses
        part_res = self.client.get(
            f"/api/events/{past_ev.id}/participants?status=attended",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(part_res.status_code, 200)
        self.assertEqual(len(part_res.json()), 2)
        self.assertTrue(all(p["morning_scanned_at"] is not None for p in part_res.json()))

        from django.test import override_settings

        # Default (ENABLE_NON_AUTH_EMAILS=False): certificate batch does NOT send outbound emails
        mail.outbox.clear()
        b_disabled = self.client.post(
            f"/api/events/{past_ev.id}/certificates/send-batch",
            data=json.dumps({"batch_size": 1}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(b_disabled.status_code, 200, b_disabled.content)
        self.assertEqual(b_disabled.json()["processed_count"], 0)
        self.assertEqual(b_disabled.json()["sent_count"], 0)
        self.assertEqual(b_disabled.json()["remaining_count"], 2)
        self.assertTrue(b_disabled.json()["emails_disabled"])
        self.assertEqual(len(mail.outbox), 0)

        # Chunked certificate emails work when explicitly re-enabled via ENABLE_NON_AUTH_EMAILS=True
        mail.outbox.clear()
        with override_settings(ENABLE_NON_AUTH_EMAILS=True):
            b1 = self.client.post(
                f"/api/events/{past_ev.id}/certificates/send-batch",
                data=json.dumps({"batch_size": 1}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            )
            self.assertEqual(b1.status_code, 200, b1.content)
            self.assertEqual(b1.json()["sent_count"], 1)
            self.assertEqual(b1.json()["remaining_count"], 1)
            self.assertEqual(len(mail.outbox), 1)
            self.assertTrue(len(mail.outbox[0].attachments) == 1)
            self.assertEqual(mail.outbox[0].attachments[0][2], "application/pdf")

            b2 = self.client.post(
                f"/api/events/{past_ev.id}/certificates/send-batch",
                data=json.dumps({"batch_size": 1}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            )
            self.assertEqual(b2.status_code, 200)
            self.assertEqual(b2.json()["sent_count"], 1)
            self.assertEqual(b2.json()["remaining_count"], 0)
            self.assertEqual(len(mail.outbox), 2)

        # OD Letters grouped by UG/PG -> Dept -> Year
        od_prev = self.client.get(
            f"/api/events/{past_ev.id}/od-letters/preview",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(od_prev.status_code, 200, od_prev.content)
        self.assertEqual(od_prev.json()["total_attendees"], 2)
        dept_names = {d["department_name"] for d in od_prev.json()["departments"]}
        self.assertEqual(dept_names, {"BCA", "Commerce"})

        od_pdf = self.client.get(
            f"/api/events/{past_ev.id}/od-letters/pdf",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(od_pdf.status_code, 200)
        self.assertEqual(od_pdf["Content-Type"], "application/pdf")
        self.assertTrue(od_pdf.content.startswith(b"%PDF-"))

        # Post-Event Report upsert + PDF export
        upsert_rep = self.client.put(
            f"/api/events/{past_ev.id}/report",
            data=json.dumps(
                {
                    "answers_json": {
                        "objectives": "Promote applied computing among UG and PG students.",
                        "resource_person": "Dr. Ananya Nair",
                        "session_summary": "Hands-on talks and Q&A sessions.",
                        "outcomes": "100% turnout from confirmed attendees.",
                    },
                    "photo_urls": [],
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(upsert_rep.status_code, 200, upsert_rep.content)
        self.assertEqual(upsert_rep.json()["attendance_breakdown"]["attended_count"], 2)
        self.assertEqual(upsert_rep.json()["attendance_breakdown"]["attendance_rate_pct"], 100.0)

        rep_pdf = self.client.get(
            f"/api/events/{past_ev.id}/report/pdf",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(rep_pdf.status_code, 200)
        self.assertEqual(rep_pdf["Content-Type"], "application/pdf")
        self.assertTrue(rep_pdf.content.startswith(b"%PDF-"))

    def test_forgot_password_and_reset_password_flow(self):
        import re
        from urllib.parse import parse_qs, urlparse
        from django.conf import settings
        from django.core import mail

        # Forgot/reset password emails MUST remain enabled even when non-auth emails are off
        self.assertFalse(settings.ENABLE_NON_AUTH_EMAILS)

        # 1. Non-enumerating forgot-password response for unknown email
        mail.outbox.clear()
        unknown_res = self.client.post(
            "/api/auth/forgot-password",
            data=json.dumps({"email": "nobody@example.com"}),
            content_type="application/json",
        )
        self.assertEqual(unknown_res.status_code, 200, unknown_res.content)
        self.assertEqual(len(mail.outbox), 0)

        # 2. Forgot-password for existing user returns identical generic message and sends email
        known_res = self.client.post(
            "/api/auth/forgot-password",
            data=json.dumps({"email": self.student_a.email}),
            content_type="application/json",
        )
        self.assertEqual(known_res.status_code, 200, known_res.content)
        self.assertEqual(known_res.json()["detail"], unknown_res.json()["detail"])
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, [self.student_a.email])

        match = re.search(r"https?://\S+/reset-password\?\S+", mail.outbox[0].body)
        self.assertIsNotNone(match, mail.outbox[0].body)
        parsed = urlparse(match.group(0))
        qs = parse_qs(parsed.query)
        uid = qs["uid"][0]
        token = qs["token"][0]

        # 3. Invalid token or tampered uid is rejected with 400
        bad_token_res = self.client.post(
            "/api/auth/reset-password",
            data=json.dumps(
                {
                    "uid": uid,
                    "token": "invalid-token-123",
                    "new_password": "NewStrongPassword123!",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(bad_token_res.status_code, 400, bad_token_res.content)

        bad_uid_res = self.client.post(
            "/api/auth/reset-password",
            data=json.dumps(
                {
                    "uid": "not-valid-base64",
                    "token": token,
                    "new_password": "NewStrongPassword123!",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(bad_uid_res.status_code, 400, bad_uid_res.content)

        # 4. Valid reset updates password and invalidates the token for reuse
        reset_res = self.client.post(
            "/api/auth/reset-password",
            data=json.dumps(
                {
                    "uid": uid,
                    "token": token,
                    "new_password": "NewStrongPassword123!",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(reset_res.status_code, 200, reset_res.content)

        # Old password rejected, new password accepted
        old_login = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": self.student_a.email, "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(old_login.status_code, 401)

        new_login = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": self.student_a.email, "password": "NewStrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(new_login.status_code, 200)

        # Token cannot be reused after password change
        reuse_res = self.client.post(
            "/api/auth/reset-password",
            data=json.dumps(
                {
                    "uid": uid,
                    "token": token,
                    "new_password": "AnotherPassword123!",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(reuse_res.status_code, 400)

    def test_event_creation_community_rbac(self):
        now = timezone.now()
        payload_for = lambda cid, title: json.dumps(
            {
                "title": title,
                "community_id": str(cid),
                "start_at": (now + timedelta(days=3)).isoformat(),
                "end_at": (now + timedelta(days=3, hours=2)).isoformat(),
                "publish": False,
            }
        )

        # 1. BCA student with no club leads: BCA allowed, Commerce & MuLearn return 403
        stu_token = self._login("student.a@example.com")
        ok_bca = self.client.post(
            "/api/events/",
            data=payload_for(self.bca.id, "BCA Student Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(ok_bca.status_code, 201, ok_bca.content)

        deny_commerce = self.client.post(
            "/api/events/",
            data=payload_for(self.commerce.id, "Unauthorized Commerce Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(deny_commerce.status_code, 403, deny_commerce.content)

        deny_mulearn = self.client.post(
            "/api/events/",
            data=payload_for(self.mulearn.id, "Unauthorized MuLearn Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(deny_mulearn.status_code, 403, deny_mulearn.content)

        # 2. Grant student_a Community Lead on MuLearn -> MuLearn now allowed, Commerce still 403
        UserRole.objects.get_or_create(
            user=self.student_a,
            role=Role.objects.get(slug="community_lead"),
            scope_type=ScopeType.COMMUNITY,
            scope_community=self.mulearn,
        )

        ok_mulearn = self.client.post(
            "/api/events/",
            data=payload_for(self.mulearn.id, "MuLearn Lead Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(ok_mulearn.status_code, 201, ok_mulearn.content)

        still_deny_commerce = self.client.post(
            "/api/events/",
            data=payload_for(self.commerce.id, "Still Denied Commerce Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(still_deny_commerce.status_code, 403, still_deny_commerce.content)

        # 3. Unassigned teacher (no department, no community role) cannot draft in Commerce
        teacher_token = self._login("teacher@example.com")
        deny_teacher = self.client.post(
            "/api/events/",
            data=payload_for(self.commerce.id, "Unassigned Teacher Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(deny_teacher.status_code, 403, deny_teacher.content)

        # 4. Super Admin and Principal can draft in any community
        admin_token = self._login("admin@example.com")
        ok_admin_commerce = self.client.post(
            "/api/events/",
            data=payload_for(self.commerce.id, "Admin Commerce Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(ok_admin_commerce.status_code, 201, ok_admin_commerce.content)

        Profile.objects.create_user(
            email="principal@example.com",
            password="StrongPassword123!",
            full_name="Campus Principal",
            base_role=BaseRole.PRINCIPAL,
        )
        principal_token = self._login("principal@example.com")
        ok_principal_commerce = self.client.post(
            "/api/events/",
            data=payload_for(self.commerce.id, "Principal Commerce Draft"),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {principal_token}",
        )
        self.assertEqual(ok_principal_commerce.status_code, 201, ok_principal_commerce.content)

    def test_health_endpoint_returns_200(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body.get("status"), "ok")

    def test_ensure_superuser_command_is_idempotent(self):
        from io import StringIO
        from unittest.mock import patch
        from django.core.management import call_command

        out = StringIO()
        with patch.dict("os.environ", {"DJANGO_SUPERUSER_EMAIL": "", "DJANGO_SUPERUSER_PASSWORD": ""}):
            call_command("ensure_superuser", stdout=out)
        self.assertIn("skipping", out.getvalue())

        env = {
            "DJANGO_SUPERUSER_EMAIL": "superadmin@example.com",
            "DJANGO_SUPERUSER_PASSWORD": "InitialSuperPassword123!",
            "DJANGO_SUPERUSER_NAME": "Campus Super Admin",
        }
        with patch.dict("os.environ", env):
            call_command("ensure_superuser", stdout=StringIO())

        user = Profile.objects.get(email="superadmin@example.com")
        self.assertTrue(user.is_superuser)
        self.assertTrue(user.is_staff)
        self.assertEqual(user.base_role, BaseRole.ADMIN)
        self.assertEqual(user.full_name, "Campus Super Admin")
        self.assertTrue(user.check_password("InitialSuperPassword123!"))
        self.assertTrue(
            UserRole.objects.filter(
                user=user,
                role__slug="admin",
                scope_type=ScopeType.GLOBAL,
            ).exists()
        )

        # Re-running with a different password must skip and never overwrite the existing password
        env_retry = {
            "DJANGO_SUPERUSER_EMAIL": "superadmin@example.com",
            "DJANGO_SUPERUSER_PASSWORD": "DifferentPassword999!",
        }
        retry_out = StringIO()
        with patch.dict("os.environ", env_retry):
            call_command("ensure_superuser", stdout=retry_out)
        self.assertIn("already exists", retry_out.getvalue())
        user.refresh_from_db()
        self.assertTrue(user.check_password("InitialSuperPassword123!"))
        self.assertFalse(user.check_password("DifferentPassword999!"))

    def test_private_and_sensitive_endpoints_return_no_store_headers(self):
        admin_token = self._login("admin@example.com")
        student_token = self._login("student.a@example.com")

        # Login POST response must be private, no-store
        login_res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "student.a@example.com", "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(login_res.status_code, 200)
        self.assertEqual(login_res.headers.get("Cache-Control"), "private, no-store")
        login_vary = login_res.headers.get("Vary", "")
        self.assertIn("Authorization", login_vary)
        self.assertIn("Cookie", login_vary)

        sensitive_gets = [
            ("/api/auth/me", student_token),
            ("/api/registrations/me", student_token),
            ("/api/certificates/me", student_token),
            ("/api/events/managed", admin_token),
            ("/api/roles/", admin_token),
            ("/api/communities/directory/users", admin_token),
            (f"/api/events/by-slug/{self.event_bca.slug}", None),
            (f"/api/events/by-slug/{self.event_bca.slug}", admin_token),
        ]
        for path, token in sensitive_gets:
            headers = {"HTTP_AUTHORIZATION": f"Bearer {token}"} if token else {}
            res = self.client.get(path, **headers)
            self.assertEqual(res.status_code, 200, f"{path} failed: {res.content}")
            self.assertEqual(
                res.headers.get("Cache-Control"),
                "private, no-store",
                f"Expected private, no-store for {path}",
            )
            vary = res.headers.get("Vary", "")
            self.assertIn("Authorization", vary, f"Missing Authorization in Vary for {path}")
            self.assertIn("Cookie", vary, f"Missing Cookie in Vary for {path}")

    def test_public_catalog_cache_headers_and_auth_separation(self):
        admin_token = self._login("admin@example.com")

        for path in ("/api/events/", "/api/communities/"):
            anon_res = self.client.get(path)
            self.assertEqual(anon_res.status_code, 200)
            anon_cc = anon_res.headers.get("Cache-Control", "")
            self.assertIn("public", anon_cc, f"Expected public Cache-Control on anonymous {path}")
            self.assertIn("max-age=", anon_cc)
            self.assertIn("Authorization", anon_res.headers.get("Vary", ""))

            authed_res = self.client.get(path, HTTP_AUTHORIZATION=f"Bearer {admin_token}")
            self.assertEqual(authed_res.status_code, 200)
            self.assertEqual(
                authed_res.headers.get("Cache-Control"),
                "private, no-store",
                f"Expected private, no-store on authenticated {path}",
            )
            vary = authed_res.headers.get("Vary", "")
            self.assertIn("Authorization", vary)
            self.assertIn("Cookie", vary)

    def test_public_catalog_cache_invalidates_on_writes(self):
        from django.core.cache import cache

        cache.clear()
        admin_token = self._login("admin@example.com")

        # Warm events cache
        res_before = self.client.get("/api/events/")
        self.assertEqual(res_before.status_code, 200)
        titles_before = {e["title"] for e in res_before.json()}
        self.assertNotIn("Cache Invalidation Summit", titles_before)

        # Create a published event via API
        now = timezone.now()
        create_ev = self.client.post(
            "/api/events/",
            data=json.dumps({
                "title": "Cache Invalidation Summit",
                "community_id": str(self.bca.id),
                "venue": "Main Hall",
                "start_at": (now + timedelta(days=3)).isoformat(),
                "end_at": (now + timedelta(days=3, hours=2)).isoformat(),
                "publish": True,
            }),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(create_ev.status_code, 201, create_ev.content)
        ev_id = create_ev.json()["id"]

        res_after_create = self.client.get("/api/events/")
        self.assertEqual(res_after_create.status_code, 200)
        self.assertIn("Cache Invalidation Summit", {e["title"] for e in res_after_create.json()})

        # Delete via API and confirm immediate invalidation
        del_ev = self.client.delete(
            f"/api/events/{ev_id}",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(del_ev.status_code, 200)
        res_after_delete = self.client.get("/api/events/")
        self.assertNotIn("Cache Invalidation Summit", {e["title"] for e in res_after_delete.json()})

        # Warm communities cache and verify create invalidates immediately
        comm_before = self.client.get("/api/communities/")
        self.assertEqual(comm_before.status_code, 200)
        self.assertNotIn("Robotics Club Test", {c["name"] for c in comm_before.json()})

        create_comm = self.client.post(
            "/api/communities/",
            data=json.dumps({
                "name": "Robotics Club Test",
                "slug": "robotics-club-test",
                "kind": "club",
                "description": "Robotics club",
                "is_active": True,
            }),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(create_comm.status_code, 201, create_comm.content)

        comm_after = self.client.get("/api/communities/")
        self.assertIn("Robotics Club Test", {c["name"] for c in comm_after.json()})

    def test_ranked_rbac_hierarchy_and_scope_enforcement(self):
        # Verify built-in ranks were seeded cleanly
        student_role = Role.objects.get(slug="student")
        lead_role = Role.objects.get(slug="community_lead")
        teacher_role = Role.objects.get(slug="teacher")
        hod_role = Role.objects.get(slug="hod")
        principal_role = Role.objects.get(slug="principal")
        admin_role = Role.objects.get(slug="admin")
        self.assertEqual(student_role.rank, 10)
        self.assertEqual(lead_role.rank, 20)
        self.assertEqual(teacher_role.rank, 30)
        self.assertEqual(hod_role.rank, 50)
        self.assertEqual(principal_role.rank, 80)
        self.assertEqual(admin_role.rank, 100)

        # Principal & HOD hold roles.manage by default so they can assign existing roles
        # within their hierarchy, while role definition CRUD remains strictly Admin-only.
        self.assertTrue(principal_role.get_permissions_dict(ALL_PERMISSIONS).get("roles.manage"))
        self.assertTrue(hod_role.get_permissions_dict(ALL_PERMISSIONS).get("roles.manage"))

        principal = Profile.objects.create_user(
            email="principal.rbac@example.com",
            password="StrongPassword123!",
            full_name="Campus Principal",
            base_role=BaseRole.PRINCIPAL,
        )
        principal_assignment = UserRole.objects.create(
            user=principal,
            role=principal_role,
            scope_type=ScopeType.GLOBAL,
        )

        hod_token = self._login("hod.bca@example.com")
        principal_token = self._login("principal.rbac@example.com")
        admin_token = self._login("admin@example.com")
        stu_token = self._login("student.a@example.com")
        teacher_token = self._login("teacher@example.com")

        # 1. /api/auth/me exposes accurate rank & role-management metadata
        hod_me = self.client.get("/api/auth/me", HTTP_AUTHORIZATION=f"Bearer {hod_token}").json()
        self.assertTrue(hod_me["can_manage_roles"])
        self.assertFalse(hod_me["can_manage_roles_globally"])
        self.assertEqual(hod_me["manageable_role_community_ids"], [str(self.bca.id)])
        self.assertEqual(hod_me["max_role_rank"], 50)
        self.assertIn("roles.manage", hod_me["permissions"])

        principal_me = self.client.get(
            "/api/auth/me", HTTP_AUTHORIZATION=f"Bearer {principal_token}"
        ).json()
        self.assertTrue(principal_me["can_manage_roles"])
        self.assertTrue(principal_me["can_manage_roles_globally"])
        self.assertEqual(principal_me["max_role_rank"], 80)

        stu_me = self.client.get("/api/auth/me", HTTP_AUTHORIZATION=f"Bearer {stu_token}").json()
        self.assertFalse(stu_me["can_manage_roles"])
        self.assertEqual(stu_me["max_role_rank"], 10)

        # 2. Non-admin without directory/role-management access gets 403 on role endpoints
        for token in (stu_token, teacher_token):
            self.assertEqual(
                self.client.get("/api/roles/permissions", HTTP_AUTHORIZATION=f"Bearer {token}").status_code,
                403,
            )
            self.assertEqual(
                self.client.post(
                    "/api/roles/",
                    data=json.dumps({"name": "Rogue Role", "rank": 5, "permissions_json": {}}),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {token}",
                ).status_code,
                403,
            )

        # 3. HOD (rank 50, BCA-scoped) can assign & remove existing roles BELOW HOD rank
        #    (Teacher, Teacher-in-Charge, Student, Club Lead) for users in BCA
        coord_role = Role.objects.get(slug="community_coordinator")
        bca_faculty = Profile.objects.create_user(
            email="bca.faculty.rbac@example.com",
            password="StrongPassword123!",
            full_name="BCA Faculty RBAC",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        # HOD cannot assign roles to a user with no department (self.teacher has department=None)
        self.assertEqual(
            self.client.post(
                "/api/roles/assignments",
                data=json.dumps(
                    {
                        "role_id": str(teacher_role.id),
                        "user_email": self.teacher.email,
                        "scope_type": "community",
                        "scope_id": str(self.bca.id),
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )

        assign_res = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(teacher_role.id),
                    "user_email": bca_faculty.email,
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(assign_res.status_code, 201, assign_res.content)
        assignment_id = assign_res.json()["id"]
        self.assertEqual(assign_res.json()["role_rank"], teacher_role.rank)

        del_res = self.client.delete(
            f"/api/roles/assignments/{assignment_id}",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(del_res.status_code, 200, del_res.content)

        # HOD can assign Teacher-in-Charge (40) & Student (10) in BCA, and Club Lead (20) on a club for BCA user
        for dept_role in (coord_role, student_role):
            ok_dept = self.client.post(
                "/api/roles/assignments",
                data=json.dumps(
                    {
                        "role_id": str(dept_role.id),
                        "user_email": bca_faculty.email,
                        "scope_type": "community",
                        "scope_id": str(self.bca.id),
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            )
            self.assertEqual(ok_dept.status_code, 201, f"HOD->{dept_role.slug}: {ok_dept.content}")
            self.assertEqual(
                self.client.delete(
                    f"/api/roles/assignments/{ok_dept.json()['id']}",
                    HTTP_AUTHORIZATION=f"Bearer {hod_token}",
                ).status_code,
                200,
            )

        lead_ok = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(lead_role.id),
                    "user_email": self.student_a.email,
                    "scope_type": "community",
                    "scope_id": str(self.mulearn.id),
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_token}",
        )
        self.assertEqual(lead_ok.status_code, 201, lead_ok.content)
        self.assertEqual(
            self.client.delete(
                f"/api/roles/assignments/{lead_ok.json()['id']}",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            200,
        )

        # HOD cannot assign roles to users in another department
        self.assertEqual(
            self.client.post(
                "/api/roles/assignments",
                data=json.dumps(
                    {
                        "role_id": str(teacher_role.id),
                        "user_email": self.student_b.email,  # Commerce student
                        "scope_type": "community",
                        "scope_id": str(self.bca.id),
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )

        # 4. HOD gets 403 removing Principal (80), assigning HOD (50) / Principal (80) / Admin (100), global scope, or another dept
        self.assertEqual(
            self.client.delete(
                f"/api/roles/assignments/{principal_assignment.id}",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )
        for blocked_payload in (
            {
                "role_id": str(hod_role.id),
                "user_email": self.teacher.email,
                "scope_type": "community",
                "scope_id": str(self.bca.id),
            },
            {
                "role_id": str(principal_role.id),
                "user_email": self.teacher.email,
                "scope_type": "global",
            },
            {
                "role_id": str(admin_role.id),
                "user_email": self.teacher.email,
                "scope_type": "community",
                "scope_id": str(self.bca.id),
            },
            {
                "role_id": str(teacher_role.id),
                "user_email": self.teacher.email,
                "scope_type": "global",
            },
            {
                "role_id": str(teacher_role.id),
                "user_email": self.teacher.email,
                "scope_type": "community",
                "scope_id": str(self.commerce.id),
            },
        ):
            self.assertEqual(
                self.client.post(
                    "/api/roles/assignments",
                    data=json.dumps(blocked_payload),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {hod_token}",
                ).status_code,
                403,
            )

        # HOD cannot remove a teacher assignment in another department
        commerce_teacher = UserRole.objects.create(
            user=self.teacher,
            role=teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.commerce.id,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/roles/assignments/{commerce_teacher.id}",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )

        # HOD cannot create, edit, or delete any role definition
        self.assertEqual(
            self.client.post(
                "/api/roles/",
                data=json.dumps({"name": "Fake HOD", "rank": 25, "permissions_json": {}}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/roles/{teacher_role.id}",
                data=json.dumps({"name": "Hacked Teacher"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )

        # 5. Principal (80, campus-wide) can assign existing roles <= 80 (including Principal),
        #    cannot assign Admin (100), cannot touch Admin accounts, and cannot create/edit/delete roles.
        p_assign = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(hod_role.id),
                    "user_email": self.teacher.email,
                    "scope_type": "community",
                    "scope_id": str(self.commerce.id),
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {principal_token}",
        )
        self.assertEqual(p_assign.status_code, 201, p_assign.content)
        self.assertEqual(
            self.client.delete(
                f"/api/roles/assignments/{p_assign.json()['id']}",
                HTTP_AUTHORIZATION=f"Bearer {principal_token}",
            ).status_code,
            200,
        )
        p_assign_principal = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(principal_role.id),
                    "user_email": self.teacher.email,
                    "scope_type": "global",
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {principal_token}",
        )
        self.assertEqual(p_assign_principal.status_code, 201, p_assign_principal.content)
        self.assertEqual(
            self.client.delete(
                f"/api/roles/assignments/{p_assign_principal.json()['id']}",
                HTTP_AUTHORIZATION=f"Bearer {principal_token}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                "/api/roles/assignments",
                data=json.dumps(
                    {
                        "role_id": str(admin_role.id),
                        "user_email": self.teacher.email,
                        "scope_type": "global",
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {principal_token}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/api/roles/",
                data=json.dumps({"name": "Vice Principal", "rank": 60, "permissions_json": {}}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {principal_token}",
            ).status_code,
            403,
        )
        super_assign = UserRole.objects.create(
            user=self.admin,
            role=teacher_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/roles/assignments/{super_assign.id}",
                HTTP_AUTHORIZATION=f"Bearer {principal_token}",
            ).status_code,
            403,
        )

        # 6. Admin can create, edit, and delete custom roles and bypasses rank/scope limits
        ok_super_role = self.client.post(
            "/api/roles/",
            data=json.dumps(
                {
                    "name": "Campus Director",
                    "rank": 95,
                    "permissions_json": {"communities.manage": True, "roles.manage": True},
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(ok_super_role.status_code, 201, ok_super_role.content)
        custom_role_id = ok_super_role.json()["id"]
        # Principal and HOD both get 403 editing or deleting the custom role
        for tok in (principal_token, hod_token):
            self.assertEqual(
                self.client.patch(
                    f"/api/roles/{custom_role_id}",
                    data=json.dumps({"name": "Blocked Rename"}),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.delete(
                    f"/api/roles/{custom_role_id}",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )
        # Admin can edit and delete the custom role
        self.assertEqual(
            self.client.patch(
                f"/api/roles/{custom_role_id}",
                data=json.dumps({"name": "Updated Campus Director"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {admin_token}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/roles/{custom_role_id}",
                HTTP_AUTHORIZATION=f"Bearer {admin_token}",
            ).status_code,
            200,
        )

    def test_superuser_no_userrole_and_student_dept_name_draft_eligibility(self):
        # Superuser with base_role=student and ZERO UserRole rows sees ALL active communities
        bare_super = Profile.objects.create(
            email="bare.super@example.com",
            full_name="Bare Superuser",
            base_role=BaseRole.STUDENT,
            is_staff=True,
            is_superuser=True,
        )
        bare_super.set_password("StrongPassword123!")
        bare_super.save()
        self.assertEqual(UserRole.objects.filter(user=bare_super).count(), 0)

        bare_token = self._login("bare.super@example.com")
        eligible_res = self.client.get(
            "/api/events/eligible-communities",
            HTTP_AUTHORIZATION=f"Bearer {bare_token}",
        )
        self.assertEqual(eligible_res.status_code, 200, eligible_res.content)
        eligible_slugs = {c["slug"] for c in eligible_res.json()}
        active_slugs = set(
            Community.objects.filter(is_active=True).values_list("slug", flat=True)
        )
        self.assertEqual(eligible_slugs, active_slugs)
        self.assertEqual(
            eligible_res.headers.get("Cache-Control"),
            "private, no-store",
        )

        now = timezone.now()
        draft_res = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Bare Super Draft",
                    "community_id": str(self.commerce.id),
                    "start_at": (now + timedelta(days=3)).isoformat(),
                    "end_at": (now + timedelta(days=3, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {bare_token}",
        )
        self.assertEqual(draft_res.status_code, 201, draft_res.content)

        # Student matched by department FK (3NF: department_name column removed)
        cs_dept = Community.objects.get(slug="computer-science")
        stu_name_only = Profile.objects.create_user(
            email="cs.student@example.com",
            password="StrongPassword123!",
            full_name="CS Student",
            base_role=BaseRole.STUDENT,
            department=cs_dept,
        )
        stu_token = self._login(stu_name_only.email)
        stu_eligible = self.client.get(
            "/api/events/eligible-communities",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(stu_eligible.status_code, 200)
        self.assertEqual([c["id"] for c in stu_eligible.json()], [str(cs_dept.id)])

        # Can create draft for own dept, cannot move it to Commerce, cannot approve
        cs_draft = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "CS Dept Student Draft",
                    "community_id": str(cs_dept.id),
                    "start_at": (now + timedelta(days=4)).isoformat(),
                    "end_at": (now + timedelta(days=4, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(cs_draft.status_code, 201, cs_draft.content)
        ev_id = cs_draft.json()["id"]

        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"community_id": str(self.commerce.id)}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "approve"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )
        submit_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "submit"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(submit_res.status_code, 200)
        self.assertEqual(submit_res.json()["status"], "pending_approval")

    def test_list_endpoints_avoid_n_plus_one_queries(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        # Create 5 ticket tiers and registrations across them on event_bca
        tiers = [
            EventTicket.objects.create(
                event=self.event_bca,
                name=f"Tier {i}",
                price=0,
                capacity=10,
                is_paid=False,
            )
            for i in range(5)
        ]
        for idx, tier in enumerate(tiers):
            Registration.objects.create(
                event=self.event_bca,
                ticket=tier,
                student=self.student_a,
                qr_token=f"EV-N1-{idx:06d}",
                status=RegistrationStatus.ATTENDED if idx < 2 else RegistrationStatus.REGISTERED,
            )

        with CaptureQueriesContext(connection) as tickets_ctx:
            tickets_res = self.client.get(f"/api/events/{self.event_bca.id}/tickets")
        self.assertEqual(tickets_res.status_code, 200)
        self.assertEqual(len(tickets_res.json()), 5)
        self.assertTrue(all(t["registered_count"] == 1 for t in tickets_res.json()))
        self.assertLessEqual(len(tickets_ctx), 4, f"Too many queries for tickets list: {len(tickets_ctx)}")

        stu_token = self._login("student.a@example.com")
        with CaptureQueriesContext(connection) as regs_ctx:
            regs_res = self.client.get(
                "/api/registrations/me",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            )
        self.assertEqual(regs_res.status_code, 200)
        self.assertEqual(len(regs_res.json()), 5)
        self.assertEqual(regs_res.headers.get("Cache-Control"), "private, no-store")
        self.assertLessEqual(len(regs_ctx), 4, f"Too many queries for /registrations/me: {len(regs_ctx)}")

        with CaptureQueriesContext(connection) as certs_ctx:
            certs_res = self.client.get(
                "/api/certificates/me",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            )
        self.assertEqual(certs_res.status_code, 200)
        self.assertEqual(len(certs_res.json()), 2)
        self.assertEqual(certs_res.headers.get("Cache-Control"), "private, no-store")
        self.assertLessEqual(len(certs_ctx), 4, f"Too many queries for /certificates/me: {len(certs_ctx)}")

        teacher_token = self._login("teacher@example.com")
        with CaptureQueriesContext(connection) as roster_ctx:
            roster_res = self.client.get(
                f"/api/events/{self.event_bca.id}/attendance/roster",
                HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
            )
        self.assertEqual(roster_res.status_code, 200)
        roster_data = roster_res.json()
        self.assertEqual(roster_data["total_confirmed"], 5)
        self.assertEqual(roster_data["attended_count"], 2)
        self.assertEqual(roster_data["pending_scan_count"], 3)
        self.assertEqual(len(roster_data["entries"]), 5)
        self.assertLessEqual(len(roster_ctx), 10, f"Too many queries for attendance roster: {len(roster_ctx)}")

    def test_community_patch_route_and_kind_transitions(self):
        admin_token = self._login("admin@example.com")

        # Assign a coordinator to a club and verify GET + PATCH share /{slug_or_id} (no 405)
        handover = self.client.post(
            f"/api/communities/{self.mulearn.id}/leadership",
            data=json.dumps({"coordinator_email": self.teacher.email, "lead_emails": []}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(handover.status_code, 200, handover.content)
        self.assertTrue(
            UserRole.objects.filter(
                user=self.teacher,
                role__slug="community_coordinator",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.mulearn.id,
            ).exists()
        )

        get_res = self.client.get(f"/api/communities/{self.mulearn.id}")
        self.assertEqual(get_res.status_code, 200, get_res.content)

        # Club -> department succeeds and syncs coordinator role to hod
        to_dept = self.client.patch(
            f"/api/communities/{self.mulearn.id}",
            data=json.dumps({"kind": "department", "name": self.mulearn.name, "slug": self.mulearn.slug}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(to_dept.status_code, 200, to_dept.content)
        self.assertEqual(to_dept.json()["kind"], "department")
        self.assertFalse(
            UserRole.objects.filter(
                user=self.teacher,
                role__slug="community_coordinator",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.mulearn.id,
            ).exists()
        )
        self.assertTrue(
            UserRole.objects.filter(
                user=self.teacher,
                role__slug="hod",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.mulearn.id,
            ).exists()
        )

        # Department -> club blocked (400) when members are assigned
        blocked = self.client.patch(
            f"/api/communities/{self.bca.id}",
            data=json.dumps({"kind": "club"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(blocked.status_code, 400, blocked.content)
        self.assertIn("members are assigned", blocked.json()["detail"].lower())

        # Department -> club succeeds (200) when no members are assigned
        back_to_club = self.client.patch(
            f"/api/communities/{self.mulearn.id}",
            data=json.dumps({"kind": "club"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(back_to_club.status_code, 200, back_to_club.content)
        self.assertEqual(back_to_club.json()["kind"], "club")

        # Duplicate name/slug returns 409, invalid slug returns 400 (never 500)
        dup_name = self.client.patch(
            f"/api/communities/{self.mulearn.id}",
            data=json.dumps({"name": self.bca.name}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(dup_name.status_code, 409, dup_name.content)

        bad_slug = self.client.patch(
            f"/api/communities/{self.mulearn.id}",
            data=json.dumps({"slug": "!!!"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(bad_slug.status_code, 400, bad_slug.content)

    def test_multiple_events_in_same_community_and_global_custom_role_eligibility(self):
        now = timezone.now()
        admin_token = self._login("admin@example.com")
        stu_token = self._login("student.a@example.com")

        # Student already has events in BCA; creating 2+ events keeps BCA eligible
        for idx in range(2):
            res = self.client.post(
                "/api/events/",
                data=json.dumps(
                    {
                        "title": f"BCA Student Event {idx + 1}",
                        "community_id": str(self.bca.id),
                        "start_at": (now + timedelta(days=5 + idx)).isoformat(),
                        "end_at": (now + timedelta(days=5 + idx, hours=2)).isoformat(),
                        "publish": False,
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            )
            self.assertEqual(res.status_code, 201, res.content)
            elig = self.client.get(
                "/api/events/eligible-communities",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            )
            self.assertEqual(elig.status_code, 200)
            self.assertIn(str(self.bca.id), [c["id"] for c in elig.json()])

        # Admin can create multiple events in the same community and still sees all active communities
        for idx in range(2):
            res = self.client.post(
                "/api/events/",
                data=json.dumps(
                    {
                        "title": f"Admin MuLearn Event {idx + 1}",
                        "community_id": str(self.mulearn.id),
                        "start_at": (now + timedelta(days=8 + idx)).isoformat(),
                        "end_at": (now + timedelta(days=8 + idx, hours=2)).isoformat(),
                        "publish": False,
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {admin_token}",
            )
            self.assertEqual(res.status_code, 201, res.content)

        # Global custom role granting communities.manage or event.create_community sees all active communities
        custom_role = Role.objects.create(
            name="Campus Coordinator",
            slug="campus-coordinator",
            rank=60,
            is_custom=True,
        )
        custom_role.set_permissions({"event.create_community": True})
        custom_user = Profile.objects.create_user(
            email="campus.coord@example.com",
            password="StrongPassword123!",
            full_name="Campus Coord",
            base_role=BaseRole.STUDENT,
            department=None,
        )
        UserRole.objects.create(
            user=custom_user,
            role=custom_role,
            scope_type=ScopeType.GLOBAL,
            scope_community_id=None,
        )
        custom_token = self._login("campus.coord@example.com")
        custom_elig = self.client.get(
            "/api/events/eligible-communities",
            HTTP_AUTHORIZATION=f"Bearer {custom_token}",
        )
        self.assertEqual(custom_elig.status_code, 200, custom_elig.content)
        active_ids = set(
            str(cid) for cid in Community.objects.filter(is_active=True).values_list("id", flat=True)
        )
        self.assertEqual({c["id"] for c in custom_elig.json()}, active_ids)

        custom_ev = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Campus Wide Custom Role Draft",
                    "community_id": str(self.commerce.id),
                    "start_at": (now + timedelta(days=12)).isoformat(),
                    "end_at": (now + timedelta(days=12, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {custom_token}",
        )
        self.assertEqual(custom_ev.status_code, 201, custom_ev.content)

    def test_pending_approvals_queue_rbac_and_scoping(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        now = timezone.now()

        # Bare superuser (no UserRole rows, base_role=student)
        bare_super = Profile.objects.create(
            email="bare.super.approver@example.com",
            full_name="Bare Super Approver",
            base_role=BaseRole.STUDENT,
            is_staff=True,
            is_superuser=True,
        )
        bare_super.set_password("StrongPassword123!")
        bare_super.save()

        # Principal by base_role
        principal_base = Profile.objects.create_user(
            email="principal.base@example.com",
            password="StrongPassword123!",
            full_name="Principal Base",
            base_role=BaseRole.PRINCIPAL,
        )

        # Principal via global UserRole only (base_role=student)
        principal_role_user = Profile.objects.create_user(
            email="principal.role@example.com",
            password="StrongPassword123!",
            full_name="Principal Role User",
            base_role=BaseRole.STUDENT,
        )
        UserRole.objects.create(
            user=principal_role_user,
            role=Role.objects.get(slug="principal"),
            scope_type=ScopeType.GLOBAL,
        )

        # Department-matched HOD (base_role=hod, department=commerce, no UserRole row)
        hod_commerce = Profile.objects.create_user(
            email="hod.commerce@example.com",
            password="StrongPassword123!",
            full_name="Commerce HOD",
            base_role=BaseRole.HOD,
            department=self.commerce,
        )

        # Club coordinator for MuLearn
        mulearn_coord = Profile.objects.create_user(
            email="mulearn.coord@example.com",
            password="StrongPassword123!",
            full_name="MuLearn Coordinator",
            base_role=BaseRole.TEACHER,
        )
        self.mulearn.coordinator = mulearn_coord
        self.mulearn.save(update_fields=["coordinator", "updated_at"])
        UserRole.objects.get_or_create(
            user=self.student_b,
            role=Role.objects.get(slug="community_lead"),
            scope_type=ScopeType.COMMUNITY,
            scope_community=self.mulearn,
        )

        # Designated teacher approver on a single event only
        designated_teacher = Profile.objects.create_user(
            email="designated.teacher@example.com",
            password="StrongPassword123!",
            full_name="Designated Approver",
            base_role=BaseRole.TEACHER,
        )

        # Pending events across BCA, Commerce, and MuLearn
        pending_bca = Event.objects.create(
            slug="pending-bca-symposium",
            title="Pending BCA Symposium",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=3),
            community=self.bca,
            status=EventStatus.PENDING_APPROVAL,
            created_by=self.student_a,
        )
        pending_commerce = Event.objects.create(
            slug="pending-commerce-conclave",
            title="Pending Commerce Conclave",
            start_at=now + timedelta(days=4),
            end_at=now + timedelta(days=4, hours=3),
            community=self.commerce,
            status=EventStatus.PENDING_APPROVAL,
            created_by=self.student_a,
            approver=designated_teacher,
        )
        pending_mulearn = Event.objects.create(
            slug="pending-mulearn-hack",
            title="Pending MuLearn Hack",
            start_at=now + timedelta(days=5),
            end_at=now + timedelta(days=5, hours=3),
            community=self.mulearn,
            status=EventStatus.PENDING_APPROVAL,
            created_by=self.student_b,
        )
        expected_all = {str(pending_bca.id), str(pending_commerce.id), str(pending_mulearn.id)}

        # Make hod.bca an editor collaborator on Commerce pending event (must NOT grant approval)
        EventCollaborator.objects.create(
            event=pending_commerce,
            email=self.hod_bca.email,
            user=self.hod_bca,
            event_role=CollaboratorRole.EDITOR,
            added_by=self.admin,
        )

        admin_token = self._login("admin@example.com")
        bare_super_token = self._login(bare_super.email)
        principal_base_token = self._login(principal_base.email)
        principal_role_token = self._login(principal_role_user.email)
        hod_bca_token = self._login(self.hod_bca.email)
        hod_commerce_token = self._login(hod_commerce.email)
        mulearn_coord_token = self._login(mulearn_coord.email)
        designated_token = self._login(designated_teacher.email)
        regular_teacher_token = self._login(self.teacher.email)
        student_a_token = self._login(self.student_a.email)
        student_b_token = self._login(self.student_b.email)

        # 1. Super Admin, bare superuser, Principal (base_role & global UserRole) see all pending events
        for tok in (admin_token, bare_super_token, principal_base_token, principal_role_token):
            queue_res = self.client.get(
                "/api/events/managed?status=pending_approval&approvable_only=true",
                HTTP_AUTHORIZATION=f"Bearer {tok}",
            )
            self.assertEqual(queue_res.status_code, 200, queue_res.content)
            self.assertEqual(queue_res.headers.get("Cache-Control"), "private, no-store")
            items = queue_res.json()
            self.assertEqual({e["id"] for e in items}, expected_all)
            self.assertTrue(all(e["can_approve"] is True for e in items))

            all_managed = self.client.get(
                "/api/events/managed",
                HTTP_AUTHORIZATION=f"Bearer {tok}",
            ).json()
            pending_in_all = {e["id"]: e["can_approve"] for e in all_managed if e["status"] == "pending_approval"}
            self.assertEqual(set(pending_in_all.keys()), expected_all)
            self.assertTrue(all(pending_in_all.values()))

        # 2. Query count check on approvable_only queue (avoids N+1)
        with CaptureQueriesContext(connection) as queue_ctx:
            self.client.get(
                "/api/events/managed?status=pending_approval&approvable_only=true",
                HTTP_AUTHORIZATION=f"Bearer {hod_bca_token}",
            )
        self.assertLessEqual(
            len(queue_ctx),
            8,
            f"Too many queries for pending approvals queue: {len(queue_ctx)}",
        )

        # 3. Scoped HOD (BCA via UserRole) sees only BCA in approvable_only; Commerce has can_approve=False
        hod_bca_queue = self.client.get(
            "/api/events/managed?status=pending_approval&approvable_only=true",
            HTTP_AUTHORIZATION=f"Bearer {hod_bca_token}",
        ).json()
        self.assertEqual([e["id"] for e in hod_bca_queue], [str(pending_bca.id)])
        self.assertTrue(hod_bca_queue[0]["can_approve"])
        self.assertEqual(
            hod_bca_queue[0]["created_by"],
            {
                "id": str(self.student_a.id),
                "full_name": self.student_a.full_name,
                "email": self.student_a.email,
                "role": self.student_a.base_role,
            },
        )
        hod_bca_detail = self.client.get(
            f"/api/events/by-slug/{pending_bca.slug}",
            HTTP_AUTHORIZATION=f"Bearer {hod_bca_token}",
        )
        self.assertEqual(hod_bca_detail.status_code, 200)
        self.assertEqual(
            hod_bca_detail.json()["created_by"],
            {
                "id": str(self.student_a.id),
                "full_name": self.student_a.full_name,
                "email": self.student_a.email,
                "role": self.student_a.base_role,
            },
        )

        hod_bca_managed = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {hod_bca_token}",
        ).json()
        by_id = {e["id"]: e for e in hod_bca_managed}
        self.assertTrue(by_id[str(pending_bca.id)]["can_approve"])
        self.assertIn(str(pending_commerce.id), by_id)
        self.assertFalse(by_id[str(pending_commerce.id)]["can_approve"])
        self.assertNotIn(str(pending_mulearn.id), by_id)

        # 4. Department-matched HOD (Commerce, base_role=hod, no UserRole) sees only Commerce; 403 on BCA
        hod_comm_queue = self.client.get(
            "/api/events/managed?status=pending_approval&approvable_only=true",
            HTTP_AUTHORIZATION=f"Bearer {hod_commerce_token}",
        ).json()
        self.assertEqual([e["id"] for e in hod_comm_queue], [str(pending_commerce.id)])
        self.assertEqual(
            self.client.post(
                f"/api/events/{pending_bca.id}/status",
                data=json.dumps({"action": "approve"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_commerce_token}",
            ).status_code,
            403,
        )

        # 5. Club coordinator sees only MuLearn pending event
        mu_queue = self.client.get(
            "/api/events/managed?status=pending_approval&approvable_only=true",
            HTTP_AUTHORIZATION=f"Bearer {mulearn_coord_token}",
        ).json()
        self.assertEqual([e["id"] for e in mu_queue], [str(pending_mulearn.id)])

        # 6. Designated teacher approver sees only Commerce pending event
        desig_queue = self.client.get(
            "/api/events/managed?status=pending_approval&approvable_only=true",
            HTTP_AUTHORIZATION=f"Bearer {designated_token}",
        ).json()
        self.assertEqual([e["id"] for e in desig_queue], [str(pending_commerce.id)])

        # 7. Regular teacher, student creator, and club lead receive empty queue & can_approve=False
        for tok in (regular_teacher_token, student_a_token, student_b_token):
            empty_q = self.client.get(
                "/api/events/managed?status=pending_approval&approvable_only=true",
                HTTP_AUTHORIZATION=f"Bearer {tok}",
            ).json()
            self.assertEqual(empty_q, [])
            managed_items = self.client.get(
                "/api/events/managed",
                HTTP_AUTHORIZATION=f"Bearer {tok}",
            ).json()
            self.assertTrue(all(e["can_approve"] is False for e in managed_items))
            self.assertEqual(
                self.client.post(
                    f"/api/events/{pending_bca.id}/status",
                    data=json.dumps({"action": "approve"}),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )

        # 8. Principal via global UserRole can approve BCA; MuLearn coordinator can reject MuLearn
        approve_res = self.client.post(
            f"/api/events/{pending_bca.id}/status",
            data=json.dumps({"action": "approve"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {principal_role_token}",
        )
        self.assertEqual(approve_res.status_code, 200, approve_res.content)
        self.assertEqual(approve_res.json()["status"], "published")

        # Public endpoints must not leak creator email/summary object
        public_list = self.client.get("/api/events/").json()
        public_bca = next(e for e in public_list if e["id"] == str(pending_bca.id))
        self.assertIsNone(public_bca["created_by"])
        public_detail = self.client.get(f"/api/events/by-slug/{pending_bca.slug}")
        self.assertEqual(public_detail.status_code, 200)
        self.assertIsNone(public_detail.json()["created_by"])

        reject_res = self.client.post(
            f"/api/events/{pending_mulearn.id}/status",
            data=json.dumps({"action": "reject", "approval_notes": "Needs revised schedule"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {mulearn_coord_token}",
        )
        self.assertEqual(reject_res.status_code, 200, reject_res.content)
        self.assertEqual(reject_res.json()["status"], "rejected")

        # Remaining pending queue for Super Admin contains only Commerce
        after_q = self.client.get(
            "/api/events/managed?status=pending_approval&approvable_only=true",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        ).json()
        self.assertEqual([e["id"] for e in after_q], [str(pending_commerce.id)])

        # Public catalog never exposes can_approve=True
        public_items = self.client.get("/api/events/").json()
        self.assertTrue(len(public_items) >= 1)
        self.assertTrue(all(e["can_approve"] is False for e in public_items))

        # Pending approvals expose submitted_at / updated_at / created_at
        self.assertIsNotNone(hod_bca_queue[0]["submitted_at"])
        self.assertIsNotNone(hod_bca_queue[0]["updated_at"])
        self.assertIsNotNone(hod_bca_queue[0]["created_at"])
        self.assertEqual(hod_bca_queue[0]["submitted_at"], hod_bca_queue[0]["updated_at"])
        self.assertIsNotNone(hod_bca_detail.json()["submitted_at"])

        # Draft event has submitted_at=None until submitted for approval
        draft_ev = Event.objects.create(
            slug="draft-ts-check-event",
            title="Draft Timestamp Check Event",
            start_at=now + timedelta(days=7),
            end_at=now + timedelta(days=7, hours=2),
            community=self.bca,
            status=EventStatus.DRAFT,
            created_by=self.student_a,
        )
        draft_managed = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {student_a_token}",
        ).json()
        draft_item = next(e for e in draft_managed if e["id"] == str(draft_ev.id))
        self.assertIsNone(draft_item["submitted_at"])
        self.assertIsNotNone(draft_item["created_at"])
        self.assertIsNotNone(draft_item["updated_at"])

        submit_res = self.client.post(
            f"/api/events/{draft_ev.id}/status",
            data=json.dumps({"action": "submit"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {student_a_token}",
        )
        self.assertEqual(submit_res.status_code, 200, submit_res.content)
        self.assertIsNotNone(submit_res.json()["submitted_at"])

        submitted_managed = self.client.get(
            "/api/events/managed?status=pending_approval&approvable_only=true",
            HTTP_AUTHORIZATION=f"Bearer {hod_bca_token}",
        ).json()
        submitted_item = next(e for e in submitted_managed if e["id"] == str(draft_ev.id))
        self.assertIsNotNone(submitted_item["submitted_at"])
        self.assertEqual(submitted_item["submitted_at"], submitted_item["updated_at"])

    def test_manual_walkin_guest_lookup_and_linking(self):
        teacher_token = self._login("teacher@example.com")
        hod_bca_token = self._login("hod.bca@example.com")
        stu_token = self._login("student.a@example.com")

        # 1. Unauthenticated requests return 401
        self.assertEqual(
            self.client.get(
                f"/api/events/{self.event_bca.id}/guests/lookup?email=student.a@example.com"
            ).status_code,
            401,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{self.event_bca.id}/registrations/manual",
                data=json.dumps({"email": "walkin@example.com", "full_name": "Walk In"}),
                content_type="application/json",
            ).status_code,
            401,
        )

        # 2. Regular student and organizer of a different event get 403 (no data leak)
        for tok, ev_id in (
            (stu_token, self.event_bca.id),
            (hod_bca_token, self.event_commerce.id),
        ):
            self.assertEqual(
                self.client.get(
                    f"/api/events/{ev_id}/guests/lookup?email=student.a@example.com",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.post(
                    f"/api/events/{ev_id}/registrations/manual",
                    data=json.dumps({"email": "student.a@example.com"}),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )

        # 3. Authorized manager case-insensitive lookup finds existing account with no-store
        found_res = self.client.get(
            f"/api/events/{self.event_bca.id}/guests/lookup?email=STUDENT.A@EXAMPLE.COM",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(found_res.status_code, 200, found_res.content)
        self.assertEqual(found_res.headers.get("Cache-Control"), "private, no-store")
        found_data = found_res.json()
        self.assertTrue(found_data["found"])
        self.assertFalse(found_data["already_registered"])
        self.assertEqual(found_data["email"], self.student_a.email)
        self.assertEqual(found_data["full_name"], self.student_a.full_name)
        self.assertEqual(found_data["phone"], self.student_a.phone)
        self.assertEqual(found_data["department_name"], "BCA")
        self.assertEqual(found_data["program_level"], "UG")
        self.assertEqual(found_data["year_of_study"], 3)

        # Unknown email returns found=False
        missing_res = self.client.get(
            f"/api/events/{self.event_bca.id}/guests/lookup?email=nobody@example.com",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(missing_res.status_code, 200)
        self.assertFalse(missing_res.json()["found"])

        # 4. Manual add links existing account server-side without modifying profile
        add_existing = self.client.post(
            f"/api/events/{self.event_bca.id}/registrations/manual",
            data=json.dumps({"email": "STUDENT.A@EXAMPLE.COM", "status": "registered"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(add_existing.status_code, 201, add_existing.content)
        self.assertEqual(add_existing.headers.get("Cache-Control"), "private, no-store")
        reg_existing = add_existing.json()
        self.assertEqual(reg_existing["student_id"], str(self.student_a.id))
        self.assertEqual(reg_existing["student_name"], self.student_a.full_name)
        self.assertEqual(reg_existing["status"], "registered")
        self.assertTrue(bool(reg_existing["qr_token"]))

        # Subsequent lookup flags already_registered=True and duplicate POST returns 409
        after_lookup = self.client.get(
            f"/api/events/{self.event_bca.id}/guests/lookup?email=student.a@example.com",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        ).json()
        self.assertTrue(after_lookup["already_registered"])
        dup_add = self.client.post(
            f"/api/events/{self.event_bca.id}/registrations/manual",
            data=json.dumps({"email": "student.a@example.com", "status": "registered"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(dup_add.status_code, 409)

        # 5. New walk-in email requires full_name; valid payload creates unusable-password profile
        bad_walkin = self.client.post(
            f"/api/events/{self.event_bca.id}/registrations/manual",
            data=json.dumps({"email": "walkin.guest@example.com", "status": "attended"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(bad_walkin.status_code, 400)

        ok_walkin = self.client.post(
            f"/api/events/{self.event_bca.id}/registrations/manual",
            data=json.dumps(
                {
                    "email": "walkin.guest@example.com",
                    "full_name": "Walk In Guest",
                    "phone": "+91 98000 11111",
                    "department": "BCA",
                    "program_level": "UG",
                    "year_of_study": 2,
                    "status": "attended",
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {teacher_token}",
        )
        self.assertEqual(ok_walkin.status_code, 201, ok_walkin.content)
        walkin_data = ok_walkin.json()
        self.assertEqual(walkin_data["status"], "attended")
        self.assertIsNotNone(walkin_data["morning_scanned_at"])
        self.assertEqual(walkin_data["student_department_name"], "BCA")
        walkin_user = Profile.objects.get(email="walkin.guest@example.com")
        self.assertFalse(walkin_user.has_usable_password())
        self.assertEqual(walkin_user.base_role, BaseRole.STUDENT)

    def test_db_level_case_insensitive_email_uniqueness_and_signup_409(self):
        # DB-level functional unique constraint blocks mixed-case duplicates even when bypassing save()
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                Profile.objects.bulk_create(
                    [
                        Profile(
                            email="STUDENT.A@EXAMPLE.COM",
                            full_name="Duplicate Mixed Case",
                            base_role=BaseRole.STUDENT,
                        )
                    ]
                )

        # Provisioning normalizes email and returns clean 409 on case-variant duplicate
        admin_token = self._login("admin@example.com")
        dup_signup = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "full_name": "Duplicate Signup",
                    "email": "  Student.A@Example.com ",
                    "phone": "+919847000099",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 1,
                    "roll_number": "WMO26BCA999",
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(dup_signup.status_code, 409, dup_signup.content)
        self.assertIn("already exists", dup_signup.json()["detail"].lower())

    def test_event_view_manage_read_only_role(self):
        # 1. Permission key is exposed to role management checklist
        admin_token = self._login("admin@example.com")
        perms_res = self.client.get(
            "/api/roles/permissions",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(perms_res.status_code, 200, perms_res.content)
        self.assertIn("event.view_manage", perms_res.json())

        # Create a custom role with ONLY event.view_manage
        auditor_role = Role.objects.create(
            name="Faculty Auditor",
            slug="faculty_auditor",
            rank=15,
            is_custom=True,
        )
        auditor_role.set_permissions({"event.view_manage": True})
        auditor = Profile.objects.create_user(
            email="auditor@example.com",
            password="StrongPassword123!",
            full_name="Faculty Auditor",
            base_role=BaseRole.STUDENT,
            department=None,
        )
        UserRole.objects.create(
            user=auditor,
            role=auditor_role,
            scope_type=ScopeType.GLOBAL,
            scope_community_id=None,
        )
        auditor_token = self._login("auditor@example.com")
        auth_hdr = {"HTTP_AUTHORIZATION": f"Bearer {auditor_token}"}

        # /auth/me surfaces event.view_manage
        me_res = self.client.get("/api/auth/me", **auth_hdr)
        self.assertEqual(me_res.status_code, 200)
        self.assertIn("event.view_manage", me_res.json()["permissions"])

        # Prepare a draft event in Commerce & a registration on event_bca
        now = timezone.now()
        draft_ev = Event.objects.create(
            slug="commerce-draft-audit",
            title="Commerce Draft For Audit",
            community=self.commerce,
            start_at=now + timedelta(days=5),
            end_at=now + timedelta(days=5, hours=2),
            status=EventStatus.DRAFT,
            created_by=self.teacher,
        )
        reg = Registration.objects.create(
            event=self.event_bca,
            student=self.student_a,
            status=RegistrationStatus.REGISTERED,
            qr_token="EV-AUDIT-1234",
        )

        # 2. All READ endpoints return 200 for global event.view_manage
        managed_res = self.client.get("/api/events/managed", **auth_hdr)
        self.assertEqual(managed_res.status_code, 200, managed_res.content)
        managed_ids = {item["id"] for item in managed_res.json()}
        self.assertIn(str(self.event_bca.id), managed_ids)
        self.assertIn(str(draft_ev.id), managed_ids)
        self.assertTrue(all(item["can_approve"] is False for item in managed_res.json()))

        # Must NOT appear in approvable_only queue
        approvable_res = self.client.get("/api/events/managed?approvable_only=true", **auth_hdr)
        self.assertEqual(approvable_res.status_code, 200)
        self.assertEqual(approvable_res.json(), [])

        # Draft & published event detail show can_view_manage=True and all write flags False
        for target_ev in (draft_ev, self.event_bca):
            det_res = self.client.get(f"/api/events/by-slug/{target_ev.slug}", **auth_hdr)
            self.assertEqual(det_res.status_code, 200, det_res.content)
            det = det_res.json()
            self.assertTrue(det["can_view_manage"])
            for flag in (
                "can_edit",
                "can_delete",
                "can_approve",
                "can_manage_collaborators",
                "can_customize_templates",
                "can_scan",
                "can_verify",
                "can_manage_certificates",
                "can_generate_od",
                "can_create_report",
            ):
                self.assertFalse(det[flag], f"Expected {flag}=False for read-only role")

        read_urls = [
            f"/api/events/{self.event_bca.id}/collaborators",
            f"/api/events/{self.event_bca.id}/participants",
            f"/api/events/{self.event_bca.id}/tickets?include_inactive=true",
            f"/api/events/{self.event_bca.id}/upi-accounts",
            f"/api/events/{self.event_bca.id}/verification-queue",
            f"/api/events/{self.event_bca.id}/templates",
            f"/api/events/{self.event_bca.id}/attendance/roster",
            f"/api/events/{self.event_bca.id}/certificates/status",
            f"/api/events/{self.event_bca.id}/od-letters/preview",
            f"/api/events/{self.event_bca.id}/report",
        ]
        for url in read_urls:
            res = self.client.get(url, **auth_hdr)
            self.assertEqual(res.status_code, 200, f"GET {url} failed: {res.status_code} {res.content}")

        # 3. All MUTATING endpoints (and PDF exports/lookups) return 403
        mutations = [
            ("PATCH", f"/api/events/{self.event_bca.id}", {"title": "Hacked Title"}),
            ("POST", f"/api/events/{draft_ev.id}/status", {"action": "approve"}),
            ("POST", f"/api/events/{draft_ev.id}/status", {"action": "publish"}),
            ("DELETE", f"/api/events/{self.event_bca.id}", None),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/collaborators",
                {"email": "student.b@example.com", "event_role": "editor"},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/tickets",
                {"name": "Hack Tier", "price": 100, "team_size": 1},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/upi-accounts",
                {"label": "Hack UPI", "upi_id": "hack@okaxis", "daily_limit": 10},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/registrations/manual",
                {"email": "walkin@example.com", "full_name": "Walkin Test", "status": "registered"},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/registrations/{reg.id}/review",
                {"action": "verify_payment"},
            ),
            (
                "PATCH",
                f"/api/events/{self.event_bca.id}/templates",
                {"ticket_config_json": {"preset": "minimal", "width": 640, "height": 360, "fields": []}},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/templates/preview",
                {"kind": "ticket", "send_test_email": True},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/attendance/scan",
                {"qr_token": "EV-AUDIT-1234", "source": "manual"},
            ),
            (
                "POST",
                f"/api/events/{self.event_bca.id}/certificates/send-batch",
                {"batch_size": 10},
            ),
            ("GET", f"/api/events/{self.event_bca.id}/od-letters/pdf", None),
            (
                "PUT",
                f"/api/events/{self.event_bca.id}/report",
                {"answers_json": {"summary": "blocked"}, "photo_urls": []},
            ),
            ("GET", f"/api/events/{self.event_bca.id}/report/pdf", None),
            ("GET", f"/api/events/{self.event_bca.id}/guests/lookup?email=student.a@example.com", None),
        ]
        for method, url, body in mutations:
            kwargs = dict(auth_hdr)
            if body is not None:
                kwargs["data"] = json.dumps(body)
                kwargs["content_type"] = "application/json"
            res = getattr(self.client, method.lower())(url, **kwargs)
            self.assertEqual(res.status_code, 403, f"{method} {url} returned {res.status_code}: {res.content}")

        # 4. Community-scoped event.view_manage grants read strictly within that community
        scoped_user = Profile.objects.create_user(
            email="scoped.auditor@example.com",
            password="StrongPassword123!",
            full_name="Scoped Auditor",
            base_role=BaseRole.STUDENT,
            department=None,
        )
        UserRole.objects.create(
            user=scoped_user,
            role=auditor_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.commerce.id,
        )
        scoped_token = self._login("scoped.auditor@example.com")
        scoped_hdr = {"HTTP_AUTHORIZATION": f"Bearer {scoped_token}"}

        s_managed = self.client.get("/api/events/managed", **scoped_hdr)
        self.assertEqual(s_managed.status_code, 200)
        s_ids = {item["id"] for item in s_managed.json()}
        self.assertIn(str(draft_ev.id), s_ids)
        self.assertNotIn(str(self.event_bca.id), s_ids)

        self.assertEqual(
            self.client.get(f"/api/events/{draft_ev.id}/verification-queue", **scoped_hdr).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(f"/api/events/{self.event_bca.id}/verification-queue", **scoped_hdr).status_code,
            403,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{draft_ev.id}",
                data=json.dumps({"title": "Nope"}),
                content_type="application/json",
                **scoped_hdr,
            ).status_code,
            403,
        )

    def test_admin_rename_and_legacy_super_admin_compat(self):
        from config.permissions import is_admin

        admin_role = Role.objects.get(slug="admin")
        self.assertEqual(admin_role.name, "Admin")
        self.assertEqual(Role.objects.get(slug="community_lead").name, "Club Lead")

        # Legacy super_admin slug is recognized for full access
        legacy_role = Role.objects.create(
            name="Legacy Super Admin",
            slug="super_admin",
            rank=100,
            is_custom=False,
        )
        legacy_user = Profile.objects.create_user(
            email="legacy.admin@example.com",
            password="StrongPassword123!",
            full_name="Legacy Admin",
            base_role=BaseRole.STUDENT,
        )
        UserRole.objects.create(
            user=legacy_user,
            role=legacy_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.assertTrue(is_admin(legacy_user))
        self.assertTrue(has_permission(legacy_user, "communities.manage"))
        legacy_token = self._login("legacy.admin@example.com")
        self.assertEqual(
            self.client.get(
                "/api/admin/logs",
                HTTP_AUTHORIZATION=f"Bearer {legacy_token}",
            ).status_code,
            200,
        )

        # seed_builtin_roles cleanly migrates legacy super_admin assignment to admin
        seed_builtin_roles()
        self.assertFalse(Role.objects.filter(slug="super_admin").exists())
        self.assertTrue(
            UserRole.objects.filter(
                user=legacy_user,
                role__slug="admin",
                scope_type=ScopeType.GLOBAL,
            ).exists()
        )

    def test_stacked_student_and_community_lead_club_only_proposals(self):
        lead_role = Role.objects.get(slug="community_lead")
        admin_token = self._login("admin@example.com")
        stu_token = self._login("student.a@example.com")
        now = timezone.now()

        # Cannot assign community_lead globally or to a department
        global_resp = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(lead_role.id),
                    "user_email": self.student_a.email,
                    "scope_type": "global",
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(global_resp.status_code, 400)
        self.assertIn("Club Lead", global_resp.json()["detail"])

        dept_resp = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(lead_role.id),
                    "user_email": self.student_a.email,
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(dept_resp.status_code, 400)
        self.assertIn("Club Lead", dept_resp.json()["detail"])

        # Assign community_lead stacked with Student on club (mulearn)
        assign_club_lead = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(lead_role.id),
                    "user_email": self.student_a.email,
                    "scope_type": "community",
                    "scope_id": str(self.mulearn.id),
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(assign_club_lead.status_code, 201, assign_club_lead.content)

        # Eligible communities include own department (BCA) + assigned club (mulearn), NOT Commerce
        eligible_ids = {
            c["id"]
            for c in self.client.get(
                "/api/events/eligible-communities",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).json()
        }
        self.assertIn(str(self.bca.id), eligible_ids)
        self.assertIn(str(self.mulearn.id), eligible_ids)
        self.assertNotIn(str(self.commerce.id), eligible_ids)

        # Club proposal with publish=True routes to pending_approval and cannot be self-approved or edited after submission
        club_prop = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "MuLearn Stacked Lead Summit",
                    "community_id": str(self.mulearn.id),
                    "start_at": (now + timedelta(days=6)).isoformat(),
                    "end_at": (now + timedelta(days=6, hours=2)).isoformat(),
                    "publish": True,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(club_prop.status_code, 201, club_prop.content)
        ev_id = club_prop.json()["id"]
        self.assertEqual(club_prop.json()["status"], "pending_approval")
        self.assertFalse(club_prop.json()["can_approve"])
        self.assertFalse(club_prop.json()["can_edit"])
        self.assertTrue(club_prop.json()["can_view_manage"])

        # Editing or self-approving after submission returns 403
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"title": "Post-Submit Edit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "approve"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_token}",
            ).status_code,
            403,
        )

    def test_teacher_edit_scoped_to_approver_and_read_only_elsewhere(self):
        teacher_role = Role.objects.get(slug="teacher")
        bca_teacher_1 = Profile.objects.create_user(
            email="bca.t1@example.com",
            password="StrongPassword123!",
            full_name="BCA Teacher One",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        bca_teacher_2 = Profile.objects.create_user(
            email="bca.t2@example.com",
            password="StrongPassword123!",
            full_name="BCA Teacher Two",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        UserRole.objects.create(
            user=bca_teacher_1,
            role=teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )
        UserRole.objects.create(
            user=bca_teacher_2,
            role=teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )
        principal = Profile.objects.create_user(
            email="principal.edit@example.com",
            password="StrongPassword123!",
            full_name="Campus Principal",
            base_role=BaseRole.PRINCIPAL,
        )

        stu_token = self._login("student.a@example.com")
        t1_token = self._login("bca.t1@example.com")
        t2_token = self._login("bca.t2@example.com")
        hod_token = self._login("hod.bca@example.com")
        principal_token = self._login("principal.edit@example.com")

        now = timezone.now()
        prop_res = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "BCA Proposal For Teacher Approval",
                    "community_id": str(self.bca.id),
                    "start_at": (now + timedelta(days=8)).isoformat(),
                    "end_at": (now + timedelta(days=8, hours=2)).isoformat(),
                    "publish": True,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_token}",
        )
        self.assertEqual(prop_res.status_code, 201, prop_res.content)
        ev_id = prop_res.json()["id"]
        ev_slug = prop_res.json()["slug"]

        # BCA Teacher 1 approves the event -> approved_by_id is set to t1
        app_res = self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "approve", "approval_notes": "Approved by T1"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {t1_token}",
        )
        self.assertEqual(app_res.status_code, 200, app_res.content)
        self.assertEqual(app_res.json()["approved_by_id"], str(bca_teacher_1.id))
        self.assertTrue(app_res.json()["can_edit"])

        # Approving Teacher (T1) CAN edit
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "Main Lab"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t1_token}",
            ).status_code,
            200,
        )

        # Second teacher (T2) in SAME department gets read-only view_manage, 403 on edit
        t2_detail = self.client.get(
            f"/api/events/by-slug/{ev_slug}",
            HTTP_AUTHORIZATION=f"Bearer {t2_token}",
        ).json()
        self.assertTrue(t2_detail["can_view_manage"])
        self.assertFalse(t2_detail["can_edit"])
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "Blocked T2 Edit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t2_token}",
            ).status_code,
            403,
        )

        # T1 gets read-only access on Commerce event (200 on read, 403 on edit)
        self.assertEqual(
            self.client.get(
                f"/api/events/{self.event_commerce.id}/verification-queue",
                HTTP_AUTHORIZATION=f"Bearer {t1_token}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event_commerce.id}",
                data=json.dumps({"title": "Blocked Cross-Dept Edit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t1_token}",
            ).status_code,
            403,
        )

        # HOD can edit any event in own dept (BCA), not Commerce
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "HOD Updated Lab"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event_commerce.id}",
                data=json.dumps({"venue": "HOD Cross-Dept Blocked"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_token}",
            ).status_code,
            403,
        )

        # Principal can edit ANY event across the college
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event_commerce.id}",
                data=json.dumps({"venue": "Principal Updated Hall"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {principal_token}",
            ).status_code,
            200,
        )

    def test_admin_only_audit_logs_and_mutations(self):
        from core.models import AuditLog

        principal = Profile.objects.create_user(
            email="principal.audit@example.com",
            password="StrongPassword123!",
            full_name="Audit Principal",
            base_role=BaseRole.PRINCIPAL,
        )
        admin_token = self._login("admin@example.com")
        principal_token = self._login("principal.audit@example.com")
        hod_token = self._login("hod.bca@example.com")
        teacher_token = self._login("teacher@example.com")
        stu_token = self._login("student.a@example.com")

        # 1. Strictly Admin-only: 401 anon, 403 for Principal/HOD/Teacher/Student
        self.assertEqual(self.client.get("/api/admin/logs").status_code, 401)
        for tok in (principal_token, hod_token, teacher_token, stu_token):
            self.assertEqual(
                self.client.get(
                    "/api/admin/logs",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )

        # 2. Trigger mutating actions and verify AuditLog entries are written
        teacher_role = Role.objects.get(slug="teacher")
        assign = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(teacher_role.id),
                    "user_email": self.student_a.email,
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(assign.status_code, 201)
        self.client.delete(
            f"/api/roles/assignments/{assign.json()['id']}",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )

        # Event create / edit / approve / reject / delete
        now = timezone.now()
        ev = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Audit Logged Summit",
                    "community_id": str(self.bca.id),
                    "start_at": (now + timedelta(days=9)).isoformat(),
                    "end_at": (now + timedelta(days=9, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(ev.status_code, 201)
        ev_id = ev.json()["id"]
        self.client.patch(
            f"/api/events/{ev_id}",
            data=json.dumps({"venue": "Audit Auditorium"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.client.post(
            f"/api/events/{ev_id}/status",
            data=json.dumps({"action": "approve"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.client.patch(
            f"/api/events/{ev_id}/templates",
            data=json.dumps({"ticket_config_json": {"preset": "minimal", "width": 640, "height": 360, "fields": []}}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        # Community handover
        self.client.post(
            f"/api/communities/{self.mulearn.id}/leadership",
            data=json.dumps({"coordinator_email": self.teacher.email, "lead_emails": [self.student_a.email]}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        # Guest add, check-in, and remove
        add_g = self.client.post(
            f"/api/events/{ev_id}/registrations/manual",
            data=json.dumps({"email": self.student_b.email, "status": "registered"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(add_g.status_code, 201)
        reg_id = add_g.json()["id"]
        self.client.post(
            f"/api/events/{ev_id}/attendance/scan",
            data=json.dumps({"registration_id": reg_id, "source": "manual"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        del_g = self.client.delete(
            f"/api/events/{ev_id}/registrations/{reg_id}",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(del_g.status_code, 200)
        # Payment verify
        pay_reg = Registration.objects.create(
            event_id=ev_id,
            student=self.student_a,
            status=RegistrationStatus.PAYMENT_PENDING,
            utr_number="998877665544",
        )
        self.client.post(
            f"/api/events/{ev_id}/registrations/{pay_reg.id}/review",
            data=json.dumps({"action": "verify_payment"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        # Event delete
        self.client.delete(
            f"/api/events/{ev_id}",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )

        recorded_actions = set(AuditLog.objects.values_list("action", flat=True))
        for expected in (
            "role.assign",
            "role.remove",
            "event.create",
            "event.edit",
            "event.approve",
            "event.delete",
            "template.update",
            "community.handover",
            "guest.add",
            "guest.checkin",
            "guest.remove",
            "payment.verify",
        ):
            self.assertIn(expected, recorded_actions, f"Missing audit log for {expected}")


        # 3. Pagination & filtering via GET /api/admin/logs
        res_all = self.client.get(
            "/api/admin/logs?page=1&page_size=5",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(res_all.status_code, 200, res_all.content)
        self.assertEqual(res_all.headers.get("Cache-Control"), "private, no-store")
        body = res_all.json()
        self.assertEqual(len(body["items"]), 5)
        self.assertGreaterEqual(body["total"], 12)
        self.assertGreaterEqual(body["total_pages"], 3)

        filtered_action = self.client.get(
            "/api/admin/logs?action=payment.verify",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        ).json()
        self.assertTrue(len(filtered_action["items"]) >= 1)
        self.assertTrue(all(i["action"] == "payment.verify" for i in filtered_action["items"]))

        filtered_actor = self.client.get(
            f"/api/admin/logs?actor={self.admin.email}",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        ).json()
        self.assertTrue(len(filtered_actor["items"]) >= 2)
        self.assertTrue(all(i["actor_email"] == self.admin.email for i in filtered_actor["items"]))

        filtered_search = self.client.get(
            "/api/admin/logs?search=Audit%20Logged%20Summit",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        ).json()
        self.assertTrue(len(filtered_search["items"]) >= 1)

        # 4. available_actions includes all standard actions emitted across the backend
        available = set(body["available_actions"])
        for expected_action in (
            "community.delete",
            "role.update_assignment",
            "account.create",
            "account.bulk_import",
            "account.delete",
            "profile.admin_update",
            "role.create",
            "role.update",
            "role.delete",
            "event.publish",
            "event.complete",
            "event.reject",
            "event.submit",
            "guest.approve",
            "guest.reject",
            "payment.reject",
        ):
            self.assertIn(expected_action, available)

        # 5. Time-range filtering and CSV/JSON export guarded by logs.view
        old_entry = AuditLog.objects.create(
            actor=self.admin,
            action="event.edit",
            target_type="event",
            target_id="old-1",
            target_label="Very Old Audit Event",
            metadata={"old": True},
        )
        mid_entry = AuditLog.objects.create(
            actor=self.admin,
            action="event.edit",
            target_type="event",
            target_id="mid-1",
            target_label="Five Day Audit Event",
            metadata={"mid": True},
        )
        AuditLog.objects.filter(pk=old_entry.pk).update(created_at=now - timedelta(days=45))
        AuditLog.objects.filter(pk=mid_entry.pk).update(created_at=now - timedelta(days=5))

        res_24h = self.client.get(
            "/api/admin/logs?time_range=24h&page_size=100",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        ).json()
        labels_24h = {i["target_label"] for i in res_24h["items"]}
        self.assertNotIn("Five Day Audit Event", labels_24h)
        self.assertNotIn("Very Old Audit Event", labels_24h)

        res_10d = self.client.get(
            "/api/admin/logs?time_range=10d&page_size=100",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        ).json()
        labels_10d = {i["target_label"] for i in res_10d["items"]}
        self.assertIn("Five Day Audit Event", labels_10d)
        self.assertNotIn("Very Old Audit Event", labels_10d)

        res_bad_range = self.client.get(
            "/api/admin/logs?time_range=invalid",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(res_bad_range.status_code, 400)

        # Export permissions: 401 anon, 403 for non-Admin without logs.view
        self.assertEqual(self.client.get("/api/admin/logs/export").status_code, 401)
        for tok in (principal_token, hod_token, teacher_token, stu_token):
            self.assertEqual(
                self.client.get(
                    "/api/admin/logs/export?format=csv&time_range=10d",
                    HTTP_AUTHORIZATION=f"Bearer {tok}",
                ).status_code,
                403,
            )

        # CSV export filtered by time_range and action
        csv_exp = self.client.get(
            "/api/admin/logs/export?format=csv&time_range=10d&action=event.edit",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(csv_exp.status_code, 200)
        self.assertEqual(csv_exp.headers.get("Cache-Control"), "private, no-store")
        self.assertIn("text/csv", csv_exp.headers.get("Content-Type", ""))
        self.assertIn("attachment;", csv_exp.headers.get("Content-Disposition", ""))
        csv_text = b"".join(csv_exp.streaming_content).decode("utf-8")
        self.assertIn("Five Day Audit Event", csv_text)
        self.assertNotIn("Very Old Audit Event", csv_text)

        # JSON export filtered by time_range=24h
        json_exp = self.client.get(
            "/api/admin/logs/export?format=json&time_range=24h&action=event.edit",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(json_exp.status_code, 200)
        self.assertEqual(json_exp.headers.get("Cache-Control"), "private, no-store")
        self.assertIn("application/json", json_exp.headers.get("Content-Type", ""))
        exp_payload = json.loads(json_exp.content.decode("utf-8"))
        self.assertEqual(exp_payload["time_range"], "24h")
        exp_labels = {i["target_label"] for i in exp_payload["items"]}
        self.assertNotIn("Five Day Audit Event", exp_labels)
        self.assertNotIn("Very Old Audit Event", exp_labels)

        # JSON export for all time includes old & mid
        all_exp = self.client.get(
            "/api/admin/logs/export?format=json&time_range=all&action=event.edit",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        all_labels = {i["target_label"] for i in json.loads(all_exp.content.decode("utf-8"))["items"]}
        self.assertIn("Five Day Audit Event", all_labels)
        self.assertIn("Very Old Audit Event", all_labels)

    def test_signup_auto_assigns_student_role_and_seed_backfills_admin_and_students(self):
        from io import StringIO
        from django.core.management import call_command
        from config.permissions import is_teacher

        admin_token = self._login("admin@example.com")
        admin_hdr = {"HTTP_AUTHORIZATION": f"Bearer {admin_token}"}

        # 1. Provisioning with a matched department ("BCA") creates community-scoped student UserRole
        matched_res = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "full_name": "Auto Role BCA Student",
                    "email": "autorole.bca@example.com",
                    "phone": "+919847000701",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 1,
                    "roll_number": "WMO26BCA701",
                }
            ),
            content_type="application/json",
            **admin_hdr,
        )
        self.assertEqual(matched_res.status_code, 201, matched_res.content)
        matched_body = matched_res.json()
        self.assertTrue(
            any(
                r["role_slug"] == "student"
                and r["scope_type"] == "community"
                and r["scope_id"] == str(self.bca.id)
                for r in matched_body["user"]["roles"]
            ),
            matched_body["user"]["roles"],
        )

        # 2. Provisioning with an unmatched department creates global-scoped student UserRole
        unmatched_res = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "full_name": "Auto Role Global Student",
                    "email": "autorole.global@example.com",
                    "phone": "+919847000702",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "Unlisted Dept",
                    "year_of_study": 1,
                    "roll_number": "WMO26GEN702",
                }
            ),
            content_type="application/json",
            **admin_hdr,
        )
        self.assertEqual(unmatched_res.status_code, 201, unmatched_res.content)
        assignments_before = self.client.get(
            "/api/roles/assignments",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(assignments_before.status_code, 200, assignments_before.content)
        before_rows = assignments_before.json()

        bca_row = next(
            (r for r in before_rows if r["user_email"] == "autorole.bca@example.com"),
            None,
        )
        self.assertIsNotNone(bca_row)
        self.assertEqual(bca_row["role_slug"], "student")
        self.assertEqual(bca_row["scope_type"], "community")
        self.assertEqual(bca_row["scope_id"], str(self.bca.id))
        self.assertEqual(bca_row["community_name"], "BCA")

        global_row = next(
            (r for r in before_rows if r["user_email"] == "autorole.global@example.com"),
            None,
        )
        self.assertIsNotNone(global_row)
        self.assertEqual(global_row["role_slug"], "student")
        self.assertEqual(global_row["scope_type"], "global")
        self.assertIsNone(global_row["scope_id"])
        self.assertIsNone(global_row["community_name"])

        # 3. Backfill via seed_initial_data (including legacy non-superuser admin)
        legacy_flag_admin = Profile.objects.create_user(
            email="legacy.flag.admin@example.com",
            password="StrongPassword123!",
            full_name="Legacy Flag Admin",
            base_role=BaseRole.ADMIN,
            is_superuser=False,
        )
        self.assertEqual(
            UserRole.objects.filter(user=self.admin, role__slug="admin").count(),
            0,
        )
        self.assertEqual(
            UserRole.objects.filter(user=self.student_a, role__slug="student").count(),
            0,
        )

        call_command("seed_initial_data", stdout=StringIO())

        self.assertEqual(
            UserRole.objects.filter(
                user=self.admin,
                role__slug="admin",
                scope_type=ScopeType.GLOBAL,
                scope_community_id=None,
            ).count(),
            1,
        )
        self.assertEqual(
            UserRole.objects.filter(user=self.admin, role__slug="student").count(),
            0,
        )
        self.assertEqual(
            UserRole.objects.filter(
                user=legacy_flag_admin,
                role__slug="admin",
                scope_type=ScopeType.GLOBAL,
                scope_community_id=None,
            ).count(),
            1,
        )
        self.assertEqual(
            UserRole.objects.filter(
                user=self.student_a,
                role__slug="student",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).count(),
            1,
        )
        self.assertEqual(
            UserRole.objects.filter(
                user=self.teacher,
                role__slug="student",
                scope_type=ScopeType.GLOBAL,
                scope_community_id=None,
            ).count(),
            1,
        )
        self.assertTrue(is_teacher(self.teacher))
        self.assertTrue(has_permission(self.teacher, "attendance.view_all_past"))

        assignments_after = self.client.get(
            "/api/roles/assignments",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(assignments_after.status_code, 200, assignments_after.content)
        after_rows = assignments_after.json()
        self.assertTrue(
            any(
                r["user_email"] == self.admin.email and r["role_slug"] == "admin"
                for r in after_rows
            )
        )
        self.assertTrue(
            any(
                r["user_email"] == self.student_a.email and r["role_slug"] == "student"
                for r in after_rows
            )
        )

        # 4. Idempotent second run produces zero duplicates
        count_after_first = UserRole.objects.count()
        call_command("seed_initial_data", stdout=StringIO())
        self.assertEqual(UserRole.objects.count(), count_after_first)
        self.assertEqual(
            UserRole.objects.filter(user=self.admin, role__slug="admin").count(),
            1,
        )

    def test_principal_has_read_only_directory_and_is_blocked_from_audit_logs(self):
        from io import StringIO
        from django.core.management import call_command

        call_command("seed_initial_data", stdout=StringIO())
        principal_role = Role.objects.get(slug="principal")
        self.assertFalse(principal_role.get_permissions_dict(ALL_PERMISSIONS).get("communities.manage"))
        self.assertTrue(principal_role.get_permissions_dict(ALL_PERMISSIONS).get("users.view_all"))

        principal_user = Profile.objects.create_user(
            email="principal.comm@example.com",
            password="StrongPassword123!",
            full_name="Principal Comm",
            base_role=BaseRole.PRINCIPAL,
        )
        UserRole.objects.create(
            user=principal_user,
            role=principal_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.assertFalse(has_permission(principal_user, "communities.manage"))
        self.assertTrue(has_permission(principal_user, "users.view_all"))

        principal_token = self._login("principal.comm@example.com")
        me_res = self.client.get(
            "/api/auth/me",
            HTTP_AUTHORIZATION=f"Bearer {principal_token}",
        )
        self.assertEqual(me_res.status_code, 200)
        self.assertNotIn("communities.manage", me_res.json()["permissions"])
        self.assertIn("users.view_all", me_res.json()["permissions"])

        # Audit logs remain strictly Admin-only
        logs_res = self.client.get(
            "/api/admin/logs",
            HTTP_AUTHORIZATION=f"Bearer {principal_token}",
        )
        self.assertEqual(logs_res.status_code, 403)


class ImageUploadPolicyTests(TestCase):
    """Site-wide image upload validation policy & permanent avatar persistence tests."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )

        self.admin = Profile.objects.create_superuser(
            email="upload.admin@example.com",
            password="StrongPassword123!",
            full_name="Upload Admin",
        )
        self.student = Profile.objects.create_user(
            email="upload.student@example.com",
            password="StrongPassword123!",
            full_name="Upload Student",
            phone="+919847000111",
            program_level=ProgramLevel.UG,
            department=self.bca,
            year_of_study=2,
            roll_number="WMO26UP001",
        )
        now = timezone.now()
        self.event = Event.objects.create(
            slug="upload-policy-fest",
            title="Upload Policy Fest",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=3),
            community=self.bca,
            status=EventStatus.PUBLISHED,
            created_by=self.admin,
            is_paid=True,
            registration_fee=100,
        )
        Registration.objects.create(
            event=self.event,
            student=self.student,
            status=RegistrationStatus.PAYMENT_PENDING,
        )
        self.admin_token = self._login("upload.admin@example.com")
        self.student_token = self._login("upload.student@example.com")

    def _login(self, email: str, password: str = "StrongPassword123!") -> str:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()["access"]

    @staticmethod
    def _make_image_bytes(fmt: str, size: tuple[int, int] = (24, 24), color=(29, 78, 216)) -> bytes:
        from io import BytesIO
        from PIL import Image

        buf = BytesIO()
        mode = "RGB" if fmt.upper() == "JPEG" else "RGBA"
        img = Image.new(mode, size, color)
        img.save(buf, format=fmt.upper())
        return buf.getvalue()

    @staticmethod
    def _make_data_uri(raw: bytes, mime: str) -> str:
        import base64

        return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"

    @staticmethod
    def _make_uploaded_file(name: str, raw: bytes, content_type: str):
        from django.core.files.uploadedfile import SimpleUploadedFile

        return SimpleUploadedFile(name, raw, content_type=content_type)

    def _make_oversized_png(self, min_bytes: int) -> bytes:
        import os
        from io import BytesIO
        from PIL import Image

        side = 512 if min_bytes < 700_000 else 800
        img = Image.frombytes("RGB", (side, side), os.urandom(side * side * 3))
        buf = BytesIO()
        img.save(buf, format="PNG")
        data = buf.getvalue()
        self.assertGreater(len(data), min_bytes)
        return data

    def test_valid_avatar_uploads_multipart_and_data_uri_and_supabase(self):
        from unittest.mock import patch
        from django.test import override_settings

        stu_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.student_token}"}

        # 1. Multipart JPEG, PNG, WebP uploads persist canonical data URI when Supabase is unconfigured
        with override_settings(SUPABASE_URL="", SUPABASE_SERVICE_ROLE_KEY=""):
            for fmt, mime, ext in (
                ("JPEG", "image/jpeg", ".jpg"),
                ("PNG", "image/png", ".png"),
                ("WEBP", "image/webp", ".webp"),
            ):
                raw = self._make_image_bytes(fmt)
                upload = self._make_uploaded_file(f"avatar{ext}", raw, mime)
                res = self.client.post("/api/auth/me/avatar", {"file": upload}, **stu_hdr)
                self.assertEqual(res.status_code, 200, f"{fmt}: {res.content}")
                saved_url = res.json()["avatar_url"]
                self.assertTrue(saved_url.startswith(f"data:{mime};base64,"), saved_url[:60])

            # 2. PATCH /api/auth/me accepts valid data URIs > 500 chars AND https:// URLs
            # (regression test for old URLField(max_length=500) error)
            import os
            from io import BytesIO
            from PIL import Image

            noisy_buf = BytesIO()
            Image.frombytes("RGB", (64, 64), os.urandom(64 * 64 * 3)).save(noisy_buf, format="PNG")
            png_uri = self._make_data_uri(noisy_buf.getvalue(), "image/png")
            self.assertGreater(len(png_uri), 500)
            patch_png = self.client.patch(
                "/api/auth/me",
                data=json.dumps({"avatar_url": png_uri}),
                content_type="application/json",
                **stu_hdr,
            )
            self.assertEqual(patch_png.status_code, 200, patch_png.content)
            self.assertTrue(patch_png.json()["avatar_url"].startswith("data:image/png;base64,"))

            webp_uri = self._make_data_uri(self._make_image_bytes("WEBP", (64, 64)), "image/webp")
            patch_webp = self.client.patch(
                "/api/auth/me",
                data=json.dumps({"avatar_url": webp_uri}),
                content_type="application/json",
                **stu_hdr,
            )
            self.assertEqual(patch_webp.status_code, 200, patch_webp.content)
            self.assertTrue(patch_webp.json()["avatar_url"].startswith("data:image/webp;base64,"))

            patch_https = self.client.patch(
                "/api/auth/me",
                data=json.dumps({"avatar_url": "https://cdn.example.com/avatars/me.jpg"}),
                content_type="application/json",
                **stu_hdr,
            )
            self.assertEqual(patch_https.status_code, 200, patch_https.content)
            self.assertEqual(patch_https.json()["avatar_url"], "https://cdn.example.com/avatars/me.jpg")

            # 3. Account provisioning accepts valid JPEG data URI
            jpeg_uri = self._make_data_uri(self._make_image_bytes("JPEG", (48, 48)), "image/jpeg")
            signup_res = self.client.post(
                "/api/accounts/",
                data=json.dumps(
                    {
                        "full_name": "Avatar Signup Student",
                        "email": "avatar.signup@example.com",
                        "phone": "+919847000222",
                        "password": "StrongPassword123!",
                        "avatar_url": jpeg_uri,
                        "program_level": "UG",
                        "department": "BCA",
                        "year_of_study": 1,
                        "roll_number": "WMO26UP002",
                    }
                ),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {self.admin_token}",
            )
            self.assertEqual(signup_res.status_code, 201, signup_res.content)
            self.assertTrue(signup_res.json()["user"]["avatar_url"].startswith("data:image/jpeg;base64,"))

        # 4. When Supabase storage IS configured, both multipart and data-URI save the returned URL
        fake_url = "https://proj.supabase.co/storage/v1/object/public/passiffy-public/avatars/test.png"
        with (
            override_settings(
                SUPABASE_URL="https://proj.supabase.co",
                SUPABASE_SERVICE_ROLE_KEY="test-service-key",
            ),
            patch("core.services.storage._upload_to_supabase", return_value=fake_url) as mock_up,
        ):
            raw_png = self._make_image_bytes("PNG")
            res_mp = self.client.post(
                "/api/auth/me/avatar",
                {"file": self._make_uploaded_file("me.png", raw_png, "image/png")},
                **stu_hdr,
            )
            self.assertEqual(res_mp.status_code, 200, res_mp.content)
            self.assertEqual(res_mp.json()["avatar_url"], fake_url)
            self.assertEqual(mock_up.call_count, 1)

            res_patch = self.client.patch(
                "/api/auth/me",
                data=json.dumps({"avatar_url": self._make_data_uri(raw_png, "image/png")}),
                content_type="application/json",
                **stu_hdr,
            )
            self.assertEqual(res_patch.status_code, 200, res_patch.content)
            self.assertEqual(res_patch.json()["avatar_url"], fake_url)
            self.assertEqual(mock_up.call_count, 2)

    def test_rejects_unsupported_spoofed_and_corrupt_files(self):
        from io import BytesIO
        from PIL import Image

        stu_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.student_token}"}

        gif_buf = BytesIO()
        Image.new("RGB", (8, 8), (0, 255, 0)).save(gif_buf, format="GIF")
        gif_bytes = gif_buf.getvalue()

        svg_bytes = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        html_bytes = b"<!doctype html><html><body>fake</body></html>"
        exe_bytes = b"MZ\x90\x00\x03\x00\x00\x00fake-executable-bytes"
        corrupt_png = b"\x89PNG\r\n\x1a\n" + b"corrupt-truncated-body"

        bad_uploads = [
            ("evil.svg", svg_bytes, "image/svg+xml"),
            ("disguised.png", svg_bytes, "image/png"),
            ("anim.gif", gif_bytes, "image/gif"),
            ("fake.jpg", html_bytes, "image/jpeg"),
            ("payload.jpg", exe_bytes, "image/jpeg"),
            ("broken.png", corrupt_png, "image/png"),
            ("doc.pdf", b"%PDF-1.4\n%fake", "application/pdf"),
        ]
        for filename, raw, mime in bad_uploads:
            res = self.client.post(
                "/api/auth/me/avatar",
                {"file": self._make_uploaded_file(filename, raw, mime)},
                **stu_hdr,
            )
            self.assertEqual(res.status_code, 400, f"{filename} ({mime}) -> {res.status_code}: {res.content}")

        # Bad data URIs / non-HTTP URLs rejected on PATCH /api/auth/me
        for bad_avatar in (
            self._make_data_uri(svg_bytes, "image/svg+xml"),
            self._make_data_uri(svg_bytes, "image/png"),
            self._make_data_uri(gif_bytes, "image/gif"),
            "javascript:alert(1)",
            "ftp://example.com/avatar.png",
        ):
            res = self.client.patch(
                "/api/auth/me",
                data=json.dumps({"avatar_url": bad_avatar}),
                content_type="application/json",
                **stu_hdr,
            )
            self.assertEqual(res.status_code, 400, f"{bad_avatar[:40]} -> {res.status_code}: {res.content}")

    def test_rejects_oversized_payloads_with_413(self):
        from config.upload_policy import AVATAR_IMAGE_MAX_BYTES, GENERAL_IMAGE_MAX_BYTES

        stu_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.student_token}"}
        adm_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.admin_token}"}

        # Oversized avatar (> 512 KB) via multipart and via JSON base64 data URI
        big_avatar_png = self._make_oversized_png(AVATAR_IMAGE_MAX_BYTES + 1024)
        res_mp = self.client.post(
            "/api/auth/me/avatar",
            {"file": self._make_uploaded_file("big.png", big_avatar_png, "image/png")},
            **stu_hdr,
        )
        self.assertEqual(res_mp.status_code, 413, res_mp.content)

        res_b64 = self.client.patch(
            "/api/auth/me",
            data=json.dumps({"avatar_url": self._make_data_uri(big_avatar_png, "image/png")}),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(res_b64.status_code, 413, res_b64.content)

        # Oversized general image (> 1 MB) rejected across all upload endpoints
        big_general_png = self._make_oversized_png(GENERAL_IMAGE_MAX_BYTES + 1024)
        endpoints = [
            (f"/api/events/{self.event.id}/media/upload", adm_hdr, {"kind": "banner"}),
            (f"/api/events/{self.event.id}/payments/upload-screenshot", stu_hdr, {}),
            (f"/api/events/{self.event.id}/templates/upload-background", adm_hdr, {"kind": "ticket"}),
            (f"/api/events/{self.event.id}/report/upload-photo", adm_hdr, {}),
        ]
        for url, hdr, extra in endpoints:
            res = self.client.post(
                url,
                {**extra, "file": self._make_uploaded_file("huge.png", big_general_png, "image/png")},
                **hdr,
            )
            self.assertEqual(res.status_code, 413, f"{url} -> {res.status_code}: {res.content}")

    def test_non_avatar_upload_and_url_endpoints_enforce_policy(self):
        import tempfile
        from django.test import override_settings

        stu_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.student_token}"}
        adm_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.admin_token}"}
        valid_jpeg = self._make_image_bytes("JPEG")
        valid_png = self._make_image_bytes("PNG")
        valid_webp = self._make_image_bytes("WEBP")
        svg_bytes = b'<svg xmlns="http://www.w3.org/2000/svg"></svg>'

        with tempfile.TemporaryDirectory() as tmp_media:
            with override_settings(MEDIA_ROOT=tmp_media, SUPABASE_URL="", SUPABASE_SERVICE_ROLE_KEY=""):
                # 1. Valid uploads succeed across all 4 non-avatar upload endpoints
                upload_matrix = [
                    (f"/api/events/{self.event.id}/media/upload", adm_hdr, {"kind": "banner"}, "b.jpg", valid_jpeg, "image/jpeg"),
                    (f"/api/events/{self.event.id}/media/upload", adm_hdr, {"kind": "logo"}, "l.webp", valid_webp, "image/webp"),
                    (f"/api/events/{self.event.id}/payments/upload-screenshot", stu_hdr, {}, "pay.png", valid_png, "image/png"),
                    (f"/api/events/{self.event.id}/templates/upload-background", adm_hdr, {"kind": "certificate"}, "bg.png", valid_png, "image/png"),
                    (f"/api/events/{self.event.id}/report/upload-photo", adm_hdr, {}, "photo.webp", valid_webp, "image/webp"),
                ]
                for url, hdr, extra, name, raw, mime in upload_matrix:
                    ok = self.client.post(
                        url,
                        {**extra, "file": self._make_uploaded_file(name, raw, mime)},
                        **hdr,
                    )
                    self.assertEqual(ok.status_code, 200, f"{url} -> {ok.status_code}: {ok.content}")
                    self.assertIn("url", ok.json())

                # 2. Disguised SVG & PDF are rejected on every non-avatar upload endpoint
                for url, hdr, extra in (
                    (f"/api/events/{self.event.id}/media/upload", adm_hdr, {"kind": "banner"}),
                    (f"/api/events/{self.event.id}/payments/upload-screenshot", stu_hdr, {}),
                    (f"/api/events/{self.event.id}/templates/upload-background", adm_hdr, {"kind": "ticket"}),
                    (f"/api/events/{self.event.id}/report/upload-photo", adm_hdr, {}),
                ):
                    bad_svg = self.client.post(
                        url,
                        {**extra, "file": self._make_uploaded_file("x.png", svg_bytes, "image/png")},
                        **hdr,
                    )
                    self.assertEqual(bad_svg.status_code, 400, f"svg {url} -> {bad_svg.status_code}")

                bad_pdf = self.client.post(
                    f"/api/events/{self.event.id}/templates/upload-background",
                    {"kind": "ticket", "file": self._make_uploaded_file("bg.pdf", b"%PDF-1.4\n%", "application/pdf")},
                    **adm_hdr,
                )
                self.assertEqual(bad_pdf.status_code, 400, bad_pdf.content)

                # 3. RBAC check on new event media upload endpoint
                forbidden = self.client.post(
                    f"/api/events/{self.event.id}/media/upload",
                    {"kind": "banner", "file": self._make_uploaded_file("b.jpg", valid_jpeg, "image/jpeg")},
                    **stu_hdr,
                )
                self.assertEqual(forbidden.status_code, 403, forbidden.content)

        # 4. Non-avatar URL fields reject data URIs and invalid schemes
        bad_url = "data:image/png;base64," + "A" * 20
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event.id}",
                data=json.dumps({"banner_url": bad_url}),
                content_type="application/json",
                **adm_hdr,
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/communities/{self.bca.id}",
                data=json.dumps({"logo_url": "javascript:alert(1)"}),
                content_type="application/json",
                **adm_hdr,
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.event.id}/templates",
                data=json.dumps({"ticket_template_url": bad_url}),
                content_type="application/json",
                **adm_hdr,
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.put(
                f"/api/events/{self.event.id}/report",
                data=json.dumps({"answers_json": {}, "photo_urls": [bad_url]}),
                content_type="application/json",
                **adm_hdr,
            ).status_code,
            400,
        )
        reg, _ = Registration.objects.get_or_create(
            event=self.event,
            student=self.student,
            defaults={"status": RegistrationStatus.PAYMENT_PENDING},
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{self.event.id}/payments/submit",
                data=json.dumps(
                    {
                        "registration_ids": [str(reg.id)],
                        "utr_number": "123456789012",
                        "payment_screenshot_url": bad_url,
                    }
                ),
                content_type="application/json",
                **stu_hdr,
            ).status_code,
            400,
        )

    def test_supabase_avatar_error_logging_sanitization_and_fallback(self):
        from io import BytesIO
        import urllib.error
        from unittest.mock import patch
        from django.test import override_settings

        from core.services.storage import SupabaseStorageError, persist_profile_avatar
        from core.services.media_validation import validate_image_upload

        secret_key = "super-secret-service-role-key-xyz"
        fake_jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart"
        webp_bytes = self._make_image_bytes("WEBP")
        validated_webp = validate_image_upload(webp_bytes, content_type="image/webp", filename="me.webp")

        def make_http_error(code: int, body: dict):
            return urllib.error.HTTPError(
                url="https://proj.supabase.co/storage/v1/object/passiffy-public/avatars/test.webp",
                code=code,
                msg="Error",
                hdrs=None,
                fp=BytesIO(json.dumps(body).encode("utf-8")),
            )

        base_settings = dict(
            SUPABASE_URL="https://proj.supabase.co",
            SUPABASE_SERVICE_ROLE_KEY=secret_key,
            SUPABASE_PUBLIC_BUCKET="passiffy-public",
        )

        # 1. Fallback disabled + DEBUG=True on 400 InvalidMimeType (image/webp) logs sanitized error and raises hint
        mime_err = make_http_error(
            400,
            {
                "statusCode": "400",
                "error": "InvalidMimeType",
                "message": f"mime type image/webp is not supported (key={secret_key}, Bearer {fake_jwt})",
            },
        )
        with (
            override_settings(**base_settings, SUPABASE_AVATAR_DB_FALLBACK=False, DEBUG=True),
            patch("urllib.request.urlopen", side_effect=mime_err),
            self.assertLogs("core.services.storage", level="ERROR") as logs,
        ):
            with self.assertRaises(SupabaseStorageError) as ctx:
                persist_profile_avatar(user_id=self.student.id, validated=validated_webp, filename="me.webp")
            self.assertEqual(ctx.exception.status_code, 502)
            self.assertEqual(ctx.exception.http_status, 400)
            self.assertIn("image/webp", ctx.exception.message)
            self.assertIn("passiffy-public", ctx.exception.message)
            self.assertNotIn(secret_key, ctx.exception.message)
            self.assertNotIn(fake_jwt, ctx.exception.message)
            joined_logs = "\n".join(logs.output)
            self.assertIn("status=400", joined_logs)
            self.assertIn("bucket=passiffy-public", joined_logs)
            self.assertIn("object_key=avatars/", joined_logs)
            self.assertIn("image/webp", joined_logs)
            self.assertNotIn(secret_key, joined_logs)
            self.assertNotIn(fake_jwt, joined_logs)

        # 2. Fallback disabled + DEBUG=False on 404 missing bucket returns controlled config hint
        bucket_err = make_http_error(
            404,
            {"statusCode": "404", "error": "Bucket not found", "message": "Bucket not found"},
        )
        with (
            override_settings(**base_settings, SUPABASE_AVATAR_DB_FALLBACK=False, DEBUG=False),
            patch("urllib.request.urlopen", side_effect=bucket_err),
        ):
            with self.assertRaises(SupabaseStorageError) as ctx:
                persist_profile_avatar(user_id=self.student.id, validated=validated_webp, filename="me.webp")
            self.assertEqual(ctx.exception.status_code, 502)
            self.assertIn("404", ctx.exception.message)
            self.assertIn("passiffy-public", ctx.exception.message)

        # 3. Fallback enabled on 400/404 bucket misconfig persists validated data URI and logs warning
        stu_hdr = {"HTTP_AUTHORIZATION": f"Bearer {self.student_token}"}
        for status_code, body in (
            (400, {"error": "InvalidMimeType", "message": "mime type image/webp is not supported"}),
            (404, {"error": "Bucket not found", "message": "Bucket not found"}),
        ):
            with (
                override_settings(**base_settings, SUPABASE_AVATAR_DB_FALLBACK=True),
                patch("urllib.request.urlopen", side_effect=make_http_error(status_code, body)),
                self.assertLogs("core.services.storage", level="WARNING") as warn_logs,
            ):
                res = self.client.post(
                    "/api/auth/me/avatar",
                    {"file": self._make_uploaded_file("avatar.webp", webp_bytes, "image/webp")},
                    **stu_hdr,
                )
                self.assertEqual(res.status_code, 200, res.content)
                self.assertTrue(res.json()["avatar_url"].startswith("data:image/webp;base64,"))
                self.assertTrue(any("falling back to database data URI" in line for line in warn_logs.output))

        # 4. Non-bucket 500 error does NOT trigger fallback even when flag is enabled
        server_err = make_http_error(500, {"error": "Internal", "message": "Unexpected storage failure"})
        with (
            override_settings(**base_settings, SUPABASE_AVATAR_DB_FALLBACK=True),
            patch("urllib.request.urlopen", side_effect=server_err),
        ):
            with self.assertRaises(SupabaseStorageError) as ctx:
                persist_profile_avatar(user_id=self.student.id, validated=validated_webp, filename="me.webp")
            self.assertEqual(ctx.exception.status_code, 502)
            self.assertEqual(ctx.exception.http_status, 500)


class AccountTypeSignupRBACTests(TestCase):
    """Tests for student vs. staff account_type provisioning, strict RBAC allowlist, and empty roll numbers."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        from core.services.bootstrap import seed_builtin_roles, seed_starter_communities

        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.admin_user = Profile.objects.create_superuser(
            email="acct.admin@example.com",
            password="StrongPassword123!",
            full_name="Provisioning Admin",
        )
        admin_login = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "acct.admin@example.com", "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.admin_hdr = {"HTTP_AUTHORIZATION": f"Bearer {admin_login.json()['access']}"}
        self.teacher_admin_creator = Profile.objects.create_user(
            email="creator@example.com",
            password="StrongPassword123!",
            full_name="Creator",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        self.event = Event.objects.create(
            slug="faculty-summit",
            title="Faculty Summit",
            start_at=timezone.now() - timedelta(days=1),
            end_at=timezone.now() - timedelta(hours=20),
            community=self.bca,
            status=EventStatus.COMPLETED,
            attendance_mode=AttendanceMode.SINGLE,
            created_by=self.teacher_admin_creator,
        )

    def test_student_signup_requires_roll_program_year_and_assigns_student_role(self):
        missing_roll = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "student",
                    "full_name": "Missing Roll",
                    "email": "missingroll@example.com",
                    "phone": "+919847001001",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 1,
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(missing_roll.status_code, 400, missing_roll.content)

        ok = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "student",
                    "full_name": "Valid Student",
                    "email": "valid.stu@example.com",
                    "phone": "+919847001002",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 3,
                    "roll_number": "wmo26bca099",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(ok.status_code, 201, ok.content)
        user_data = ok.json()["user"]
        self.assertEqual(user_data["account_type"], "student")
        self.assertEqual(user_data["base_role"], "student")
        self.assertEqual(user_data["roll_number"], "WMO26BCA099")
        self.assertIsNone(user_data["designation"])
        self.assertTrue(
            any(
                r["role_slug"] == "student"
                and r["scope_type"] == "community"
                and r["scope_id"] == str(self.bca.id)
                for r in user_data["roles"]
            ),
            user_data["roles"],
        )

    def test_staff_signup_auto_assigns_teacher_hod_principal_without_roll_number(self):
        cases = [
            ("teacher", "teacher", "BCA", "EMP-101", "community", str(self.bca.id)),
            ("hod", "hod", "BCA", None, "community", str(self.bca.id)),
            ("principal", "principal", None, "PRN-001", "global", None),
        ]
        for designation, expected_role, dept, staff_id, scope_type, scope_id in cases:
            payload = {
                "account_type": "staff",
                "designation": designation,
                "full_name": f"Staff {designation.title()}",
                "email": f"staff.{designation}@example.com",
                "phone": "+919847002000",
                "password": "SafePassword123!",
            }
            if dept:
                payload["department"] = dept
            if staff_id:
                payload["staff_id"] = staff_id
            res = self.client.post(
                "/api/accounts/",
                data=json.dumps(payload),
                content_type="application/json",
                **self.admin_hdr,
            )
            self.assertEqual(res.status_code, 201, f"{designation}: {res.content}")
            user_data = res.json()["user"]
            self.assertEqual(user_data["account_type"], "staff")
            self.assertEqual(user_data["designation"], designation)
            self.assertEqual(user_data["base_role"], expected_role)
            self.assertIsNone(user_data["roll_number"])
            self.assertIsNone(user_data["program_level"])
            self.assertIsNone(user_data["year_of_study"])
            self.assertEqual(user_data["staff_id"], staff_id)
            self.assertTrue(
                any(
                    r["role_slug"] == expected_role
                    and r["scope_type"] == scope_type
                    and r["scope_id"] == scope_id
                    for r in user_data["roles"]
                ),
                f"{designation} roles: {user_data['roles']}",
            )

    def test_signup_rejects_admin_super_admin_and_invalid_designations(self):
        attempts = [
            {"account_type": "admin"},
            {"account_type": "super_admin"},
            {"account_type": "staff", "designation": "admin"},
            {"account_type": "staff", "designation": "super_admin"},
            {"account_type": "staff", "designation": "teacher", "role": "admin", "department": "BCA"},
            {"account_type": "student", "base_role": "super_admin", "program_level": "UG", "year_of_study": 1, "department": "BCA", "roll_number": "X1"},
        ]
        for idx, extra in enumerate(attempts):
            payload = {
                "full_name": f"Attempt {idx}",
                "email": f"attempt.{idx}@example.com",
                "phone": "+919847003000",
                "password": "SafePassword123!",
                **extra,
            }
            res = self.client.post(
                "/api/accounts/",
                data=json.dumps(payload),
                content_type="application/json",
                **self.admin_hdr,
            )
            self.assertEqual(res.status_code, 403, f"{extra}: {res.status_code} {res.content}")
            self.assertFalse(Profile.objects.filter(email=payload["email"]).exists())

        invalid_desig = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "staff",
                    "designation": "dean",
                    "full_name": "Invalid Desig",
                    "email": "dean@example.com",
                    "phone": "+919847003999",
                    "password": "SafePassword123!",
                    "department": "BCA",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(invalid_desig.status_code, 400, invalid_desig.content)

    def test_profile_update_allows_optional_roll_number_for_staff_and_blocks_admin(self):
        signup = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "staff",
                    "designation": "teacher",
                    "full_name": "Dr. Alice",
                    "email": "alice.faculty@example.com",
                    "phone": "+919847004001",
                    "password": "SafePassword123!",
                    "department": "BCA",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(signup.status_code, 201, signup.content)
        alice_login = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "alice.faculty@example.com", "password": "SafePassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(alice_login.status_code, 200, alice_login.content)
        token = alice_login.json()["access"]
        hdr = {"HTTP_AUTHORIZATION": f"Bearer {token}"}

        # Non-admin self-service update blocks staff_id changes
        blocked_staff_id = self.client.patch(
            "/api/auth/me",
            data=json.dumps({"staff_id": "fac-77"}),
            content_type="application/json",
            **hdr,
        )
        self.assertEqual(blocked_staff_id.status_code, 403, blocked_staff_id.content)

        upd = self.client.patch(
            "/api/auth/me",
            data=json.dumps(
                {
                    "full_name": "Dr. Alice Nair",
                    "roll_number": None,
                }
            ),
            content_type="application/json",
            **hdr,
        )
        self.assertEqual(upd.status_code, 200, upd.content)
        self.assertIsNone(upd.json()["roll_number"])
        self.assertEqual(upd.json()["academic_label"], "Teacher / Faculty · BCA")

        blocked = self.client.patch(
            "/api/auth/me",
            data=json.dumps({"designation": "super_admin"}),
            content_type="application/json",
            **hdr,
        )
        self.assertEqual(blocked.status_code, 403, blocked.content)

    def test_staff_without_roll_number_renders_clean_od_and_certificate_pdf(self):
        from pypdf import PdfReader
        from io import BytesIO
        from core.services.pdf_certs import generate_certificate_pdf

        staff_user = Profile.objects.create_user(
            email="faculty.attendee@example.com",
            password="StrongPassword123!",
            full_name="Faculty Attendee",
            account_type="staff",
            designation="teacher",
            base_role=BaseRole.TEACHER,
            department=self.bca,
            roll_number=None,
        )
        reg = Registration.objects.create(
            event=self.event,
            student=staff_user,
            qr_token="EV-FAC-0001",
            status=RegistrationStatus.ATTENDED,
        )
        cert_bytes = generate_certificate_pdf(reg)
        self.assertTrue(cert_bytes.startswith(b"%PDF-"))
        cert_text = "".join(p.extract_text() or "" for p in PdfReader(BytesIO(cert_bytes)).pages)
        self.assertNotIn("No Roll Number", cert_text)
        self.assertNotIn("Reg. No:", cert_text)
        self.assertNotIn("Roll No:", cert_text)

        login = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "creator@example.com", "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        od_pdf = self.client.get(
            f"/api/events/{self.event.id}/od-letters/pdf",
            HTTP_AUTHORIZATION=f"Bearer {login.json()['access']}",
        )
        self.assertEqual(od_pdf.status_code, 200)
        od_text = "".join(p.extract_text() or "" for p in PdfReader(BytesIO(od_pdf.content)).pages)
        self.assertNotIn("No Roll Number", od_text)
        self.assertIn("Faculty Attendee", od_text)


class HierarchicalAccountProvisioningTests(TestCase):
    """Comprehensive tests for locked-down signup, hierarchical provisioning, and bulk CSV import."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        from core.services.bootstrap import seed_builtin_roles, seed_starter_communities

        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.commerce = Community.objects.get(slug="commerce")

        self.admin = Profile.objects.create_superuser(
            email="hier.admin@example.com",
            password="StrongPassword123!",
            full_name="Hier Admin",
        )
        self.principal = Profile.objects.create_user(
            email="hier.principal@example.com",
            password="StrongPassword123!",
            full_name="Hier Principal",
            account_type="staff",
            designation="principal",
            base_role=BaseRole.PRINCIPAL,
        )
        self.hod_bca = Profile.objects.create_user(
            email="hier.hod.bca@example.com",
            password="StrongPassword123!",
            full_name="Hier HOD BCA",
            account_type="staff",
            designation="hod",
            base_role=BaseRole.HOD,
            department=self.bca,
        )
        self.teacher_bca = Profile.objects.create_user(
            email="hier.teacher.bca@example.com",
            password="StrongPassword123!",
            full_name="Hier Teacher BCA",
            account_type="staff",
            designation="teacher",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        self.student_bca = Profile.objects.create_user(
            email="hier.student.bca@example.com",
            password="StrongPassword123!",
            full_name="Hier Student BCA",
            account_type="student",
            base_role=BaseRole.STUDENT,
            department=self.bca,
            program_level=ProgramLevel.UG,
            year_of_study=1,
            roll_number="BCA26001",
        )

        self.admin_hdr = self._auth_header("hier.admin@example.com")
        self.principal_hdr = self._auth_header("hier.principal@example.com")
        self.hod_hdr = self._auth_header("hier.hod.bca@example.com")
        self.teacher_hdr = self._auth_header("hier.teacher.bca@example.com")
        self.student_hdr = self._auth_header("hier.student.bca@example.com")

    def _auth_header(self, email: str, password: str = "StrongPassword123!") -> dict[str, str]:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return {"HTTP_AUTHORIZATION": f"Bearer {res.json()['access']}"}

    def _post_account(self, payload: dict, hdr: dict[str, str] | None = None):
        kwargs = {"content_type": "application/json"}
        if hdr:
            kwargs.update(hdr)
        return self.client.post("/api/accounts/", data=json.dumps(payload), **kwargs)

    def _upload_csv(self, csv_text: str, hdr: dict[str, str], *, bom: bool = False):
        from django.core.files.uploadedfile import SimpleUploadedFile

        encoding = "utf-8-sig" if bom else "utf-8"
        upload = SimpleUploadedFile(
            "accounts.csv",
            csv_text.encode(encoding),
            content_type="text/csv",
        )
        return self.client.post("/api/accounts/bulk-import", {"file": upload}, **hdr)

    def test_public_signup_blocked_and_lower_roles_denied_provisioning(self):
        # Public /api/auth/signup returns 403 and creates no profile
        pub = self.client.post(
            "/api/auth/signup",
            data=json.dumps(
                {
                    "full_name": "Self Signup Attempt",
                    "email": "self.signup@example.com",
                    "phone": "+919847009001",
                    "password": "SafePassword123!",
                    "program_level": "UG",
                    "department": "BCA",
                    "year_of_study": 1,
                    "roll_number": "SELF001",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(pub.status_code, 403, pub.content)
        self.assertFalse(Profile.objects.filter(email="self.signup@example.com").exists())

        sample_student = {
            "account_type": "student",
            "full_name": "Blocked Create",
            "email": "blocked.create@example.com",
            "phone": "+919847009002",
            "program_level": "UG",
            "department": "BCA",
            "year_of_study": 1,
            "roll_number": "BLK001",
        }
        # Unauthenticated -> 401
        self.assertEqual(self._post_account(sample_student).status_code, 401)
        # Student & Teacher -> 403
        self.assertEqual(self._post_account(sample_student, self.student_hdr).status_code, 403)
        self.assertEqual(self._post_account(sample_student, self.teacher_hdr).status_code, 403)

    def test_me_exposes_provisioning_capability_flags(self):
        cases = [
            (self.admin_hdr, True, ["student", "teacher", "hod", "principal"], [], True),
            (self.principal_hdr, True, ["student", "teacher", "hod", "principal"], [], False),
            (self.hod_hdr, True, ["student", "teacher", "hod"], [str(self.bca.id)], False),
            (self.teacher_hdr, False, [], [], False),
            (self.student_hdr, False, [], [], False),
        ]
        admin_only_perms = (
            "accounts.edit",
            "accounts.delete",
            "communities.manage",
            "logs.view",
        )
        for hdr, can_create, roles, dept_ids, is_adm in cases:
            res = self.client.get("/api/auth/me", **hdr)
            self.assertEqual(res.status_code, 200, res.content)
            data = res.json()
            self.assertEqual(data["can_create_accounts"], can_create, data["email"])
            self.assertEqual(data["creatable_account_roles"], roles, data["email"])
            self.assertEqual(data["account_creation_department_ids"], dept_ids, data["email"])
            perms = set(data["permissions"])
            if can_create:
                self.assertIn("accounts.create", perms, data["email"])
            else:
                self.assertNotIn("accounts.create", perms, data["email"])
            if not is_adm:
                for perm in admin_only_perms:
                    self.assertNotIn(perm, perms, f"{data['email']}:{perm}")

    def test_hod_permissions_same_dept_allowed_other_dept_and_higher_roles_blocked(self):
        # Allowed: student in own dept (department omitted -> auto-locked to BCA, password omitted -> auto-generated)
        stu = self._post_account(
            {
                "account_type": "student",
                "full_name": "HOD Created Student",
                "email": "hod.stu@example.com",
                "phone": "+919847010001",
                "program_level": "UG",
                "year_of_study": 2,
                "roll_number": "bca26h01",
            },
            self.hod_hdr,
        )
        self.assertEqual(stu.status_code, 201, stu.content)
        stu_body = stu.json()
        self.assertEqual(stu_body["user"]["department_name"], "BCA")
        self.assertEqual(stu_body["user"]["roll_number"], "BCA26H01")
        self.assertTrue(stu_body["generated_password"] and len(stu_body["generated_password"]) >= 8)
        # Generated temp password actually works for login
        self._auth_header("hod.stu@example.com", stu_body["generated_password"])

        # Allowed: teacher in own dept (optional roll number)
        tch = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "HOD Created Teacher",
                "email": "hod.tch@example.com",
                "phone": "+919847010002",
                "department": "BCA",
                "staff_id": "EMP-BCA-2",
            },
            self.hod_hdr,
        )
        self.assertEqual(tch.status_code, 201, tch.content)
        self.assertEqual(tch.json()["user"]["base_role"], "teacher")
        self.assertIsNone(tch.json()["user"]["roll_number"])

        # Blocked (403): student in other dept by name
        other_name = self._post_account(
            {
                "account_type": "student",
                "full_name": "Other Dept Name",
                "email": "hod.othername@example.com",
                "phone": "+919847010003",
                "department": "Commerce",
                "program_level": "UG",
                "year_of_study": 1,
                "roll_number": "COM26001",
            },
            self.hod_hdr,
        )
        self.assertEqual(other_name.status_code, 403, other_name.content)

        # Blocked (403): teacher in other dept by UUID
        other_id = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "Other Dept UUID",
                "email": "hod.otherid@example.com",
                "phone": "+919847010004",
                "department_id": str(self.commerce.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(other_id.status_code, 403, other_id.content)

        # Blocked (403): unknown department
        unknown_dept = self._post_account(
            {
                "account_type": "student",
                "full_name": "Unknown Dept",
                "email": "hod.unknowndept@example.com",
                "phone": "+919847010005",
                "department": "Astrology",
                "program_level": "UG",
                "year_of_study": 1,
                "roll_number": "AST26001",
            },
            self.hod_hdr,
        )
        self.assertEqual(unknown_dept.status_code, 403, unknown_dept.content)

        # Allowed: HOD in own dept (BCA)
        hod_ok = self._post_account(
            {
                "account_type": "staff",
                "designation": "hod",
                "full_name": "HOD Created HOD",
                "email": "hod.newhod@example.com",
                "phone": "+919847010006",
                "department": "BCA",
                "staff_id": "EMP-BCA-HOD2",
            },
            self.hod_hdr,
        )
        self.assertEqual(hod_ok.status_code, 201, hod_ok.content)
        self.assertEqual(hod_ok.json()["user"]["base_role"], "hod")
        self.assertEqual(hod_ok.json()["user"]["department_name"], "BCA")

        # Blocked (403): HOD in another dept (Commerce)
        hod_other_dept = self._post_account(
            {
                "account_type": "staff",
                "designation": "hod",
                "full_name": "Blocked Other Dept HOD",
                "email": "hod.otherhod@example.com",
                "phone": "+919847010007",
                "department": "Commerce",
            },
            self.hod_hdr,
        )
        self.assertEqual(hod_other_dept.status_code, 403, hod_other_dept.content)

        # Allowed: HOD can attach community_coordinator (in BCA) & community_lead (in club) during account creation
        coord_role = Role.objects.get(slug="community_coordinator")
        lead_role = Role.objects.get(slug="community_lead")
        club = Community.objects.filter(kind=CommunityKind.CLUB).first()
        self.assertIsNotNone(club)
        hod_with_coord = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "HOD Teacher With TIC",
                "email": "hod.tch.tic@example.com",
                "phone": "+919847010011",
                "department": "BCA",
                "role_id": str(coord_role.id),
                "role_scope_id": str(self.bca.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(hod_with_coord.status_code, 201, hod_with_coord.content)
        self.assertIn(
            "community_coordinator",
            {r["role_slug"] for r in hod_with_coord.json()["user"]["roles"]},
        )

        hod_with_lead = self._post_account(
            {
                "account_type": "student",
                "full_name": "HOD Student With Lead",
                "email": "hod.stu.lead@example.com",
                "phone": "+919847010012",
                "department": "BCA",
                "program_level": "UG",
                "year_of_study": 2,
                "roll_number": "BCA26L01",
                "role_id": str(lead_role.id),
                "role_scope_id": str(club.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(hod_with_lead.status_code, 201, hod_with_lead.content)
        self.assertIn(
            "community_lead",
            {r["role_slug"] for r in hod_with_lead.json()["user"]["roles"]},
        )

        # Blocked (403): HOD cannot attach another department's scope via role_scope_id
        hod_cross_scope = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "HOD Cross Scope",
                "email": "hod.crossscope@example.com",
                "phone": "+919847010013",
                "department": "BCA",
                "role_id": str(coord_role.id),
                "role_scope_id": str(self.commerce.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(hod_cross_scope.status_code, 403, hod_cross_scope.content)

        # Blocked (403): HOD cannot attach principal or admin role via role_id
        for role_slug in ("principal", "admin"):
            blocked_role = Role.objects.get(slug=role_slug)
            res = self._post_account(
                {
                    "account_type": "staff",
                    "designation": "teacher",
                    "full_name": f"HOD Bad Role {role_slug}",
                    "email": f"hod.badrole.{role_slug}@example.com",
                    "phone": "+919847010014",
                    "department": "BCA",
                    "role_id": str(blocked_role.id),
                },
                self.hod_hdr,
            )
            self.assertEqual(res.status_code, 403, f"HOD role_id->{role_slug}: {res.content}")

        # Blocked (403): HOD cannot create principal, admin, or super_admin (even with duplicate email -> no leak)
        for desig in ("principal", "admin", "super_admin"):
            blocked = self._post_account(
                {
                    "account_type": "staff",
                    "designation": desig,
                    "full_name": f"Blocked {desig}",
                    "email": "hier.student.bca@example.com",
                    "phone": "+919847010009",
                    "department": "BCA",
                },
                self.hod_hdr,
            )
            self.assertEqual(blocked.status_code, 403, f"HOD->{desig}: {blocked.content}")

    def test_principal_and_admin_tier_enforcement(self):
        # Principal CAN create student, teacher, hod in ANY department
        p_stu = self._post_account(
            {
                "account_type": "student",
                "full_name": "Principal Student",
                "email": "prn.stu@example.com",
                "phone": "+919847020001",
                "department": "Commerce",
                "program_level": "PG",
                "year_of_study": 1,
                "roll_number": "COM26PG1",
            },
            self.principal_hdr,
        )
        self.assertEqual(p_stu.status_code, 201, p_stu.content)

        p_tch = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "Principal Teacher",
                "email": "prn.tch@example.com",
                "phone": "+919847020002",
                "department": "Commerce",
            },
            self.principal_hdr,
        )
        self.assertEqual(p_tch.status_code, 201, p_tch.content)

        p_hod = self._post_account(
            {
                "account_type": "staff",
                "designation": "hod",
                "full_name": "Principal HOD",
                "email": "prn.hod@example.com",
                "phone": "+919847020003",
                "department": "Commerce",
            },
            self.principal_hdr,
        )
        self.assertEqual(p_hod.status_code, 201, p_hod.content)
        self.assertEqual(p_hod.json()["user"]["base_role"], "hod")

        # Principal CAN create student, teacher, hod, AND principal accounts
        p_prn = self._post_account(
            {
                "account_type": "staff",
                "designation": "principal",
                "full_name": "Principal Created Principal",
                "email": "prn.prn@example.com",
                "phone": "+919847020004",
            },
            self.principal_hdr,
        )
        self.assertEqual(p_prn.status_code, 201, p_prn.content)
        self.assertEqual(p_prn.json()["user"]["base_role"], "principal")

        # Principal CANNOT create admin or super_admin
        for desig in ("admin", "super_admin"):
            res = self._post_account(
                {
                    "account_type": "staff",
                    "designation": desig,
                    "full_name": f"Prn Blocked {desig}",
                    "email": f"prn.blocked.{desig}@example.com",
                    "phone": "+919847020009",
                },
                self.principal_hdr,
            )
            self.assertEqual(res.status_code, 403, f"Principal->{desig}: {res.content}")

        # Admin CAN create student, teacher, hod, principal in any dept (principal dept optional)
        for idx, (acct_type, desig, dept, extra) in enumerate(
            [
                ("student", None, "Commerce", {"program_level": "UG", "year_of_study": 4, "roll_number": "ADM26S1"}),
                ("staff", "teacher", "Commerce", {"staff_id": "ADM-TCH-1"}),
                ("staff", "hod", "Physics", {"staff_id": "ADM-HOD-1"}),
                ("staff", "principal", None, {"staff_id": "ADM-PRN-1"}),
            ]
        ):
            payload = {
                "account_type": acct_type,
                "full_name": f"Admin Created {idx}",
                "email": f"adm.created.{idx}@example.com",
                "phone": "+919847030001",
                **extra,
            }
            if desig:
                payload["designation"] = desig
            if dept:
                payload["department"] = dept
            res = self._post_account(payload, self.admin_hdr)
            self.assertEqual(res.status_code, 201, f"Admin->{acct_type}/{desig}: {res.content}")

        # Admin cannot create another admin via provisioning API
        blocked_admin = self._post_account(
            {
                "account_type": "staff",
                "designation": "admin",
                "full_name": "Blocked Admin",
                "email": "adm.blocked@example.com",
                "phone": "+919847030099",
            },
            self.admin_hdr,
        )
        self.assertEqual(blocked_admin.status_code, 403, blocked_admin.content)

        # Principal can create a user and attach an existing role <= Principal (e.g. Teacher-in-Charge)
        coord_role = Role.objects.get(slug="community_coordinator")
        p_with_role = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "Principal Teacher With TIC",
                "email": "prn.tic@example.com",
                "phone": "+919847020015",
                "department": "Commerce",
                "role_id": str(coord_role.id),
                "role_scope_id": str(self.commerce.id),
            },
            self.principal_hdr,
        )
        self.assertEqual(p_with_role.status_code, 201, p_with_role.content)
        prn_tic_slugs = {r["role_slug"] for r in p_with_role.json()["user"]["roles"]}
        self.assertIn("teacher", prn_tic_slugs)
        self.assertIn("community_coordinator", prn_tic_slugs)

        # Principal cannot attach Admin role during account creation
        admin_role = Role.objects.get(slug="admin")
        p_blocked_role = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "Principal Blocked Admin Role",
                "email": "prn.badrole@example.com",
                "phone": "+919847020016",
                "department": "Commerce",
                "role_id": str(admin_role.id),
            },
            self.principal_hdr,
        )
        self.assertEqual(p_blocked_role.status_code, 403, p_blocked_role.content)

        # HOD can attach HOD role in own dept (BCA) during account creation
        hod_role = Role.objects.get(slug="hod")
        h_with_hod_role = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "HOD With HOD Role",
                "email": "hod.withhodrole@example.com",
                "phone": "+919847020017",
                "department": "BCA",
                "role_id": str(hod_role.id),
                "role_scope_id": str(self.bca.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(h_with_hod_role.status_code, 201, h_with_hod_role.content)
        self.assertIn(
            "hod",
            {r["role_slug"] for r in h_with_hod_role.json()["user"]["roles"]},
        )

        # HOD cannot attach HOD role scoped to another department (Commerce)
        h_blocked_other_dept = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "HOD Blocked Other Dept HOD Role",
                "email": "hod.badrole.otherdept@example.com",
                "phone": "+919847020018",
                "department": "BCA",
                "role_id": str(hod_role.id),
                "role_scope_id": str(self.commerce.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(h_blocked_other_dept.status_code, 403, h_blocked_other_dept.content)

        # HOD cannot attach principal role during account creation
        principal_role = Role.objects.get(slug="principal")
        h_blocked_principal_role = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "HOD Blocked Principal Role",
                "email": "hod.badrole.prn@example.com",
                "phone": "+919847020019",
                "department": "BCA",
                "role_id": str(principal_role.id),
            },
            self.hod_hdr,
        )
        self.assertEqual(h_blocked_principal_role.status_code, 403, h_blocked_principal_role.content)

    def test_bulk_csv_import_partial_failures_and_tier_scoping(self):
        # 1. HOD bulk import with UTF-8 BOM + mixed valid & invalid rows
        hod_csv = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
                "CSV BCA Student,csv.bca.stu@example.com,+919847040001,student,,BCA,UG,2nd,CSVBCA01,,",
                "CSV BCA Teacher,csv.bca.tch@example.com,+919847040002,staff,teacher,BCA,,,,CSVEMP01,StrongCsv@1",
                "CSV Dup Email,hier.student.bca@example.com,+919847040003,student,,BCA,UG,1,CSVBCA02,,",
                "CSV Out Dept,csv.com.stu@example.com,+919847040004,student,,Commerce,UG,1,CSVCOM01,,",
                "CSV Allowed HOD,csv.hod@example.com,+919847040005,staff,hod,BCA,,,,CSVHOD01,",
                "CSV Missing Roll,csv.noroll@example.com,+919847040006,student,,BCA,UG,1,,,",
                "CSV Disallowed Principal,csv.prn@example.com,+919847040007,staff,principal,BCA,,,,CSVPRN01,",
                "CSV Disallowed Admin,csv.adm@example.com,+919847040008,staff,admin,BCA,,,,CSVADM01,",
            ]
        )
        hod_res = self._upload_csv(hod_csv, self.hod_hdr, bom=True)
        self.assertEqual(hod_res.status_code, 200, hod_res.content)
        report = hod_res.json()
        self.assertEqual(report["total_rows"], 8)
        self.assertEqual(report["created_count"], 3)
        self.assertEqual(report["failed_count"], 5)

        by_row = {r["row_number"]: r for r in report["results"]}
        self.assertEqual(by_row[2]["status"], "created")
        self.assertTrue(by_row[2]["generated_password"])
        self._auth_header("csv.bca.stu@example.com", by_row[2]["generated_password"])

        self.assertEqual(by_row[3]["status"], "created")
        self.assertIsNone(by_row[3]["generated_password"])
        self._auth_header("csv.bca.tch@example.com", "StrongCsv@1")

        self.assertEqual(by_row[4]["status"], "failed")
        self.assertIn("already exists", by_row[4]["reason"].lower())
        self.assertEqual(by_row[5]["status"], "failed")
        self.assertIn("own department", by_row[5]["reason"].lower())
        self.assertEqual(by_row[6]["status"], "created")
        self.assertEqual(by_row[6]["role"], "hod")
        self.assertEqual(by_row[7]["status"], "failed")
        self.assertIn("roll number", by_row[7]["reason"].lower())
        self.assertEqual(by_row[8]["status"], "failed")
        self.assertIn("principal", by_row[8]["reason"].lower())
        self.assertEqual(by_row[9]["status"], "failed")
        self.assertIn("admin", by_row[9]["reason"].lower())

        # 2. Principal bulk import creates student/teacher/hod/principal across depts, rejects admin
        prn_csv = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
                "PRN CSV HOD,prn.csv.hod@example.com,+919847050001,staff,hod,Commerce,,,,PRNHOD1,",
                "PRN CSV Principal,prn.csv.prn@example.com,+919847050002,staff,principal,,,,,PRNPRN1,",
                "PRN CSV Admin,prn.csv.adm@example.com,+919847050003,staff,admin,,,,,PRNADM1,",
            ]
        )
        prn_res = self._upload_csv(prn_csv, self.principal_hdr)
        self.assertEqual(prn_res.status_code, 200, prn_res.content)
        prn_report = prn_res.json()
        self.assertEqual(prn_report["created_count"], 2)
        self.assertEqual(prn_report["failed_count"], 1)
        self.assertEqual(prn_report["results"][0]["status"], "created")
        self.assertEqual(prn_report["results"][1]["status"], "created")
        self.assertEqual(prn_report["results"][2]["status"], "failed")

        # 3. Admin bulk import creates principal, rejects admin
        adm_csv = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
                "ADM CSV Principal,adm.csv.prn@example.com,+919847060001,staff,principal,,,,,ADMPRN1,",
                "ADM CSV Admin,adm.csv.adm@example.com,+919847060002,staff,admin,,,,,ADMADM1,",
            ]
        )
        adm_res = self._upload_csv(adm_csv, self.admin_hdr)
        self.assertEqual(adm_res.status_code, 200, adm_res.content)
        adm_report = adm_res.json()
        self.assertEqual(adm_report["created_count"], 1)
        self.assertEqual(adm_report["failed_count"], 1)
        self.assertEqual(adm_report["results"][0]["status"], "created")
        self.assertEqual(adm_report["results"][1]["status"], "failed")

    def test_duplicate_short_numeric_roll_number_allowed_across_depts_and_years(self):
        # Single account creation: same roll_number "7" across different departments and years
        for idx, (dept, year) in enumerate([("BCA", 1), ("Commerce", 1), ("BCA", 2)]):
            res = self._post_account(
                {
                    "account_type": "student",
                    "full_name": f"Roll Seven {idx}",
                    "email": f"roll7.{idx}@example.com",
                    "phone": f"+91984707000{idx}",
                    "program_level": "UG",
                    "department": dept,
                    "year_of_study": year,
                    "roll_number": "7",
                },
                self.admin_hdr,
            )
            self.assertEqual(res.status_code, 201, f"case {idx}: {res.content}")
            self.assertEqual(res.json()["user"]["roll_number"], "7")

        # Bulk CSV import: two students in different departments/years both with roll_number "12"
        dup_csv = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
                "CSV Roll Twelve BCA,csv.r12.bca@example.com,+919847071001,student,,BCA,UG,1,12,,",
                "CSV Roll Twelve COM,csv.r12.com@example.com,+919847071002,student,,Commerce,PG,2,12,,",
            ]
        )
        csv_res = self._upload_csv(dup_csv, self.admin_hdr)
        self.assertEqual(csv_res.status_code, 200, csv_res.content)
        report = csv_res.json()
        self.assertEqual(report["created_count"], 2, report)
        self.assertEqual(report["failed_count"], 0, report)
        self.assertEqual(Profile.objects.get(email="csv.r12.bca@example.com").roll_number, "12")
        self.assertEqual(Profile.objects.get(email="csv.r12.com@example.com").roll_number, "12")

        # Profile self-update: updating an existing student to roll_number "7" succeeds (no 409)
        upd = self.client.patch(
            "/api/auth/me",
            data=json.dumps({"roll_number": "7"}),
            content_type="application/json",
            **self.student_hdr,
        )
        self.assertEqual(upd.status_code, 200, upd.content)
        self.assertEqual(upd.json()["roll_number"], "7")

    def test_hod_forged_http_payloads_blocked_across_single_bulk_and_role_scope(self):
        coord_role = Role.objects.get(slug="community_coordinator")
        lead_role = Role.objects.get(slug="community_lead")

        # 1. Single create: forged department_id belonging to another department -> 403
        res_other_dept = self._post_account(
            {
                "account_type": "student",
                "full_name": "Forged Other Dept",
                "email": "forged.otherdept@example.com",
                "phone": "+919847080001",
                "department_id": str(self.commerce.id),
                "program_level": "UG",
                "year_of_study": 1,
                "roll_number": "FRG001",
            },
            self.hod_hdr,
        )
        self.assertEqual(res_other_dept.status_code, 403, res_other_dept.content)
        self.assertFalse(Profile.objects.filter(email="forged.otherdept@example.com").exists())

        # 2. Single create: explicit department_id: null (student & staff) -> 403
        res_null_stu = self._post_account(
            {
                "account_type": "student",
                "full_name": "Forged Null Student",
                "email": "forged.null.stu@example.com",
                "phone": "+919847080002",
                "department_id": None,
                "program_level": "UG",
                "year_of_study": 1,
                "roll_number": "FRG002",
            },
            self.hod_hdr,
        )
        self.assertEqual(res_null_stu.status_code, 403, res_null_stu.content)
        self.assertFalse(Profile.objects.filter(email="forged.null.stu@example.com").exists())

        res_null_staff = self._post_account(
            {
                "account_type": "staff",
                "designation": "teacher",
                "full_name": "Forged Null Teacher",
                "email": "forged.null.tch@example.com",
                "phone": "+919847080003",
                "department_id": None,
            },
            self.hod_hdr,
        )
        self.assertEqual(res_null_staff.status_code, 403, res_null_staff.content)
        self.assertFalse(Profile.objects.filter(email="forged.null.tch@example.com").exists())

        # 3. Single create: conflicting own department_id + other department name -> 403
        res_conflict = self._post_account(
            {
                "account_type": "student",
                "full_name": "Forged Conflict Dept",
                "email": "forged.conflict@example.com",
                "phone": "+919847080004",
                "department_id": str(self.bca.id),
                "department": "Commerce",
                "program_level": "UG",
                "year_of_study": 1,
                "roll_number": "FRG004",
            },
            self.hod_hdr,
        )
        self.assertEqual(res_conflict.status_code, 403, res_conflict.content)
        self.assertFalse(Profile.objects.filter(email="forged.conflict@example.com").exists())

        # 4. Bulk CSV import: rows targeting another dept by name, by UUID, or department_id=null -> all rejected
        forged_csv = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,department_id,program,year,roll_number,staff_id,password",
                "CSV Forged Name,forged.csv.name@example.com,+919847080011,student,,Commerce,,UG,1,FRGC01,,",
                f"CSV Forged UUID,forged.csv.uuid@example.com,+919847080012,student,,,{self.commerce.id},UG,1,FRGC02,,",
                "CSV Forged Null,forged.csv.null@example.com,+919847080013,student,,,null,UG,1,FRGC03,,",
            ]
        )
        csv_res = self._upload_csv(forged_csv, self.hod_hdr)
        self.assertEqual(csv_res.status_code, 200, csv_res.content)
        csv_report = csv_res.json()
        self.assertEqual(csv_report["total_rows"], 3)
        self.assertEqual(csv_report["created_count"], 0)
        self.assertEqual(csv_report["failed_count"], 3)
        for email in (
            "forged.csv.name@example.com",
            "forged.csv.uuid@example.com",
            "forged.csv.null@example.com",
        ):
            self.assertFalse(Profile.objects.filter(email=email).exists(), email)

        # 5. Single create: another department's role_scope_id WITH and WITHOUT role_id -> 403
        for idx, extra in enumerate(
            [
                {"role_id": str(coord_role.id), "role_scope_id": str(self.commerce.id)},
                {"role_id": str(lead_role.id), "role_scope_id": str(self.commerce.id)},
                {"role_scope_id": str(self.commerce.id)},
            ]
        ):
            email = f"forged.scope.{idx}@example.com"
            res_scope = self._post_account(
                {
                    "account_type": "staff",
                    "designation": "teacher",
                    "full_name": f"Forged Role Scope {idx}",
                    "email": email,
                    "phone": f"+91984708002{idx}",
                    "department_id": str(self.bca.id),
                    **extra,
                },
                self.hod_hdr,
            )
            self.assertEqual(res_scope.status_code, 403, f"case {idx}: {res_scope.content}")
            self.assertFalse(Profile.objects.filter(email=email).exists(), email)

        # 6. Single create & CSV: principal and admin blocked -> 403 / failed
        for role_slug in ("principal", "admin"):
            email = f"forged.priv.{role_slug}@example.com"
            res_priv = self._post_account(
                {
                    "account_type": "staff",
                    "designation": role_slug,
                    "full_name": f"Forged {role_slug}",
                    "email": email,
                    "phone": "+919847080030",
                    "department_id": str(self.bca.id),
                },
                self.hod_hdr,
            )
            self.assertEqual(res_priv.status_code, 403, res_priv.content)
            self.assertFalse(Profile.objects.filter(email=email).exists(), email)

        priv_csv = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
                "CSV Forged Principal,forged.csv.prn@example.com,+919847080031,staff,principal,BCA,,,,FRGPRN1,",
                "CSV Forged Admin,forged.csv.adm@example.com,+919847080032,staff,admin,BCA,,,,FRGADM1,",
            ]
        )
        priv_csv_res = self._upload_csv(priv_csv, self.hod_hdr)
        self.assertEqual(priv_csv_res.status_code, 200, priv_csv_res.content)
        self.assertEqual(priv_csv_res.json()["created_count"], 0)
        self.assertEqual(priv_csv_res.json()["failed_count"], 2)
        self.assertFalse(Profile.objects.filter(email="forged.csv.prn@example.com").exists())
        self.assertFalse(Profile.objects.filter(email="forged.csv.adm@example.com").exists())

        # 7. Positive case: omitting department_id and department auto-assigns HOD's own department
        res_omitted = self._post_account(
            {
                "account_type": "student",
                "full_name": "Omitted Dept Student",
                "email": "hod.omitted.dept@example.com",
                "phone": "+919847080040",
                "program_level": "UG",
                "year_of_study": 2,
                "roll_number": "OMT001",
            },
            self.hod_hdr,
        )
        self.assertEqual(res_omitted.status_code, 201, res_omitted.content)
        self.assertEqual(res_omitted.json()["user"]["department_id"], str(self.bca.id))


class NotificationTests(TestCase):
    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )

        self.hod_bca = Profile.objects.create_user(
            email="notif.hod@example.com",
            password="StrongPassword123!",
            full_name="BCA HOD",
            base_role=BaseRole.HOD,
        )
        hod_role = Role.objects.get(slug="hod")
        UserRole.objects.create(
            user=self.hod_bca,
            role=hod_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )

        self.teacher = Profile.objects.create_user(
            email="notif.teacher@example.com",
            password="StrongPassword123!",
            full_name="Faculty Creator",
            base_role=BaseRole.TEACHER,
        )
        self.other_user = Profile.objects.create_user(
            email="notif.other@example.com",
            password="StrongPassword123!",
            full_name="Other User",
            base_role=BaseRole.STUDENT,
        )

        now = timezone.now()
        self.pending_event = Event.objects.create(
            slug="notif-tech-talk",
            title="Tech Talk",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=2),
            community=self.bca,
            status=EventStatus.PENDING_APPROVAL,
            approver=self.hod_bca,
            created_by=self.teacher,
        )

    def _auth_header(self, email: str, password: str = "StrongPassword123!") -> dict[str, str]:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return {"HTTP_AUTHORIZATION": f"Bearer {res.json()['access']}"}

    def test_event_approval_creates_notification(self):
        hod_hdr = self._auth_header(self.hod_bca.email)
        teacher_hdr = self._auth_header(self.teacher.email)

        res = self.client.post(
            f"/api/events/{self.pending_event.id}/status",
            data=json.dumps({"action": "approve"}),
            content_type="application/json",
            **hod_hdr,
        )
        self.assertEqual(res.status_code, 200, res.content)

        notif = Notification.objects.get(recipient=self.teacher)
        self.assertEqual(notif.kind, NotificationKind.EVENT_APPROVED)
        self.assertEqual(notif.title, "Event Approved")
        self.assertFalse(notif.is_read)
        self.assertEqual(notif.link, f"/manage/{self.pending_event.slug}")
        self.assertIn("Tech Talk", notif.message)

        list_res = self.client.get("/api/notifications", **teacher_hdr)
        self.assertEqual(list_res.status_code, 200, list_res.content)
        body = list_res.json()
        self.assertEqual(body["unread_count"], 1)
        self.assertEqual(len(body["items"]), 1)
        self.assertEqual(body["items"][0]["id"], str(notif.id))
        self.assertEqual(body["items"][0]["kind"], "event_approved")

    def test_event_rejection_creates_notification_with_and_without_reason(self):
        hod_hdr = self._auth_header(self.hod_bca.email)

        # Rejection WITH reason
        res = self.client.post(
            f"/api/events/{self.pending_event.id}/status",
            data=json.dumps(
                {"action": "reject", "approval_notes": "Clarify venue capacity."}
            ),
            content_type="application/json",
            **hod_hdr,
        )
        self.assertEqual(res.status_code, 200, res.content)

        notif_with_reason = Notification.objects.get(recipient=self.teacher)
        self.assertEqual(notif_with_reason.kind, NotificationKind.EVENT_REJECTED)
        self.assertEqual(notif_with_reason.title, "Event Rejected")
        self.assertFalse(notif_with_reason.is_read)
        self.assertEqual(notif_with_reason.link, f"/manage/{self.pending_event.slug}")
        self.assertIn("Clarify venue capacity.", notif_with_reason.message)

        # Rejection WITHOUT reason (move back to pending_approval first)
        self.pending_event.status = EventStatus.PENDING_APPROVAL
        self.pending_event.save(update_fields=["status"])
        res2 = self.client.post(
            f"/api/events/{self.pending_event.id}/status",
            data=json.dumps({"action": "reject", "approval_notes": ""}),
            content_type="application/json",
            **hod_hdr,
        )
        self.assertEqual(res2.status_code, 200, res2.content)
        self.assertEqual(
            Notification.objects.filter(
                recipient=self.teacher,
                kind=NotificationKind.EVENT_REJECTED,
            ).count(),
            2,
        )
        latest = Notification.objects.filter(recipient=self.teacher).order_by("-created_at").first()
        self.assertIsNotNone(latest)
        self.assertIn("Tech Talk", latest.message)
        self.assertEqual(latest.link, f"/manage/{self.pending_event.slug}")

    def test_mark_notifications_read_and_recipient_ownership(self):
        unauth = self.client.get("/api/notifications")
        self.assertEqual(unauth.status_code, 401)

        n1 = Notification.objects.create(
            recipient=self.teacher,
            title="First",
            message="First message",
            kind=NotificationKind.GENERAL,
            link="/dashboard",
        )
        n2 = Notification.objects.create(
            recipient=self.teacher,
            title="Second",
            message="Second message",
            kind=NotificationKind.EVENT_APPROVED,
            link="/manage/notif-tech-talk",
        )
        other_notif = Notification.objects.create(
            recipient=self.other_user,
            title="Other",
            message="Other user message",
            kind=NotificationKind.GENERAL,
            link="/dashboard",
        )

        teacher_hdr = self._auth_header(self.teacher.email)
        other_hdr = self._auth_header(self.other_user.email)

        # Other user cannot mark teacher's notification as read
        forbidden_res = self.client.post(
            f"/api/notifications/{n1.id}/read",
            **other_hdr,
        )
        self.assertEqual(forbidden_res.status_code, 404)
        n1.refresh_from_db()
        self.assertFalse(n1.is_read)

        # Owner marks one notification as read
        read_res = self.client.post(
            f"/api/notifications/{n1.id}/read",
            **teacher_hdr,
        )
        self.assertEqual(read_res.status_code, 200, read_res.content)
        self.assertTrue(read_res.json()["is_read"])

        list_after_one = self.client.get("/api/notifications", **teacher_hdr).json()
        self.assertEqual(list_after_one["unread_count"], 1)

        # Owner marks all remaining as read
        read_all_res = self.client.post("/api/notifications/read-all", **teacher_hdr)
        self.assertEqual(read_all_res.status_code, 200, read_all_res.content)
        self.assertEqual(read_all_res.json()["marked_count"], 1)
        self.assertEqual(read_all_res.json()["unread_count"], 0)

        n1.refresh_from_db()
        n2.refresh_from_db()
        other_notif.refresh_from_db()
        self.assertTrue(n1.is_read)
        self.assertTrue(n2.is_read)
        self.assertFalse(other_notif.is_read)

    def test_notifications_24h_filter_and_prune_command(self):
        from io import StringIO
        from django.core.management import call_command

        now = timezone.now()
        old_unread = Notification.objects.create(
            recipient=self.teacher,
            title="Old Unread",
            message="Still unread after 40 days",
            kind=NotificationKind.GENERAL,
            is_read=False,
        )
        recent_read = Notification.objects.create(
            recipient=self.teacher,
            title="Recent Read",
            message="Read within last 24h",
            kind=NotificationKind.GENERAL,
            is_read=True,
        )
        old_read_2d = Notification.objects.create(
            recipient=self.teacher,
            title="Read 2 Days Ago",
            message="Hidden from GET, kept by 30-day prune",
            kind=NotificationKind.GENERAL,
            is_read=True,
        )
        old_read_31d = Notification.objects.create(
            recipient=self.teacher,
            title="Read 31 Days Ago",
            message="Hidden from GET, deleted by 30-day prune",
            kind=NotificationKind.GENERAL,
            is_read=True,
        )

        Notification.objects.filter(pk=old_unread.pk).update(created_at=now - timedelta(days=40))
        Notification.objects.filter(pk=recent_read.pk).update(created_at=now - timedelta(hours=12))
        Notification.objects.filter(pk=old_read_2d.pk).update(created_at=now - timedelta(days=2))
        Notification.objects.filter(pk=old_read_31d.pk).update(created_at=now - timedelta(days=31))

        teacher_hdr = self._auth_header(self.teacher.email)
        res = self.client.get("/api/notifications", **teacher_hdr)
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        returned_ids = {item["id"] for item in body["items"]}
        self.assertEqual(returned_ids, {str(old_unread.id), str(recent_read.id)})
        self.assertEqual(body["unread_count"], 1)

        # Default 30-day retention deletes only read items older than 30 days
        call_command("prune_notifications", stdout=StringIO())
        remaining_ids = set(Notification.objects.values_list("id", flat=True))
        self.assertEqual(remaining_ids, {old_unread.id, recent_read.id, old_read_2d.id})

        # Custom --days=1 deletes the 2-day-old read item while preserving unread & recent read
        call_command("prune_notifications", days=1, stdout=StringIO())
        remaining_ids = set(Notification.objects.values_list("id", flat=True))
        self.assertEqual(remaining_ids, {old_unread.id, recent_read.id})


class CommunityUniquenessTests(TestCase):
    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.admin = Profile.objects.create_superuser(
            email="comm.admin@example.com",
            password="StrongPassword123!",
            full_name="Comm Admin",
        )
        login_res = self.client.post(
            "/api/auth/login",
            data=json.dumps(
                {"email": self.admin.email, "password": "StrongPassword123!"}
            ),
            content_type="application/json",
        )
        self.assertEqual(login_res.status_code, 200, login_res.content)
        self.admin_hdr = {"HTTP_AUTHORIZATION": f"Bearer {login_res.json()['access']}"}
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.tech_club = Community.objects.create(
            name="Tech Club",
            slug="tech-club",
            kind=CommunityKind.CLUB,
        )

    def test_duplicate_name_case_insensitive_on_create(self):
        res = self.client.post(
            "/api/communities/",
            data=json.dumps(
                {
                    "name": "  bca  ",
                    "slug": "bca-alt",
                    "kind": "department",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 409, res.content)
        self.assertIn("name", res.json()["detail"].lower())

    def test_duplicate_explicit_slug_case_insensitive_on_create(self):
        res = self.client.post(
            "/api/communities/",
            data=json.dumps(
                {
                    "name": "Computer Apps Unique",
                    "slug": "BCA",
                    "kind": "department",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 409, res.content)
        self.assertIn("slug", res.json()["detail"].lower())

    def test_duplicate_auto_generated_slug_on_create(self):
        res = self.client.post(
            "/api/communities/",
            data=json.dumps(
                {
                    "name": "Tech-Club",
                    "slug": "",
                    "kind": "club",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 409, res.content)
        self.assertIn("slug", res.json()["detail"].lower())

    def test_duplicate_name_and_slug_on_edit(self):
        dup_name = self.client.patch(
            f"/api/communities/{self.tech_club.id}",
            data=json.dumps({"name": "  BCA  "}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(dup_name.status_code, 409, dup_name.content)
        self.assertIn("name", dup_name.json()["detail"].lower())

        dup_slug = self.client.patch(
            f"/api/communities/{self.tech_club.id}",
            data=json.dumps({"slug": "BCA"}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(dup_slug.status_code, 409, dup_slug.content)
        self.assertIn("slug", dup_slug.json()["detail"].lower())

        dup_auto_slug = self.client.patch(
            f"/api/communities/{self.tech_club.id}",
            data=json.dumps({"name": "B C A", "slug": ""}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(dup_auto_slug.status_code, 200, dup_auto_slug.content)

        dup_auto_slug_conflict = self.client.patch(
            f"/api/communities/{self.tech_club.id}",
            data=json.dumps({"name": "BCA!", "slug": ""}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(dup_auto_slug_conflict.status_code, 409, dup_auto_slug_conflict.content)
        # Either name or slug conflict is expected for "BCA!"
        self.assertTrue(
            "name" in dup_auto_slug_conflict.json()["detail"].lower()
            or "slug" in dup_auto_slug_conflict.json()["detail"].lower()
        )

        # Distinct name whose auto-generated slug matches existing "b-c-a"
        other = Community.objects.create(
            name="Robotics Club",
            slug="robotics-club",
            kind=CommunityKind.CLUB,
        )
        dup_blank_slug = self.client.patch(
            f"/api/communities/{other.id}",
            data=json.dumps({"name": "B-C-A", "slug": ""}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(dup_blank_slug.status_code, 409, dup_blank_slug.content)
        self.assertIn("slug", dup_blank_slug.json()["detail"].lower())

    def test_edit_without_self_conflict(self):
        res = self.client.patch(
            f"/api/communities/{self.bca.id}",
            data=json.dumps(
                {
                    "name": "bca",
                    "slug": "BCA",
                    "description": "Updated department description",
                    "is_active": True,
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["name"], "bca")
        self.assertEqual(body["slug"], "bca")
        self.assertEqual(body["description"], "Updated department description")


class CommunityDeletionTests(TestCase):
    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.dept = Community.objects.create(
            name="Disposable Department",
            slug="disposable-department",
            kind=CommunityKind.DEPARTMENT,
        )
        self.club = Community.objects.create(
            name="Disposable Club",
            slug="disposable-club",
            kind=CommunityKind.CLUB,
        )
        self.teacher_role = Role.objects.get(slug="teacher")
        self.hod_role = Role.objects.get(slug="hod")
        self.principal_role = Role.objects.get(slug="principal")
        self.student_role = Role.objects.get(slug="student")

        self.admin = Profile.objects.create_superuser(
            email="comm.del.admin@example.com",
            password="StrongPassword123!",
            full_name="Comm Delete Admin",
        )
        self.principal = Profile.objects.create_user(
            email="comm.del.principal@example.com",
            password="StrongPassword123!",
            full_name="Comm Delete Principal",
            account_type="staff",
            designation="principal",
            base_role=BaseRole.PRINCIPAL,
        )
        UserRole.objects.create(
            user=self.principal,
            role=self.principal_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.hod = Profile.objects.create_user(
            email="comm.del.hod@example.com",
            password="StrongPassword123!",
            full_name="Comm Delete HOD",
            account_type="staff",
            designation="hod",
            base_role=BaseRole.HOD,
            department=self.dept,
        )
        self.hod_scoped_role = UserRole.objects.create(
            user=self.hod,
            role=self.hod_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.dept.id,
        )
        self.hod_global_role = UserRole.objects.create(
            user=self.hod,
            role=self.student_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.teacher = Profile.objects.create_user(
            email="comm.del.teacher@example.com",
            password="StrongPassword123!",
            full_name="Comm Delete Teacher",
            account_type="staff",
            designation="teacher",
            base_role=BaseRole.TEACHER,
            department=self.dept,
        )
        self.student = Profile.objects.create_user(
            email="comm.del.student@example.com",
            password="StrongPassword123!",
            full_name="Comm Delete Student",
            base_role=BaseRole.STUDENT,
            department=self.dept,
        )
        self.teacher_scoped_role = UserRole.objects.create(
            user=self.teacher,
            role=self.teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.dept.id,
        )

        self.admin_hdr = self._auth_header("comm.del.admin@example.com")
        self.principal_hdr = self._auth_header("comm.del.principal@example.com")
        self.hod_hdr = self._auth_header("comm.del.hod@example.com")
        self.teacher_hdr = self._auth_header("comm.del.teacher@example.com")
        self.student_hdr = self._auth_header("comm.del.student@example.com")

    def _auth_header(self, email: str, password: str = "StrongPassword123!") -> dict[str, str]:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return {"HTTP_AUTHORIZATION": f"Bearer {res.json()['access']}"}

    def test_delete_community_auth_and_permissions(self):
        unauth = self.client.delete(f"/api/communities/{self.club.id}")
        self.assertEqual(unauth.status_code, 401, unauth.content)

        for hdr in (self.student_hdr, self.teacher_hdr, self.hod_hdr):
            forbidden = self.client.delete(f"/api/communities/{self.club.id}", **hdr)
            self.assertEqual(forbidden.status_code, 403, forbidden.content)
            self.assertTrue(Community.objects.filter(id=self.club.id).exists())

        missing = self.client.delete(
            f"/api/communities/{uuid.uuid4()}",
            **self.admin_hdr,
        )
        self.assertEqual(missing.status_code, 404, missing.content)

    def test_admin_and_principal_can_delete_community_and_cleanup_links(self):
        # Admin deletes department with linked profiles and community-scoped role assignments
        res = self.client.delete(
            f"/api/communities/{self.dept.id}",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertFalse(Community.objects.filter(id=self.dept.id).exists())

        # Linked profiles survive with cleared department FK and denormalized name
        for profile in (self.hod, self.teacher, self.student):
            profile.refresh_from_db()
            self.assertIsNone(profile.department_id)
            self.assertEqual(profile.department_name, "")

        # Community-scoped roles for deleted department are removed; global role remains
        self.assertFalse(UserRole.objects.filter(id=self.hod_scoped_role.id).exists())
        self.assertFalse(UserRole.objects.filter(id=self.teacher_scoped_role.id).exists())
        self.assertTrue(UserRole.objects.filter(id=self.hod_global_role.id).exists())

        # Audit log recorded
        self.assertTrue(
            AuditLog.objects.filter(
                action="community.delete",
                target_type="community",
                target_id=str(self.dept.id),
                target_label="Disposable Department",
            ).exists()
        )

        # Public list no longer includes deleted community
        list_res = self.client.get("/api/communities/?active_only=false")
        self.assertEqual(list_res.status_code, 200, list_res.content)
        listed_ids = {c["id"] for c in list_res.json()}
        self.assertNotIn(str(self.dept.id), listed_ids)

        # Principal no longer holds communities.manage by default (read-only directory only)
        club_res = self.client.delete(
            f"/api/communities/{self.club.id}",
            **self.principal_hdr,
        )
        self.assertEqual(club_res.status_code, 403, club_res.content)
        self.assertTrue(Community.objects.filter(id=self.club.id).exists())

        # Admin can still delete the unlinked club
        admin_club_res = self.client.delete(
            f"/api/communities/{self.club.id}",
            **self.admin_hdr,
        )
        self.assertEqual(admin_club_res.status_code, 200, admin_club_res.content)
        self.assertFalse(Community.objects.filter(id=self.club.id).exists())

    def test_delete_community_with_linked_events_returns_409_and_preserves_data(self):
        now = timezone.now()
        Event.objects.create(
            slug="protected-community-event",
            title="Protected Community Event",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=2),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            created_by=self.admin,
        )
        res = self.client.delete(
            f"/api/communities/{self.dept.id}",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 409, res.content)
        self.assertIn("event", res.json()["detail"].lower())

        # Everything stays intact
        self.assertTrue(Community.objects.filter(id=self.dept.id).exists())
        self.student.refresh_from_db()
        self.assertEqual(self.student.department_id, self.dept.id)
        self.assertTrue(UserRole.objects.filter(id=self.teacher_scoped_role.id).exists())


class RoleAssignmentAndAccountDeletionTests(TestCase):
    """Tests for single/bulk role edits, unassignments, and safe account deletion."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.bca, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.commerce = Community.objects.get(slug="commerce")
        self.club = Community.objects.create(
            name="Tech Club Delete Test",
            slug="tech-club-delete-test",
            kind=CommunityKind.CLUB,
        )
        self.teacher_role = Role.objects.get(slug="teacher")
        self.hod_role = Role.objects.get(slug="hod")
        self.principal_role = Role.objects.get(slug="principal")
        self.student_role = Role.objects.get(slug="student")

        self.admin = Profile.objects.create_superuser(
            email="rbac.del.admin@example.com",
            password="StrongPassword123!",
            full_name="RBAC Admin",
        )
        self.principal = Profile.objects.create_user(
            email="rbac.del.principal@example.com",
            password="StrongPassword123!",
            full_name="RBAC Principal",
            account_type="staff",
            designation="principal",
            base_role=BaseRole.PRINCIPAL,
        )
        UserRole.objects.create(
            user=self.principal,
            role=self.principal_role,
            scope_type=ScopeType.GLOBAL,
        )
        self.user_a = Profile.objects.create_user(
            email="rbac.del.a@example.com",
            password="StrongPassword123!",
            full_name="User Alpha",
            account_type="staff",
            designation="teacher",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        self.user_b = Profile.objects.create_user(
            email="rbac.del.b@example.com",
            password="StrongPassword123!",
            full_name="User Beta",
            account_type="staff",
            designation="teacher",
            base_role=BaseRole.TEACHER,
            department=self.commerce,
        )
        self.assign_a = UserRole.objects.create(
            user=self.user_a,
            role=self.teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )
        self.assign_b = UserRole.objects.create(
            user=self.user_b,
            role=self.teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.commerce.id,
        )
        self.admin_hdr = self._auth_header("rbac.del.admin@example.com")
        self.principal_hdr = self._auth_header("rbac.del.principal@example.com")

    def _auth_header(self, email: str, password: str = "StrongPassword123!") -> dict[str, str]:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return {"HTTP_AUTHORIZATION": f"Bearer {res.json()['access']}"}

    def test_unassign_role_removes_assignment_without_deleting_user(self):
        res = self.client.delete(
            f"/api/roles/assignments/{self.assign_a.id}",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertFalse(UserRole.objects.filter(id=self.assign_a.id).exists())
        self.assertTrue(Profile.objects.filter(id=self.user_a.id).exists())
        # User can still authenticate after role unassignment
        self._auth_header(self.user_a.email)

    def test_change_role_assignment_single_and_duplicate_merge(self):
        upd = self.client.patch(
            f"/api/roles/assignments/{self.assign_a.id}",
            data=json.dumps(
                {
                    "role_id": str(self.hod_role.id),
                    "scope_type": "community",
                    "scope_id": str(self.commerce.id),
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(upd.status_code, 200, upd.content)
        body = upd.json()
        self.assertEqual(body["role_slug"], "hod")
        self.assertEqual(body["scope_type"], "community")
        self.assertEqual(body["scope_id"], str(self.commerce.id))
        self.assertEqual(body["community_name"], self.commerce.name)
        self.assertEqual(UserRole.objects.filter(user=self.user_a).count(), 1)

        # Updating into an already-held (role, scope) merges cleanly without 500
        UserRole.objects.create(
            user=self.user_a,
            role=self.student_role,
            scope_type=ScopeType.GLOBAL,
        )
        merge = self.client.patch(
            f"/api/roles/assignments/{self.assign_a.id}",
            data=json.dumps(
                {
                    "role_id": str(self.student_role.id),
                    "scope_type": "global",
                    "scope_id": None,
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(merge.status_code, 200, merge.content)
        self.assertEqual(UserRole.objects.filter(user=self.user_a).count(), 1)

        # Principal (rank 80) CAN assign Principal (80), and CANNOT assign Admin (100)
        allowed_principal = self.client.patch(
            f"/api/roles/assignments/{self.assign_b.id}",
            data=json.dumps(
                {
                    "role_id": str(self.principal_role.id),
                    "scope_type": "global",
                }
            ),
            content_type="application/json",
            **self.principal_hdr,
        )
        self.assertEqual(allowed_principal.status_code, 200, allowed_principal.content)

        admin_role = Role.objects.get(slug="admin")
        denied = self.client.patch(
            f"/api/roles/assignments/{self.assign_b.id}",
            data=json.dumps(
                {
                    "role_id": str(admin_role.id),
                    "scope_type": "global",
                }
            ),
            content_type="application/json",
            **self.principal_hdr,
        )
        self.assertEqual(denied.status_code, 403, denied.content)

    def test_delete_account_reassigns_protected_events_and_blocks_self_delete(self):
        from core.models import AuditLog, Notification

        # Attach protected Event.created_by, Registration, Notification, AuditLog, and club lead ref
        now = timezone.now()
        event = Event.objects.create(
            slug="del-protected-event",
            title="Protected Event",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=2),
            community=self.bca,
            status=EventStatus.PUBLISHED,
            created_by=self.user_a,
        )
        Registration.objects.create(
            event=event,
            student=self.user_a,
            qr_token="EV-DEL-TEST-1",
            status=RegistrationStatus.REGISTERED,
        )
        Notification.objects.create(
            recipient=self.user_a,
            title="Welcome",
            message="Hello",
        )
        audit = AuditLog.objects.create(
            actor=self.user_a,
            action="test.actor_action",
            target_type="event",
            target_id=str(event.id),
        )
        lead_role = Role.objects.get(slug="community_lead")
        UserRole.objects.get_or_create(
            user=self.user_a,
            role=lead_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community=self.club,
        )
        UserRole.objects.get_or_create(
            user=self.user_b,
            role=lead_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community=self.club,
        )

        # Non-admin cannot delete accounts
        self.assertEqual(
            self.client.delete(
                f"/api/accounts/{self.user_a.id}", **self.principal_hdr
            ).status_code,
            403,
        )

        # Admin cannot delete self
        self_res = self.client.delete(
            f"/api/accounts/{self.admin.id}", **self.admin_hdr
        )
        self.assertEqual(self_res.status_code, 400, self_res.content)
        self.assertTrue(Profile.objects.filter(id=self.admin.id).exists())

        # Admin deletes user_a cleanly
        del_res = self.client.delete(
            f"/api/accounts/{self.user_a.id}", **self.admin_hdr
        )
        self.assertEqual(del_res.status_code, 200, del_res.content)
        self.assertFalse(Profile.objects.filter(id=self.user_a.id).exists())
        self.assertFalse(UserRole.objects.filter(user_id=self.user_a.id).exists())
        self.assertFalse(Registration.objects.filter(student_id=self.user_a.id).exists())
        self.assertFalse(Notification.objects.filter(recipient_id=self.user_a.id).exists())

        # Protected event survives and is reassigned to deleting admin
        event.refresh_from_db()
        self.assertEqual(event.created_by_id, self.admin.id)

        # Community lead UserRole assignments cleaned up via CASCADE on user delete
        self.club.refresh_from_db()
        self.assertEqual(self.club.get_lead_user_ids(), [str(self.user_b.id)])

        # Existing AuditLog retained with actor=None, new account.delete log added
        audit.refresh_from_db()
        self.assertIsNone(audit.actor_id)
        self.assertTrue(
            AuditLog.objects.filter(
                action="account.delete", target_id=str(self.user_a.id)
            ).exists()
        )

    def test_bulk_role_change_unassign_and_account_deletion(self):
        # 1. Bulk change role
        chg = self.client.post(
            "/api/roles/assignments/bulk",
            data=json.dumps(
                {
                    "action": "change_role",
                    "assignment_ids": [str(self.assign_a.id), str(self.assign_b.id)],
                    "role_id": str(self.hod_role.id),
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(chg.status_code, 200, chg.content)
        self.assertEqual(chg.json()["succeeded_count"], 2)
        self.assertEqual(chg.json()["failed_count"], 0)
        self.assertEqual(
            UserRole.objects.filter(role=self.hod_role, scope_community_id=self.bca.id).count(),
            2,
        )

        # 2. Bulk unassign (users survive)
        unassign = self.client.post(
            "/api/roles/assignments/bulk",
            data=json.dumps(
                {
                    "action": "unassign",
                    "assignment_ids": [str(self.assign_a.id), str(self.assign_b.id)],
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(unassign.status_code, 200, unassign.content)
        self.assertEqual(unassign.json()["succeeded_count"], 2)
        self.assertEqual(UserRole.objects.filter(user__in=[self.user_a, self.user_b]).count(), 0)
        self.assertTrue(Profile.objects.filter(id=self.user_a.id).exists())
        self.assertTrue(Profile.objects.filter(id=self.user_b.id).exists())

        # 3. Bulk delete denied for non-admin
        self.assertEqual(
            self.client.post(
                "/api/roles/assignments/bulk",
                data=json.dumps(
                    {
                        "action": "delete_accounts",
                        "user_ids": [str(self.user_a.id)],
                    }
                ),
                content_type="application/json",
                **self.principal_hdr,
            ).status_code,
            403,
        )

        # 4. Bulk delete solo self rejected with 400
        self.assertEqual(
            self.client.post(
                "/api/roles/assignments/bulk",
                data=json.dumps(
                    {
                        "action": "delete_accounts",
                        "user_ids": [str(self.admin.id)],
                    }
                ),
                content_type="application/json",
                **self.admin_hdr,
            ).status_code,
            400,
        )

        # 5. Bulk delete mixed (user_a, user_b, admin): deletes user_a & user_b, skips/fails admin
        bulk_del = self.client.post(
            "/api/roles/assignments/bulk",
            data=json.dumps(
                {
                    "action": "delete_accounts",
                    "user_ids": [
                        str(self.user_a.id),
                        str(self.user_b.id),
                        str(self.admin.id),
                    ],
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(bulk_del.status_code, 200, bulk_del.content)
        body = bulk_del.json()
        self.assertEqual(body["succeeded_count"], 2)
        self.assertEqual(body["failed_count"], 1)
        self.assertFalse(Profile.objects.filter(id=self.user_a.id).exists())
        self.assertFalse(Profile.objects.filter(id=self.user_b.id).exists())
        self.assertTrue(Profile.objects.filter(id=self.admin.id).exists())

    def test_list_role_assignments_includes_unassigned_profiles_and_scopes_hod(self):
        unassigned_bca = Profile.objects.create_user(
            email="abdulnihal517@gmail.com",
            password="StrongPassword123!",
            full_name="Abdul Nihal",
            account_type="student",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        unassigned_commerce = Profile.objects.create_user(
            email="unassigned.commerce@example.com",
            password="StrongPassword123!",
            full_name="Commerce Unassigned",
            account_type="student",
            base_role=BaseRole.STUDENT,
            department=self.commerce,
        )
        hod_bca = Profile.objects.create_user(
            email="hod.bca.list@example.com",
            password="StrongPassword123!",
            full_name="BCA HOD",
            account_type="staff",
            designation="hod",
            base_role=BaseRole.HOD,
            department=self.bca,
        )
        UserRole.objects.create(
            user=hod_bca,
            role=self.hod_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )
        # Ensure admin has a global assignment so they are not returned as "No Role"
        UserRole.objects.create(
            user=self.admin,
            role=Role.objects.get(slug="admin"),
            scope_type=ScopeType.GLOBAL,
        )

        # Admin sees all profiles, including unassigned ones with null role fields
        admin_res = self.client.get("/api/roles/assignments", **self.admin_hdr)
        self.assertEqual(admin_res.status_code, 200, admin_res.content)
        rows = admin_res.json()
        nihal_row = next(
            (r for r in rows if r["user_email"] == unassigned_bca.email), None
        )
        self.assertIsNotNone(nihal_row)
        self.assertIsNone(nihal_row["id"])
        self.assertFalse(nihal_row["has_role"])
        self.assertIsNone(nihal_row["role_id"])
        self.assertIsNone(nihal_row["role_slug"])
        self.assertIsNone(nihal_row["role_name"])
        self.assertIsNone(nihal_row["role_rank"])
        self.assertIsNone(nihal_row["scope_type"])
        self.assertEqual(nihal_row["user_department_id"], str(self.bca.id))

        # Filtering by role_id excludes unassigned users
        filtered = self.client.get(
            f"/api/roles/assignments?role_id={self.teacher_role.id}",
            **self.admin_hdr,
        )
        self.assertEqual(filtered.status_code, 200, filtered.content)
        filtered_emails = {r["user_email"] for r in filtered.json()}
        self.assertIn(self.user_a.email, filtered_emails)
        self.assertNotIn(unassigned_bca.email, filtered_emails)

        # HOD sees assigned and unassigned users in BCA only (not Commerce, not Admin)
        hod_hdr = self._auth_header(hod_bca.email)
        hod_res = self.client.get("/api/roles/assignments", **hod_hdr)
        self.assertEqual(hod_res.status_code, 200, hod_res.content)
        hod_emails = {r["user_email"] for r in hod_res.json()}
        self.assertIn(self.user_a.email, hod_emails)
        self.assertIn(unassigned_bca.email, hod_emails)
        self.assertNotIn(unassigned_commerce.email, hod_emails)
        self.assertNotIn(self.user_b.email, hod_emails)
        self.assertNotIn(self.admin.email, hod_emails)

        # Unassigning user_a's only role keeps them visible as No Role
        revoke_res = self.client.delete(
            f"/api/roles/assignments/{self.assign_a.id}",
            **self.admin_hdr,
        )
        self.assertEqual(revoke_res.status_code, 200, revoke_res.content)
        after_revoke = self.client.get("/api/roles/assignments", **self.admin_hdr).json()
        user_a_row = next(
            (r for r in after_revoke if r["user_email"] == self.user_a.email), None
        )
        self.assertIsNotNone(user_a_row)
        self.assertFalse(user_a_row["has_role"])
        self.assertIsNone(user_a_row["role_name"])

        # Bulk change_role works across both assignment_ids and unassigned user_ids
        bulk_assign = self.client.post(
            "/api/roles/assignments/bulk",
            data=json.dumps(
                {
                    "action": "change_role",
                    "assignment_ids": [str(self.assign_b.id)],
                    "user_ids": [str(unassigned_bca.id), str(self.user_a.id)],
                    "role_id": str(self.student_role.id),
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(bulk_assign.status_code, 200, bulk_assign.content)
        bulk_body = bulk_assign.json()
        self.assertEqual(bulk_body["processed_count"], 3)
        self.assertEqual(bulk_body["succeeded_count"], 3)
        self.assertEqual(bulk_body["failed_count"], 0)
        self.assertTrue(
            UserRole.objects.filter(
                user=unassigned_bca, role=self.student_role, scope_community_id=self.bca.id
            ).exists()
        )
        self.assertTrue(
            UserRole.objects.filter(
                user=self.user_a, role=self.student_role, scope_community_id=self.bca.id
            ).exists()
        )

    def test_account_creation_failsafe_single_csv_and_walkin_guest(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        # 1. Single account create guarantees default student role
        single_res = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "full_name": "Failsafe Single",
                    "email": "failsafe.single@example.com",
                    "phone": "+919847001111",
                    "program_level": "UG",
                    "department_id": str(self.bca.id),
                    "year_of_study": 1,
                    "roll_number": "WMO26FS01",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(single_res.status_code, 201, single_res.content)
        single_user = Profile.objects.get(email="failsafe.single@example.com")
        self.assertTrue(
            UserRole.objects.filter(
                user=single_user,
                role=self.student_role,
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).exists()
        )

        # 2. Bulk CSV import guarantees default student role when role column is blank
        csv_content = (
            "full_name,email,phone,department,program,year,roll_number\n"
            "Failsafe CSV,failsafe.csv@example.com,+919847001112,BCA,UG,2,WMO26FS02\n"
        ).encode("utf-8")
        csv_res = self.client.post(
            "/api/accounts/bulk-import",
            data={
                "file": SimpleUploadedFile(
                    "failsafe.csv", csv_content, content_type="text/csv"
                )
            },
            **self.admin_hdr,
        )
        self.assertEqual(csv_res.status_code, 200, csv_res.content)
        self.assertEqual(csv_res.json()["created_count"], 1)
        csv_user = Profile.objects.get(email="failsafe.csv@example.com")
        self.assertTrue(
            UserRole.objects.filter(
                user=csv_user,
                role=self.student_role,
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).exists()
        )

        # 3. Walk-in manual guest creation guarantees default student role
        now = timezone.now()
        event = Event.objects.create(
            slug="failsafe-guest-event",
            title="Failsafe Guest Event",
            start_at=now + timedelta(days=1),
            end_at=now + timedelta(days=1, hours=2),
            community=self.bca,
            status=EventStatus.PUBLISHED,
            created_by=self.admin,
        )
        guest_res = self.client.post(
            f"/api/events/{event.id}/registrations/manual",
            data=json.dumps(
                {
                    "email": "failsafe.guest@example.com",
                    "full_name": "Failsafe Guest",
                    "phone": "+919847001113",
                    "department": "BCA",
                    "program_level": "UG",
                    "year_of_study": 1,
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(guest_res.status_code, 201, guest_res.content)
        guest_user = Profile.objects.get(email="failsafe.guest@example.com")
        self.assertTrue(
            UserRole.objects.filter(
                user=guest_user,
                role=self.student_role,
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).exists()
        )

    def test_backfill_missing_user_roles_command_dry_run_and_idempotent(self):
        from io import StringIO
        from django.core.management import call_command

        missing_student = Profile.objects.create_user(
            email="abdulnihal517@gmail.com",
            password="StrongPassword123!",
            full_name="Abdul Nihal",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        missing_teacher = Profile.objects.create_user(
            email="missing.teacher@example.com",
            password="StrongPassword123!",
            full_name="Missing Teacher",
            account_type="staff",
            designation="teacher",
            base_role=BaseRole.TEACHER,
            department=self.commerce,
        )
        self.assertEqual(UserRole.objects.filter(user=self.admin).count(), 0)
        self.assertEqual(UserRole.objects.filter(user=missing_student).count(), 0)
        self.assertEqual(UserRole.objects.filter(user=missing_teacher).count(), 0)

        # Dry run writes nothing
        dry_out = StringIO()
        call_command("backfill_missing_user_roles", "--dry-run", stdout=dry_out)
        self.assertIn("DRY RUN", dry_out.getvalue())
        self.assertEqual(UserRole.objects.filter(user=missing_student).count(), 0)
        self.assertEqual(UserRole.objects.filter(user=missing_teacher).count(), 0)
        self.assertEqual(UserRole.objects.filter(user=self.admin).count(), 0)

        # Real run assigns default roles based on profile metadata
        run_out = StringIO()
        call_command("backfill_missing_user_roles", stdout=run_out)
        self.assertTrue(
            UserRole.objects.filter(
                user=self.admin,
                role__slug="admin",
                scope_type=ScopeType.GLOBAL,
                scope_community_id=None,
            ).exists()
        )
        self.assertTrue(
            UserRole.objects.filter(
                user=missing_student,
                role__slug="student",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).exists()
        )
        self.assertTrue(
            UserRole.objects.filter(
                user=missing_teacher,
                role__slug="teacher",
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.commerce.id,
            ).exists()
        )
        # Existing assigned rows remain untouched
        self.assertEqual(UserRole.objects.filter(user=self.user_a).count(), 1)

        # Second run is idempotent
        count_after_first = UserRole.objects.count()
        second_out = StringIO()
        call_command("backfill_missing_user_roles", stdout=second_out)
        self.assertEqual(UserRole.objects.count(), count_after_first)
        self.assertIn("already have at least one role", second_out.getvalue())

    def test_bulk_add_role_stacks_without_removing_existing_roles(self):
        unassigned = Profile.objects.create_user(
            email="bulk.add.unassigned@example.com",
            password="StrongPassword123!",
            full_name="Bulk Add Unassigned",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        res = self.client.post(
            "/api/roles/assignments/bulk",
            data=json.dumps(
                {
                    "action": "add_role",
                    "user_ids": [str(self.user_a.id), str(unassigned.id)],
                    "role_id": str(self.student_role.id),
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["action"], "add_role")
        self.assertEqual(body["processed_count"], 2)
        self.assertEqual(body["succeeded_count"], 2)
        self.assertEqual(body["failed_count"], 0)
        # Existing teacher assignment on user_a is preserved alongside the new student assignment
        self.assertTrue(UserRole.objects.filter(id=self.assign_a.id).exists())
        self.assertTrue(
            UserRole.objects.filter(
                user=self.user_a,
                role=self.student_role,
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).exists()
        )
        self.assertTrue(
            UserRole.objects.filter(
                user=unassigned,
                role=self.student_role,
                scope_type=ScopeType.COMMUNITY,
                scope_community_id=self.bca.id,
            ).exists()
        )
        # Backwards compatibility: PATCH /api/roles/assignments/{id} still works
        patch_res = self.client.patch(
            f"/api/roles/assignments/{self.assign_b.id}",
            data=json.dumps(
                {
                    "role_id": str(self.hod_role.id),
                    "scope_type": "community",
                    "scope_id": str(self.commerce.id),
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(patch_res.status_code, 200, patch_res.content)
        self.assertEqual(patch_res.json()["role_slug"], "hod")

    def test_rename_community_lead_migration_and_seed_idempotent(self):
        import importlib
        from django.apps import apps as django_apps

        migration_mod = importlib.import_module(
            "core.migrations.0011_rename_community_lead_to_club_lead"
        )
        lead_role = Role.objects.get(slug="community_lead")
        assignment = UserRole.objects.create(
            user=self.user_a,
            role=lead_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.club.id,
        )
        # Simulate legacy display name
        Role.objects.filter(pk=lead_role.pk).update(name="Community Lead")
        self.assertEqual(Role.objects.get(slug="community_lead").name, "Community Lead")

        # Run migration function twice (idempotent)
        migration_mod.rename_community_lead_to_club_lead(django_apps, None)
        migration_mod.rename_community_lead_to_club_lead(django_apps, None)
        lead_role.refresh_from_db()
        self.assertEqual(lead_role.name, "Club Lead")
        self.assertEqual(lead_role.slug, "community_lead")
        self.assertTrue(
            UserRole.objects.filter(
                id=assignment.id,
                role__slug="community_lead",
                scope_community_id=self.club.id,
            ).exists()
        )

        # Reset and verify seed_builtin_roles also renames cleanly and preserves assignments
        Role.objects.filter(pk=lead_role.pk).update(name="Community Lead")
        seed_builtin_roles()
        lead_role.refresh_from_db()
        self.assertEqual(lead_role.name, "Club Lead")
        self.assertEqual(lead_role.slug, "community_lead")
        self.assertTrue(
            UserRole.objects.filter(
                id=assignment.id,
                role__slug="community_lead",
                scope_community_id=self.club.id,
            ).exists()
        )

    def test_admin_update_account_profile_and_permissions(self):
        student = Profile.objects.create_user(
            email="profile.edit.student@example.com",
            password="StrongPassword123!",
            full_name="Initial Student",
            phone="9876543210",
            account_type="student",
            base_role=BaseRole.STUDENT,
            department=self.bca,
            program_level="UG",
            year_of_study=1,
            roll_number="BCA001",
        )
        other_staff = Profile.objects.create_user(
            email="profile.edit.otherstaff@example.com",
            password="StrongPassword123!",
            full_name="Existing Staff",
            account_type="staff",
            designation="teacher",
            staff_id="STF-TAKEN",
            base_role=BaseRole.TEACHER,
            department=self.bca,
        )
        student_hdr = self._auth_header("profile.edit.student@example.com")

        # Non-admin users (Principal & Student) are denied
        for hdr in (self.principal_hdr, student_hdr):
            denied = self.client.patch(
                f"/api/accounts/{student.id}/profile",
                data=json.dumps({"full_name": "Blocked Change"}),
                content_type="application/json",
                **hdr,
            )
            self.assertEqual(denied.status_code, 403, denied.content)

        # Admin updates student profile fields and department_id
        update_resp = self.client.patch(
            f"/api/accounts/{student.id}/profile",
            data=json.dumps(
                {
                    "full_name": "Updated Student",
                    "account_type": "student",
                    "department_id": str(self.commerce.id),
                    "program_level": "PG",
                    "year_of_study": 2,
                    "roll_number": "com202",
                    "phone": "9998887776",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(update_resp.status_code, 200, update_resp.content)
        body = update_resp.json()
        self.assertEqual(body["full_name"], "Updated Student")
        self.assertEqual(body["department_id"], str(self.commerce.id))
        self.assertEqual(body["department_name"], self.commerce.name)
        self.assertEqual(body["program_level"], "PG")
        self.assertEqual(body["year_of_study"], 2)
        self.assertEqual(body["roll_number"], "COM202")
        self.assertEqual(body["phone"], "9998887776")

        student.refresh_from_db()
        self.assertEqual(student.department_id, self.commerce.id)
        self.assertEqual(student.department_name, self.commerce.name)
        self.assertEqual(student.roll_number, "COM202")
        self.assertEqual(student.base_role, BaseRole.STUDENT)

        audit = AuditLog.objects.filter(
            action="profile.admin_update",
            target_id=str(student.id),
        ).order_by("-created_at").first()
        self.assertIsNotNone(audit)
        self.assertIn("full_name", audit.metadata["updated_fields"])
        self.assertIn("department_id", audit.metadata["updated_fields"])

        # Invalid department (club UUID) -> 400
        bad_dept = self.client.patch(
            f"/api/accounts/{student.id}/profile",
            data=json.dumps({"department_id": str(self.club.id)}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(bad_dept.status_code, 400, bad_dept.content)

        # Invalid PG year -> 400/422
        bad_year = self.client.patch(
            f"/api/accounts/{student.id}/profile",
            data=json.dumps({"program_level": "PG", "year_of_study": 3}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertIn(bad_year.status_code, (400, 422), bad_year.content)

        # Clearing department_id sets department and department_name to empty
        clear_dept = self.client.patch(
            f"/api/accounts/{student.id}/profile",
            data=json.dumps({"department_id": None}),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(clear_dept.status_code, 200, clear_dept.content)
        self.assertIsNone(clear_dept.json()["department_id"])
        self.assertEqual(clear_dept.json()["department_name"], "")
        student.refresh_from_db()
        self.assertIsNone(student.department_id)
        self.assertEqual(student.department_name, "")

        # Duplicate staff_id -> 409
        dup_staff = self.client.patch(
            f"/api/accounts/{student.id}/profile",
            data=json.dumps(
                {
                    "account_type": "staff",
                    "designation": "teacher",
                    "staff_id": "stf-taken",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(dup_staff.status_code, 409, dup_staff.content)
        self.assertIsNotNone(other_staff.id)

        # Switching to staff with unique staff_id clears stale student fields
        to_staff = self.client.patch(
            f"/api/accounts/{student.id}/profile",
            data=json.dumps(
                {
                    "account_type": "staff",
                    "designation": "hod",
                    "staff_id": "stf-new1",
                }
            ),
            content_type="application/json",
            **self.admin_hdr,
        )
        self.assertEqual(to_staff.status_code, 200, to_staff.content)
        staff_body = to_staff.json()
        self.assertEqual(staff_body["account_type"], "staff")
        self.assertEqual(staff_body["designation"], "hod")
        self.assertEqual(staff_body["staff_id"], "STF-NEW1")
        self.assertIsNone(staff_body["program_level"])
        self.assertIsNone(staff_body["year_of_study"])
        self.assertIsNone(staff_body["roll_number"])

    def test_admin_system_permissions_migration_and_custom_roles(self):
        import importlib
        from django.apps import apps as django_apps
        from django.core.files.uploadedfile import SimpleUploadedFile

        new_perms = (
            "accounts.create",
            "accounts.edit",
            "accounts.delete",
            "logs.view",
        )

        # 1. GET /api/roles/permissions exposes all 4 to Admin and omits them from Principal
        admin_perms_res = self.client.get("/api/roles/permissions", **self.admin_hdr)
        self.assertEqual(admin_perms_res.status_code, 200, admin_perms_res.content)
        admin_perms = set(admin_perms_res.json())
        for perm in new_perms:
            self.assertIn(perm, admin_perms)

        principal_perms_res = self.client.get(
            "/api/roles/permissions", **self.principal_hdr
        )
        # Principal can view the full read-only permissions catalog
        self.assertEqual(
            principal_perms_res.status_code, 200, principal_perms_res.content
        )
        self.assertEqual(set(principal_perms_res.json()), admin_perms)

        # 2. seed_builtin_roles grants accounts.create to Principal & HOD while keeping
        # accounts.edit, accounts.delete, communities.manage, and logs.view Admin-only.
        admin_role = Role.objects.get(slug="admin")
        saved_admin_perms = dict(admin_role.get_permissions_dict(ALL_PERMISSIONS))
        saved_principal_perms = dict(self.principal_role.get_permissions_dict(ALL_PERMISSIONS))

        stripped_admin = {k: v for k, v in saved_admin_perms.items() if k not in new_perms}
        stripped_principal = {
            k: v for k, v in saved_principal_perms.items() if k not in new_perms
        }
        stripped_principal["communities.manage"] = True
        admin_role.set_permissions(stripped_admin)
        self.principal_role.set_permissions(stripped_principal)

        seed_builtin_roles()
        admin_role.refresh_from_db()
        self.principal_role.refresh_from_db()
        self.hod_role.refresh_from_db()
        admin_p = admin_role.get_permissions_dict(ALL_PERMISSIONS)
        for perm in new_perms:
            self.assertIs(admin_p.get(perm), True)
        for role_obj in (self.principal_role, self.hod_role):
            rp = role_obj.get_permissions_dict(ALL_PERMISSIONS)
            self.assertIs(rp.get("accounts.create"), True)
            for perm in ("accounts.edit", "accounts.delete", "communities.manage", "logs.view"):
                self.assertIs(rp.get(perm), False)

        # 3. Custom role with logs.view can list audit logs; Principal still gets 403
        logs_role = Role.objects.create(
            name="Log Auditor",
            slug="log_auditor",
            rank=25,
            is_custom=True,
        )
        logs_role.set_permissions({"logs.view": True})
        log_user = Profile.objects.create_user(
            email="custom.logs@example.com",
            password="StrongPassword123!",
            full_name="Log Auditor User",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        UserRole.objects.create(
            user=log_user,
            role=logs_role,
            scope_type=ScopeType.GLOBAL,
        )
        log_hdr = self._auth_header("custom.logs@example.com")
        me_logs = self.client.get("/api/auth/me", **log_hdr)
        self.assertEqual(me_logs.status_code, 200)
        self.assertIn("logs.view", me_logs.json()["permissions"])
        self.assertEqual(self.client.get("/api/admin/logs", **log_hdr).status_code, 200)
        self.assertEqual(
            self.client.get("/api/admin/logs", **self.principal_hdr).status_code, 403
        )

        # 4. Custom role with accounts.create (global and department-scoped)
        creator_role = Role.objects.create(
            name="Account Provisioner",
            slug="account_provisioner",
            rank=35,
            is_custom=True,
        )
        creator_role.set_permissions({"accounts.create": True})
        global_creator = Profile.objects.create_user(
            email="custom.creator.global@example.com",
            password="StrongPassword123!",
            full_name="Global Creator",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        UserRole.objects.create(
            user=global_creator,
            role=creator_role,
            scope_type=ScopeType.GLOBAL,
        )
        global_creator_hdr = self._auth_header("custom.creator.global@example.com")
        me_gc = self.client.get("/api/auth/me", **global_creator_hdr)
        self.assertEqual(me_gc.status_code, 200)
        self.assertTrue(me_gc.json()["can_create_accounts"])
        self.assertIn("accounts.create", me_gc.json()["permissions"])

        create_stu = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "student",
                    "full_name": "Created By Custom",
                    "email": "created.by.custom@example.com",
                    "phone": "+919847055001",
                    "department": self.commerce.name,
                    "program_level": "UG",
                    "year_of_study": 1,
                    "roll_number": "CST001",
                }
            ),
            content_type="application/json",
            **global_creator_hdr,
        )
        self.assertEqual(create_stu.status_code, 201, create_stu.content)

        # Creating admin/super_admin remains blocked (403)
        blocked_adm = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "staff",
                    "designation": "admin",
                    "full_name": "No Escalation",
                    "email": "blocked.escalation@example.com",
                    "phone": "+919847055002",
                }
            ),
            content_type="application/json",
            **global_creator_hdr,
        )
        self.assertEqual(blocked_adm.status_code, 403, blocked_adm.content)

        csv_content = (
            "full_name,email,phone,account_type,department,program,year,roll_number\n"
            "Bulk Custom Stu,bulk.custom@example.com,+919847055003,student,BCA,UG,2,CST002\n"
        ).encode("utf-8")
        bulk_res = self.client.post(
            "/api/accounts/bulk-import",
            {
                "file": SimpleUploadedFile(
                    "custom_accounts.csv", csv_content, content_type="text/csv"
                )
            },
            **global_creator_hdr,
        )
        self.assertEqual(bulk_res.status_code, 200, bulk_res.content)
        self.assertEqual(bulk_res.json()["created_count"], 1)

        # Department-scoped accounts.create can create in own dept, blocked in other dept
        dept_creator = Profile.objects.create_user(
            email="custom.creator.dept@example.com",
            password="StrongPassword123!",
            full_name="Dept Creator",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        UserRole.objects.create(
            user=dept_creator,
            role=creator_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )
        dept_creator_hdr = self._auth_header("custom.creator.dept@example.com")
        me_dc = self.client.get("/api/auth/me", **dept_creator_hdr)
        self.assertTrue(me_dc.json()["can_create_accounts"])
        self.assertEqual(
            me_dc.json()["account_creation_department_ids"], [str(self.bca.id)]
        )
        ok_dept = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "student",
                    "full_name": "Dept Scoped Ok",
                    "email": "dept.scoped.ok@example.com",
                    "phone": "+919847055004",
                    "department": self.bca.name,
                    "program_level": "UG",
                    "year_of_study": 1,
                    "roll_number": "CST003",
                }
            ),
            content_type="application/json",
            **dept_creator_hdr,
        )
        self.assertEqual(ok_dept.status_code, 201, ok_dept.content)
        bad_dept = self.client.post(
            "/api/accounts/",
            data=json.dumps(
                {
                    "account_type": "student",
                    "full_name": "Dept Scoped Denied",
                    "email": "dept.scoped.denied@example.com",
                    "phone": "+919847055005",
                    "department": self.commerce.name,
                    "program_level": "UG",
                    "year_of_study": 1,
                    "roll_number": "CST004",
                }
            ),
            content_type="application/json",
            **dept_creator_hdr,
        )
        self.assertEqual(bad_dept.status_code, 403, bad_dept.content)

        # 5. Custom role with accounts.edit can PATCH /api/accounts/{user_id}/profile
        editor_role = Role.objects.create(
            name="Account Editor",
            slug="account_editor",
            rank=35,
            is_custom=True,
        )
        editor_role.set_permissions({"accounts.edit": True})
        editor_user = Profile.objects.create_user(
            email="custom.editor@example.com",
            password="StrongPassword123!",
            full_name="Editor User",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        UserRole.objects.create(
            user=editor_user,
            role=editor_role,
            scope_type=ScopeType.GLOBAL,
        )
        editor_hdr = self._auth_header("custom.editor@example.com")
        target_edit = Profile.objects.get(email="created.by.custom@example.com")
        edit_ok = self.client.patch(
            f"/api/accounts/{target_edit.id}/profile",
            data=json.dumps({"full_name": "Edited By Custom"}),
            content_type="application/json",
            **editor_hdr,
        )
        self.assertEqual(edit_ok.status_code, 200, edit_ok.content)
        self.assertEqual(edit_ok.json()["full_name"], "Edited By Custom")
        edit_denied = self.client.patch(
            f"/api/accounts/{target_edit.id}/profile",
            data=json.dumps({"full_name": "Denied Edit"}),
            content_type="application/json",
            **log_hdr,
        )
        self.assertEqual(edit_denied.status_code, 403, edit_denied.content)

        # 6. Custom role with accounts.delete can delete regular users (single & bulk)
        #    while self-delete (400), superuser delete (403), and admin delete (403) stay blocked
        deleter_role = Role.objects.create(
            name="Account Deleter",
            slug="account_deleter",
            rank=40,
            is_custom=True,
        )
        deleter_role.set_permissions({"accounts.delete": True, "roles.manage": True})
        deleter_user = Profile.objects.create_user(
            email="custom.deleter@example.com",
            password="StrongPassword123!",
            full_name="Deleter User",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        UserRole.objects.create(
            user=deleter_user,
            role=deleter_role,
            scope_type=ScopeType.GLOBAL,
        )
        non_super_admin = Profile.objects.create_user(
            email="nonsuper.admin@example.com",
            password="StrongPassword123!",
            full_name="Non Super Admin",
            base_role=BaseRole.ADMIN,
        )
        deleter_hdr = self._auth_header("custom.deleter@example.com")

        # Self-delete blocked (400)
        self.assertEqual(
            self.client.delete(
                f"/api/accounts/{deleter_user.id}", **deleter_hdr
            ).status_code,
            400,
        )
        # Superuser delete blocked (403)
        self.assertEqual(
            self.client.delete(
                f"/api/accounts/{self.admin.id}", **deleter_hdr
            ).status_code,
            403,
        )
        # Non-superuser Admin delete blocked for non-admin deleter (403)
        self.assertEqual(
            self.client.delete(
                f"/api/accounts/{non_super_admin.id}", **deleter_hdr
            ).status_code,
            403,
        )
        # Regular account single delete allowed (200)
        del_single = self.client.delete(
            f"/api/accounts/{target_edit.id}", **deleter_hdr
        )
        self.assertEqual(del_single.status_code, 200, del_single.content)
        self.assertFalse(Profile.objects.filter(id=target_edit.id).exists())

        # Bulk delete allowed for regular account, blocks superuser
        bulk_target = Profile.objects.get(email="bulk.custom@example.com")
        bulk_del = self.client.post(
            "/api/roles/assignments/bulk",
            data=json.dumps(
                {
                    "action": "delete_accounts",
                    "user_ids": [str(bulk_target.id), str(self.admin.id)],
                }
            ),
            content_type="application/json",
            **deleter_hdr,
        )
        self.assertEqual(bulk_del.status_code, 200, bulk_del.content)
        self.assertEqual(bulk_del.json()["succeeded_count"], 1)
        self.assertEqual(bulk_del.json()["failed_count"], 1)
        self.assertFalse(Profile.objects.filter(id=bulk_target.id).exists())
        self.assertTrue(Profile.objects.filter(id=self.admin.id).exists())

    def test_principal_and_hod_read_only_user_directory(self):
        import importlib
        from django.apps import apps as django_apps

        # Built-in defaults: Principal & HOD have roles.manage=True (assignment only)
        # and accounts.create=True while role definition CRUD, accounts.edit/delete,
        # communities.manage, and logs.view remain strictly Admin-only.
        for slug, expected in (
            (
                "principal",
                {
                    "users.view_all": True,
                    "roles.manage": True,
                    "accounts.create": True,
                    "accounts.edit": False,
                    "accounts.delete": False,
                    "communities.manage": False,
                    "logs.view": False,
                },
            ),
            (
                "hod",
                {
                    "users.view_department": True,
                    "users.view_all": False,
                    "roles.manage": True,
                    "accounts.create": True,
                    "accounts.edit": False,
                    "accounts.delete": False,
                    "communities.manage": False,
                    "logs.view": False,
                },
            ),
            ("admin", {"users.view_all": True, "accounts.create": True, "logs.view": True}),
        ):
            perms = Role.objects.get(slug=slug).get_permissions_dict(ALL_PERMISSIONS)
            for key, value in expected.items():
                self.assertIs(perms.get(key), value, f"{slug}:{key}")

        # seed_builtin_roles restores canonical Principal/HOD RolePermission defaults idempotently
        for role_obj in (self.principal_role, self.hod_role):
            mutated = dict(role_obj.get_permissions_dict(ALL_PERMISSIONS))
            mutated.update(
                {
                    "accounts.create": False,
                    "accounts.edit": True,
                    "accounts.delete": True,
                    "communities.manage": True,
                    "logs.view": True,
                    "roles.manage": False,
                }
            )
            role_obj.set_permissions(mutated)

        seed_builtin_roles()
        seed_builtin_roles()
        self.principal_role.refresh_from_db()
        self.hod_role.refresh_from_db()
        pp = self.principal_role.get_permissions_dict(ALL_PERMISSIONS)
        hp = self.hod_role.get_permissions_dict(ALL_PERMISSIONS)
        self.assertIs(pp["roles.manage"], True)
        self.assertIs(pp["users.view_all"], True)
        self.assertIs(hp["roles.manage"], True)
        self.assertIs(hp["users.view_department"], True)
        for rp in (pp, hp):
            self.assertIs(rp["accounts.create"], True)
            for restricted in (
                "accounts.edit",
                "accounts.delete",
                "communities.manage",
                "logs.view",
            ):
                self.assertIs(rp[restricted], False)

        hod = Profile.objects.create_user(
            email="rbac.dir.hod@example.com",
            password="StrongPassword123!",
            full_name="Directory HOD",
            account_type="staff",
            designation="hod",
            base_role=BaseRole.HOD,
            department=self.bca,
        )
        UserRole.objects.create(
            user=hod,
            role=self.hod_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.bca.id,
        )
        hod_hdr = self._auth_header("rbac.dir.hod@example.com")
        student_hdr = self._auth_header(self._make_plain_student().email)

        # /auth/me capability flags
        principal_me = self.client.get("/api/auth/me", **self.principal_hdr).json()
        self.assertIn("users.view_all", principal_me["permissions"])
        self.assertIn("roles.manage", principal_me["permissions"])
        self.assertNotIn("communities.manage", principal_me["permissions"])
        self.assertTrue(principal_me["can_manage_roles"])
        self.assertTrue(principal_me["can_manage_roles_globally"])
        hod_me = self.client.get("/api/auth/me", **hod_hdr).json()
        self.assertIn("users.view_department", hod_me["permissions"])
        self.assertNotIn("users.view_all", hod_me["permissions"])
        self.assertIn("roles.manage", hod_me["permissions"])
        self.assertTrue(hod_me["can_manage_roles"])
        self.assertFalse(hod_me["can_manage_roles_globally"])

        # Principal sees all campus users; HOD only their department; student denied
        principal_list = self.client.get("/api/roles/assignments", **self.principal_hdr)
        self.assertEqual(principal_list.status_code, 200, principal_list.content)
        principal_emails = {r["user_email"] for r in principal_list.json()}
        self.assertIn(self.user_a.email, principal_emails)
        self.assertIn(self.user_b.email, principal_emails)
        self.assertIn(self.admin.email, principal_emails)

        hod_list = self.client.get("/api/roles/assignments", **hod_hdr)
        self.assertEqual(hod_list.status_code, 200, hod_list.content)
        hod_emails = {r["user_email"] for r in hod_list.json()}
        self.assertIn(self.user_a.email, hod_emails)
        self.assertNotIn(self.user_b.email, hod_emails)
        self.assertNotIn(self.admin.email, hod_emails)

        self.assertEqual(
            self.client.get("/api/roles/assignments", **student_hdr).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/roles/", **student_hdr).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/roles/permissions", **student_hdr).status_code, 403
        )

        # Principal & HOD can READ roles & full permissions catalog
        for hdr in (self.principal_hdr, hod_hdr):
            self.assertEqual(self.client.get("/api/roles/", **hdr).status_code, 200)
            self.assertEqual(
                self.client.get("/api/roles/permissions", **hdr).status_code, 200
            )

        # Create a custom role with Admin to test strict Admin-only role CRUD lock
        custom_role = Role.objects.create(
            name="Event Helper",
            slug="event_helper_lock_test",
            rank=15,
            is_custom=True,
        )
        custom_role.set_permissions({"event.view_manage": True})
        # Role definition CRUD, profile edits, account delete, and audit logs stay 403 for Principal & HOD
        for hdr in (self.principal_hdr, hod_hdr):
            self.assertEqual(
                self.client.post(
                    "/api/roles/",
                    data=json.dumps({"name": "Illegal Role", "rank": 5, "permissions_json": {}}),
                    content_type="application/json",
                    **hdr,
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(
                    f"/api/roles/{self.teacher_role.id}",
                    data=json.dumps({"name": "Illegal Edit"}),
                    content_type="application/json",
                    **hdr,
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(
                    f"/api/roles/{custom_role.id}",
                    data=json.dumps({"name": "Illegal Custom Edit"}),
                    content_type="application/json",
                    **hdr,
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.delete(f"/api/roles/{custom_role.id}", **hdr).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(
                    f"/api/accounts/{self.user_a.id}/profile",
                    data=json.dumps({"full_name": "Nope"}),
                    content_type="application/json",
                    **hdr,
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.delete(f"/api/accounts/{self.user_a.id}", **hdr).status_code,
                403,
            )
            self.assertEqual(self.client.get("/api/admin/logs", **hdr).status_code, 403)
            self.assertEqual(self.client.get("/api/admin/logs/export", **hdr).status_code, 403)

        # HOD can assign allowed role (event_helper_lock_test, rank 15 < 50) to own-dept user,
        # and is blocked on other-dept user or higher role.
        ok_hod_assign = self.client.post(
            "/api/roles/assignments",
            data=json.dumps(
                {
                    "role_id": str(custom_role.id),
                    "user_id": str(self.user_a.id),
                    "scope_type": "community",
                    "scope_id": str(self.bca.id),
                }
            ),
            content_type="application/json",
            **hod_hdr,
        )
        self.assertEqual(ok_hod_assign.status_code, 201, ok_hod_assign.content)
        self.assertEqual(
            self.client.post(
                "/api/roles/assignments",
                data=json.dumps(
                    {
                        "role_id": str(self.teacher_role.id),
                        "user_id": str(self.user_b.id),
                        "scope_type": "community",
                        "scope_id": str(self.bca.id),
                    }
                ),
                content_type="application/json",
                **hod_hdr,
            ).status_code,
            403,
        )
        self.assertTrue(Profile.objects.filter(id=self.user_a.id).exists())

        # Custom role with logs.view CAN access logs export endpoint
        logs_role = Role.objects.create(
            name="Export Auditor",
            slug="export_auditor_test",
            rank=25,
            is_custom=True,
        )
        logs_role.set_permissions({"logs.view": True})
        auditor = Profile.objects.create_user(
            email="export.auditor@example.com",
            password="StrongPassword123!",
            full_name="Export Auditor",
            base_role=BaseRole.STUDENT,
            department=self.bca,
        )
        UserRole.objects.create(user=auditor, role=logs_role, scope_type=ScopeType.GLOBAL)
        auditor_hdr = self._auth_header("export.auditor@example.com")
        self.assertEqual(
            self.client.get("/api/admin/logs/export?format=csv&time_range=7d", **auditor_hdr).status_code,
            200,
        )

    def _make_plain_student(self):
        return Profile.objects.create_user(
            email="rbac.dir.student@example.com",
            password="StrongPassword123!",
            full_name="Plain Student",
            account_type="student",
            base_role=BaseRole.STUDENT,
            department=self.bca,
            program_level="UG",
            year_of_study=1,
            roll_number="DIR001",
        )


class EmailAndPhoneValidationTests(TestCase):
    """Strict, consistent email and Indian mobile phone validation tests."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        seed_builtin_roles()
        self.bca = Community.objects.create(
            name="BCA",
            slug="bca",
            kind=CommunityKind.DEPARTMENT,
        )
        self.admin = Profile.objects.create_superuser(
            email="val.admin@example.com",
            password="StrongPassword123!",
            full_name="Validation Admin",
            phone="+919847000900",
        )
        self.student = Profile.objects.create_user(
            email="val.student@example.com",
            password="StrongPassword123!",
            full_name="Validation Student",
            phone="+919847000901",
            account_type="student",
            base_role=BaseRole.STUDENT,
            department=self.bca,
            program_level="UG",
            year_of_study=1,
            roll_number="VAL001",
        )
        self.admin_hdr = self._auth_header("val.admin@example.com")

    def _auth_header(self, email: str, password: str = "StrongPassword123!") -> dict:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return {"HTTP_AUTHORIZATION": f"Bearer {res.json()['access']}"}

    def _post_account(self, payload: dict):
        return self.client.post(
            "/api/accounts/",
            data=json.dumps(payload),
            content_type="application/json",
            **self.admin_hdr,
        )

    def _upload_csv(self, csv_text: str):
        from django.core.files.uploadedfile import SimpleUploadedFile

        uploaded = SimpleUploadedFile(
            "validation-import.csv",
            csv_text.encode("utf-8"),
            content_type="text/csv",
        )
        return self.client.post(
            "/api/accounts/bulk-import",
            data={"file": uploaded},
            **self.admin_hdr,
        )

    def test_validation_helpers_email_and_indian_phone(self):
        from core.validation import (
            is_valid_email,
            is_valid_phone,
            normalize_email,
            normalize_phone,
            validate_email_address,
            validate_indian_phone,
        )

        self.assertEqual(normalize_email("  Alice.Test@Campus.EDU "), "alice.test@campus.edu")
        self.assertEqual(validate_email_address("  Alice.Test@Campus.EDU "), "alice.test@campus.edu")

        for valid_email in (
            "user@campus.edu",
            "first.last+tag@sub.campus.edu.in",
            "a@b.co",
        ):
            self.assertTrue(is_valid_email(valid_email), valid_email)

        for bad_email in (
            "",
            "   ",
            "not-an-email",
            "a b@campus.edu",
            "a@b c.edu",
            "a@@campus.edu",
            "user@localhost",
            "user@campus.c",
            "a..b@campus.edu",
            "a@campus..edu",
            ".a@campus.edu",
            "a.@campus.edu",
            "a@.campus.edu",
            "a@campus.edu.",
            "a@-campus.edu",
            "a@campus-.edu",
            "a@campus.123",
        ):
            self.assertFalse(is_valid_email(bad_email), bad_email)
            with self.assertRaises(ValueError, msg=bad_email):
                validate_email_address(bad_email)

        for raw, expected in (
            ("9847000000", "+919847000000"),
            ("6000000000", "+916000000000"),
            ("7123456789", "+917123456789"),
            ("8123456789", "+918123456789"),
            ("+91 98470 00000", "+919847000000"),
            ("(+91) 98470-00000", "+919847000000"),
            ("919847000000", "+919847000000"),
            ("91 98470 00000", "+919847000000"),
            ("09847000000", "+919847000000"),
            ("0 98470-00000", "+919847000000"),
        ):
            self.assertTrue(is_valid_phone(raw), raw)
            self.assertEqual(normalize_phone(raw), expected, raw)
            self.assertEqual(validate_indian_phone(raw), expected, raw)

        for bad_phone in (
            "",
            "   ",
            "98470",
            "98470000001",
            "5847000000",
            "1234567890",
            "98470abcde",
            "+1 9847000000",
            "+9109847000000",
            "---",
            "N/A",
        ):
            self.assertFalse(is_valid_phone(bad_phone), bad_phone)
            with self.assertRaises(ValueError, msg=bad_phone):
                validate_indian_phone(bad_phone)

    def test_single_account_creation_normalizes_valid_and_rejects_invalid(self):
        # Valid student and staff phone variants all normalize to +91XXXXXXXXXX
        valid_cases = [
            ("student", None, "9847000000", "+919847000000"),
            ("student", None, "+91 98470 00001", "+919847000001"),
            ("student", None, "(+91) 98470-00002", "+919847000002"),
            ("staff", "teacher", "919847000003", "+919847000003"),
            ("staff", "hod", "09847000004", "+919847000004"),
        ]
        for idx, (acct_type, desig, raw_phone, expected_phone) in enumerate(valid_cases):
            raw_email = f"  Valid.User{idx}@Example.COM  "
            payload = {
                "account_type": acct_type,
                "full_name": f"Valid User {idx}",
                "email": raw_email,
                "phone": raw_phone,
                "department": "BCA",
            }
            if acct_type == "student":
                payload.update(
                    {"program_level": "UG", "year_of_study": 1, "roll_number": f"V{idx}"}
                )
            else:
                payload.update({"designation": desig, "staff_id": f"VSTF-{idx}"})
            res = self._post_account(payload)
            self.assertEqual(res.status_code, 201, f"{raw_phone}: {res.content}")
            body = res.json()["user"]
            self.assertEqual(body["email"], f"valid.user{idx}@example.com")
            self.assertEqual(body["phone"], expected_phone)

        initial_count = Profile.objects.count()

        # Invalid phones rejected with 422
        for bad_phone in ("98470", "5847000000", "98470abcde", "+1 9847000000", "984700000012", ""):
            res = self._post_account(
                {
                    "account_type": "student",
                    "full_name": "Bad Phone",
                    "email": "badphone.user@example.com",
                    "phone": bad_phone,
                    "department": "BCA",
                    "program_level": "UG",
                    "year_of_study": 1,
                    "roll_number": "BP1",
                }
            )
            self.assertEqual(res.status_code, 422, f"{bad_phone}: {res.content}")

        # Invalid emails rejected with 422
        for bad_email in (
            "not-an-email",
            "user@localhost",
            "a..b@example.com",
            ".a@example.com",
            "a.@example.com",
            "a b@example.com",
            "user@domain.c",
            "",
        ):
            res = self._post_account(
                {
                    "account_type": "student",
                    "full_name": "Bad Email",
                    "email": bad_email,
                    "phone": "9847000010",
                    "department": "BCA",
                    "program_level": "UG",
                    "year_of_study": 1,
                    "roll_number": "BE1",
                }
            )
            self.assertEqual(res.status_code, 422, f"{bad_email}: {res.content}")

        self.assertEqual(Profile.objects.count(), initial_count)

    def test_bulk_csv_import_validates_email_and_indian_phone(self):
        csv_text = "\n".join(
            [
                "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
                "Ten Digit,CSV.TEN@Example.COM,9847011101,student,,BCA,UG,1,CT1,,",
                "Plus 91,csv.plus91@example.com,+91 98470 11102,student,,BCA,UG,1,CT2,,",
                "Prefix 91,csv.p91@example.com,919847011103,staff,teacher,BCA,,,,CSTF1,",
                "Zero Lead,csv.zero@example.com,09847011104,staff,teacher,BCA,,,,CSTF2,",
                "Bad Email,bad..email@example.com,9847011105,student,,BCA,UG,1,CT3,,",
                "Single Label,user@localhost,9847011106,student,,BCA,UG,1,CT4,,",
                "Bad Phone Short,csv.short@example.com,12345,student,,BCA,UG,1,CT5,,",
                "Bad Phone Start,csv.start@example.com,5847011107,student,,BCA,UG,1,CT6,,",
                "Bad Phone Letters,csv.alpha@example.com,98470abcde,student,,BCA,UG,1,CT7,,",
            ]
        )
        res = self._upload_csv(csv_text)
        self.assertEqual(res.status_code, 200, res.content)
        report = res.json()
        self.assertEqual(report["total_rows"], 9)
        self.assertEqual(report["created_count"], 4)
        self.assertEqual(report["failed_count"], 5)

        by_row = {r["row_number"]: r for r in report["results"]}
        for row_num in (2, 3, 4, 5):
            self.assertEqual(by_row[row_num]["status"], "created", by_row[row_num])
        self.assertEqual(Profile.objects.get(email="csv.ten@example.com").phone, "+919847011101")
        self.assertEqual(Profile.objects.get(email="csv.plus91@example.com").phone, "+919847011102")
        self.assertEqual(Profile.objects.get(email="csv.p91@example.com").phone, "+919847011103")
        self.assertEqual(Profile.objects.get(email="csv.zero@example.com").phone, "+919847011104")

        for row_num in (6, 7):
            self.assertEqual(by_row[row_num]["status"], "failed", by_row[row_num])
            self.assertIn("email", by_row[row_num]["reason"].lower())
        for row_num in (8, 9, 10):
            self.assertEqual(by_row[row_num]["status"], "failed", by_row[row_num])
            self.assertIn("indian mobile", by_row[row_num]["reason"].lower())

    def test_auth_login_and_forgot_password_reject_malformed_emails(self):
        malformed_emails = (
            "",
            "plain",
            "user@localhost",
            "a..b@example.com",
            ".a@example.com",
            "a.@example.com",
            "a b@example.com",
            "user@domain.c",
        )
        for bad_email in malformed_emails:
            login_res = self.client.post(
                "/api/auth/login",
                data=json.dumps({"email": bad_email, "password": "StrongPassword123!"}),
                content_type="application/json",
            )
            self.assertEqual(login_res.status_code, 422, f"login {bad_email}: {login_res.content}")

            forgot_res = self.client.post(
                "/api/auth/forgot-password",
                data=json.dumps({"email": bad_email}),
                content_type="application/json",
            )
            self.assertEqual(forgot_res.status_code, 422, f"forgot {bad_email}: {forgot_res.content}")

        # Valid uppercase + padded email succeeds
        ok_login = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "  VAL.STUDENT@EXAMPLE.COM  ", "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(ok_login.status_code, 200, ok_login.content)

        ok_forgot = self.client.post(
            "/api/auth/forgot-password",
            data=json.dumps({"email": "  VAL.STUDENT@EXAMPLE.COM  "}),
            content_type="application/json",
        )
        self.assertEqual(ok_forgot.status_code, 200, ok_forgot.content)


class Migration0016AndSeedDefaultsTests(TestCase):
    """Verify Principal permission restoration and removal of BCA starter seed."""

    def test_seed_starter_communities_excludes_bca_and_keeps_computer_science(self):
        seed_starter_communities()
        self.assertFalse(Community.objects.filter(slug="bca").exists())
        cs = Community.objects.filter(slug="computer-science", kind=CommunityKind.DEPARTMENT).first()
        self.assertIsNotNone(cs)
        self.assertEqual(cs.name, "Computer Science")

    def test_migration_0016_restores_principal_permissions_and_safely_removes_unused_bca(self):
        import importlib
        from django.apps import apps as django_apps

        seed_builtin_roles()
        seed_starter_communities()

        principal_role = Role.objects.get(slug="principal")
        all_true = {k: True for k in ALL_PERMISSIONS}
        principal_role.set_permissions(all_true)
        Role.objects.filter(pk=principal_role.pk).update(rank=99)

        unused_bca = Community.objects.create(
            name="BCA",
            slug="bca",
            kind=CommunityKind.DEPARTMENT,
        )
        cs = Community.objects.get(slug="computer-science")
        teacher_role = Role.objects.get(slug="teacher")
        holder = Profile.objects.create_user(
            email="mig16.holder@example.com",
            password="StrongPassword123!",
            full_name="Mig16 Holder",
        )
        UserRole.objects.create(
            user=holder,
            role=teacher_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=unused_bca.id,
        )

        # In 3NF (post-0020), seed_builtin_roles() restores Principal's 19 permissions and rank 80
        # via RolePermission rows, and seed_starter_communities() preserves Computer Science.
        seed_builtin_roles()
        seed_starter_communities()

        principal_role.refresh_from_db()
        self.assertEqual(principal_role.rank, 80)
        perms = principal_role.get_permissions_dict(ALL_PERMISSIONS)
        enabled = {k for k, v in perms.items() if v is True}
        disabled = {k for k, v in perms.items() if v is False}
        self.assertEqual(len(enabled), 19)
        self.assertEqual(len(disabled), 5)
        self.assertEqual(
            disabled,
            {
                "accounts.delete",
                "accounts.edit",
                "communities.manage",
                "logs.view",
                "users.view_department",
            },
        )
        for expected_on in ("accounts.create", "roles.manage", "users.view_all"):
            self.assertIn(expected_on, enabled)

        self.assertTrue(Community.objects.filter(pk=cs.pk, slug="computer-science").exists())
        unused_bca.delete()


class ManagedEventsStudentScopingTests(TestCase):
    """Ensure /api/events/managed never leaks department events to regular students."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        seed_builtin_roles()
        self.dept = Community.objects.create(
            name="Computer Science",
            slug="cs-scoping",
            kind=CommunityKind.DEPARTMENT,
        )
        self.other_dept = Community.objects.create(
            name="Commerce",
            slug="commerce-scoping",
            kind=CommunityKind.DEPARTMENT,
        )
        self.admin = Profile.objects.create_user(
            email="admin.scoping@example.com",
            password="StrongPassword123!",
            full_name="Admin Scoping",
            base_role=BaseRole.ADMIN,
        )
        self.student = Profile.objects.create_user(
            email="student.scoping@example.com",
            password="StrongPassword123!",
            full_name="Student Scoping",
            base_role=BaseRole.STUDENT,
            department=self.dept,
        )
        student_role = Role.objects.get(slug="student")
        UserRole.objects.create(
            user=self.student,
            role=student_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.dept.id,
        )
        now = timezone.now()
        self.dept_event = Event.objects.create(
            slug="dept-only-event-scoping",
            title="Department Event",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=2),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            created_by=self.admin,
        )
        self.other_event = Event.objects.create(
            slug="other-dept-event-scoping",
            title="Other Department Event",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=2),
            community=self.other_dept,
            status=EventStatus.PUBLISHED,
            created_by=self.admin,
        )

    def _login(self, email: str) -> str:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()["access"]

    def test_student_sees_only_owned_and_collaborated_events(self):
        student_token = self._login("student.scoping@example.com")
        admin_token = self._login("admin.scoping@example.com")

        # Student with department-scoped student role and no proposals gets empty list (0).
        res = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {student_token}",
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json(), [])

        # Admin still sees both campus events.
        admin_res = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {admin_token}",
        )
        self.assertEqual(admin_res.status_code, 200, admin_res.content)
        self.assertEqual(
            {item["id"] for item in admin_res.json()},
            {str(self.dept_event.id), str(self.other_event.id)},
        )

        # Creating a proposal surfaces only that proposal for the student.
        now = timezone.now()
        own_proposal = Event.objects.create(
            slug="student-own-proposal-scoping",
            title="Student Proposal",
            start_at=now + timedelta(days=4),
            end_at=now + timedelta(days=4, hours=2),
            community=self.dept,
            status=EventStatus.DRAFT,
            created_by=self.student,
        )
        after_proposal = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {student_token}",
        ).json()
        self.assertEqual([item["id"] for item in after_proposal], [str(own_proposal.id)])

        # Adding student as collaborator surfaces that collaborated event too (still not unowned dept event).
        EventCollaborator.objects.create(
            event=self.other_event,
            email=self.student.email,
            user=self.student,
            event_role=CollaboratorRole.SCANNER,
            added_by=self.admin,
        )
        after_collab = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {student_token}",
        ).json()
        self.assertEqual(
            {item["id"] for item in after_collab},
            {str(own_proposal.id), str(self.other_event.id)},
        )

        # A community-scoped custom role with only event.create_proposal must not leak events.
        proposal_only_role = Role.objects.create(
            name="Proposal Only",
            slug="proposal_only_scoping",
            rank=15,
        )
        proposal_only_role.set_permissions({"event.create_proposal": True, "logs.view": True})
        extra_student = Profile.objects.create_user(
            email="proposal.only@example.com",
            password="StrongPassword123!",
            full_name="Proposal Only",
            base_role=BaseRole.STUDENT,
            department=self.dept,
        )
        UserRole.objects.create(
            user=extra_student,
            role=proposal_only_role,
            scope_type=ScopeType.COMMUNITY,
            scope_community_id=self.dept.id,
        )
        extra_token = self._login("proposal.only@example.com")
        extra_res = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {extra_token}",
        )
        self.assertEqual(extra_res.status_code, 200)
        self.assertEqual(extra_res.json(), [])


class EventOwnershipAndRbacAuditTests(TestCase):
    """Regression suite for event ownership, approver rights, IDOR/PII hardening, and audit logs."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        seed_builtin_roles()
        self.dept_a = Community.objects.create(
            name="Computer Science Audit",
            slug="cs-audit",
            kind=CommunityKind.DEPARTMENT,
        )
        self.dept_b = Community.objects.create(
            name="Commerce Audit",
            slug="commerce-audit",
            kind=CommunityKind.DEPARTMENT,
        )
        self.club = Community.objects.create(
            name="Coding Club Audit",
            slug="coding-club-audit",
            kind=CommunityKind.CLUB,
        )
        self.admin = Profile.objects.create_user(
            email="admin.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Admin Audit",
            base_role=BaseRole.ADMIN,
        )
        self.hod_a = Profile.objects.create_user(
            email="hoda.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="HOD Dept A",
            base_role=BaseRole.HOD,
            department=self.dept_a,
        )
        self.teacher_1 = Profile.objects.create_user(
            email="t1.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Teacher One",
            base_role=BaseRole.TEACHER,
            department=self.dept_a,
        )
        self.teacher_2 = Profile.objects.create_user(
            email="t2.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Teacher Two",
            base_role=BaseRole.TEACHER,
            department=self.dept_a,
        )
        self.teacher_b = Profile.objects.create_user(
            email="tb.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Teacher Dept B",
            base_role=BaseRole.TEACHER,
            department=self.dept_b,
        )
        self.student_a = Profile.objects.create_user(
            email="stua.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Student A",
            base_role=BaseRole.STUDENT,
            department=self.dept_a,
        )
        self.student_b = Profile.objects.create_user(
            email="stub.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Student B",
            base_role=BaseRole.STUDENT,
            department=self.dept_a,
        )
        self.student_other_dept = Profile.objects.create_user(
            email="stuc.rbacaudit@example.com",
            password="StrongPassword123!",
            full_name="Student C",
            base_role=BaseRole.STUDENT,
            department=self.dept_b,
        )
        teacher_role = Role.objects.get(slug="teacher")
        hod_role = Role.objects.get(slug="hod")
        student_role = Role.objects.get(slug="student")
        UserRole.objects.create(user=self.hod_a, role=hod_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_a.id)
        UserRole.objects.create(user=self.teacher_1, role=teacher_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_a.id)
        UserRole.objects.create(user=self.teacher_2, role=teacher_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_a.id)
        UserRole.objects.create(user=self.teacher_b, role=teacher_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_b.id)
        UserRole.objects.create(user=self.student_a, role=student_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_a.id)
        UserRole.objects.create(user=self.student_b, role=student_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_a.id)
        UserRole.objects.create(user=self.student_other_dept, role=student_role, scope_type=ScopeType.COMMUNITY, scope_community_id=self.dept_b.id)

        self.dept_a.coordinator = self.hod_a
        self.dept_a.save(update_fields=["coordinator"])

    def _login(self, email: str) -> str:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": "StrongPassword123!"}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()["access"]

    def _make_png(self, name: str = "proof.png"):
        from django.core.files.uploadedfile import SimpleUploadedFile

        # Minimal valid 1x1 PNG
        png_bytes = (
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
            b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
            b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
        )
        return SimpleUploadedFile(name, png_bytes, content_type="image/png")

    def test_student_proposal_lifecycle_and_self_approval_block(self):
        stu_tok = self._login(self.student_a.email)
        t1_tok = self._login(self.teacher_1.email)
        now = timezone.now()

        # Draft creation & edit work
        res = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Student Draft Lifecycle",
                    "community_id": str(self.dept_a.id),
                    "start_at": (now + timedelta(days=5)).isoformat(),
                    "end_at": (now + timedelta(days=5, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
        )
        self.assertEqual(res.status_code, 201, res.content)
        ev_id = res.json()["id"]
        self.assertEqual(res.json()["status"], "draft")

        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "Seminar Hall 1"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )

        # Self-publish and self-approve/reject are blocked; creator can manage collaborators on own draft
        for action in ("publish", "approve", "reject"):
            self.assertEqual(
                self.client.post(
                    f"/api/events/{ev_id}/status",
                    data=json.dumps({"action": action}),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
                ).status_code,
                403,
            )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/collaborators",
                data=json.dumps({"email": self.student_b.email, "event_role": "editor"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            201,
        )

        # Creating with publish=True routes to pending_approval, never published
        pub_prop = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Student Publish Attempt",
                    "community_id": str(self.dept_a.id),
                    "start_at": (now + timedelta(days=6)).isoformat(),
                    "end_at": (now + timedelta(days=6, hours=2)).isoformat(),
                    "publish": True,
                }
            ),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
        )
        self.assertEqual(pub_prop.status_code, 201, pub_prop.content)
        self.assertEqual(pub_prop.json()["status"], "pending_approval")

        # Submit -> locked from PATCH/DELETE, withdraw -> editable again
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "submit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "Blocked Pending Edit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/events/{ev_id}",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "withdraw"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "Allowed After Withdraw"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )

        # After approval, student creator has full event-level management on their own event
        # (while still blocked from self-approval/direct-publish)
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "submit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/status",
                data=json.dumps({"action": "approve"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t1_tok}",
            ).status_code,
            200,
        )
        reg = Registration.objects.create(
            event_id=ev_id,
            student=self.student_b,
            status=RegistrationStatus.PAYMENT_PENDING,
            amount_snapshot=100,
            qr_token="EV-STU-LOCK-1",
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev_id}",
                data=json.dumps({"venue": "Post Approval Creator Edit"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/registrations/{reg.id}/review",
                data=json.dumps({"action": "verify_payment"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/attendance/scan",
                data=json.dumps({"registration_id": str(reg.id), "session": "auto", "source": "manual"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev_id}/certificates/send-batch",
                data=json.dumps({"batch_size": 10}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/events/{ev_id}",
                HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
            ).status_code,
            200,
        )

    def test_cross_student_idor_blocked_across_all_endpoints(self):
        now = timezone.now()
        draft_ev = Event.objects.create(
            slug="idor-draft-ev",
            title="Private Draft Event",
            community=self.dept_a,
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=2),
            status=EventStatus.DRAFT,
            created_by=self.student_a,
            is_paid=True,
            registration_fee=100,
        )
        EventTicket.objects.create(event=draft_ev, name="Secret Tier", price=100, is_paid=True)

        pub_ev = Event.objects.create(
            slug="idor-pub-ev",
            title="Published Event",
            community=self.dept_a,
            start_at=now + timedelta(days=4),
            end_at=now + timedelta(days=4, hours=2),
            status=EventStatus.PUBLISHED,
            created_by=self.student_a,
            is_paid=True,
            registration_fee=100,
        )
        reg = Registration.objects.create(
            event=pub_ev,
            student=self.student_a,
            status=RegistrationStatus.REGISTERED,
            qr_token="EV-IDOR-QR-1",
        )

        for other in (self.student_b, self.student_other_dept):
            tok = self._login(other.email)
            hdr = {"HTTP_AUTHORIZATION": f"Bearer {tok}"}

            # Non-public slug & ticket enumeration return 404
            self.assertEqual(self.client.get(f"/api/events/by-slug/{draft_ev.slug}", **hdr).status_code, 404)
            self.assertEqual(self.client.get(f"/api/events/{draft_ev.id}/tickets", **hdr).status_code, 404)

            # Mutating / management endpoints return 403 across draft and published events
            for ev in (draft_ev, pub_ev):
                self.assertEqual(
                    self.client.patch(
                        f"/api/events/{ev.id}",
                        data=json.dumps({"title": "Tampered"}),
                        content_type="application/json",
                        **hdr,
                    ).status_code,
                    403,
                )
                self.assertEqual(self.client.delete(f"/api/events/{ev.id}", **hdr).status_code, 403)
                self.assertEqual(
                    self.client.post(
                        f"/api/events/{ev.id}/status",
                        data=json.dumps({"action": "submit"}),
                        content_type="application/json",
                        **hdr,
                    ).status_code,
                    403,
                )
                self.assertEqual(
                    self.client.post(
                        f"/api/events/{ev.id}/collaborators",
                        data=json.dumps({"email": other.email, "event_role": "editor"}),
                        content_type="application/json",
                        **hdr,
                    ).status_code,
                    403,
                )
                self.assertEqual(
                    self.client.get(f"/api/events/{ev.id}/verification-queue", **hdr).status_code,
                    403,
                )
                self.assertEqual(
                    self.client.post(
                        f"/api/events/{ev.id}/payments/upload-screenshot",
                        data={"file": self._make_png()},
                        **hdr,
                    ).status_code,
                    403,
                )

            self.assertEqual(
                self.client.post(
                    f"/api/events/{pub_ev.id}/attendance/scan",
                    data=json.dumps({"registration_id": str(reg.id), "session": "auto", "source": "manual"}),
                    content_type="application/json",
                    **hdr,
                ).status_code,
                403,
            )

        # Even unauthenticated ticket enumeration on a Draft event is blocked (404)
        self.assertEqual(self.client.get(f"/api/events/{draft_ev.id}/tickets").status_code, 404)

    def test_non_approving_teacher_cannot_reject_unpublish_or_hijack_approved_event(self):
        now = timezone.now()
        ev = Event.objects.create(
            slug="teacher-lock-ev",
            title="Teacher Lock Event",
            community=self.dept_a,
            start_at=now + timedelta(days=5),
            end_at=now + timedelta(days=5, hours=2),
            status=EventStatus.PENDING_APPROVAL,
            created_by=self.student_a,
        )
        t1_tok = self._login(self.teacher_1.email)
        t2_tok = self._login(self.teacher_2.email)
        hod_tok = self._login(self.hod_a.email)

        # T1 approves -> approved_by is T1
        app = self.client.post(
            f"/api/events/{ev.id}/status",
            data=json.dumps({"action": "approve"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {t1_tok}",
        )
        self.assertEqual(app.status_code, 200, app.content)
        ev.refresh_from_db()
        self.assertEqual(ev.approved_by_id, self.teacher_1.id)

        # Rejecting a PUBLISHED event fails with 400 even for T1 or HOD
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev.id}/status",
                data=json.dumps({"action": "reject"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t2_tok}",
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev.id}/status",
                data=json.dumps({"action": "reject"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {hod_tok}",
            ).status_code,
            400,
        )

        # T2 cannot edit, unpublish, or complete T1's approved event
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev.id}",
                data=json.dumps({"venue": "Blocked T2"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t2_tok}",
            ).status_code,
            403,
        )
        for blocked_action in ("unpublish", "complete"):
            self.assertEqual(
                self.client.post(
                    f"/api/events/{ev.id}/status",
                    data=json.dumps({"action": blocked_action}),
                    content_type="application/json",
                    HTTP_AUTHORIZATION=f"Bearer {t2_tok}",
                ).status_code,
                403,
            )

        # T1 completes; T2 cannot reopen; HOD reopening preserves approved_by == T1
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev.id}/status",
                data=json.dumps({"action": "complete"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t1_tok}",
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev.id}/status",
                data=json.dumps({"action": "reopen"}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {t2_tok}",
            ).status_code,
            403,
        )
        reopen = self.client.post(
            f"/api/events/{ev.id}/status",
            data=json.dumps({"action": "reopen"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {hod_tok}",
        )
        self.assertEqual(reopen.status_code, 200, reopen.content)
        ev.refresh_from_db()
        self.assertEqual(ev.approved_by_id, self.teacher_1.id)

    def test_approver_full_operational_scope_isolated_to_approved_event(self):
        now = timezone.now()
        approved_ev = Event.objects.create(
            slug="t1-assigned-ev",
            title="T1 Assigned Event",
            community=self.dept_a,
            start_at=now + timedelta(days=5),
            end_at=now + timedelta(days=5, hours=2),
            status=EventStatus.PENDING_APPROVAL,
            approver=self.teacher_1,
            created_by=self.student_a,
        )
        unrelated_ev = Event.objects.create(
            slug="t1-unrelated-ev",
            title="Unrelated Dept A Event",
            community=self.dept_a,
            start_at=now + timedelta(days=6),
            end_at=now + timedelta(days=6, hours=2),
            status=EventStatus.PUBLISHED,
            approver=self.hod_a,
            approved_by=self.hod_a,
            created_by=self.student_b,
        )
        reg = Registration.objects.create(
            event=approved_ev,
            student=self.student_b,
            status=RegistrationStatus.REGISTERED,
            qr_token="EV-APP-SCOPE-1",
        )
        t1_tok = self._login(self.teacher_1.email)
        hdr = {"HTTP_AUTHORIZATION": f"Bearer {t1_tok}"}

        # Pre-assigned approver can edit before approval
        self.assertEqual(
            self.client.patch(
                f"/api/events/{approved_ev.id}",
                data=json.dumps({"venue": "Pre-Approval Edit Lab"}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )

        # Approving keeps full operational scope across published -> completed -> unpublished draft
        self.assertEqual(
            self.client.post(
                f"/api/events/{approved_ev.id}/status",
                data=json.dumps({"action": "approve"}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{approved_ev.id}/attendance/scan",
                data=json.dumps({"registration_id": str(reg.id), "session": "auto", "source": "manual"}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.put(
                f"/api/events/{approved_ev.id}/report",
                data=json.dumps({"answers_json": {"summary": "Great"}, "photo_urls": []}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{approved_ev.id}/certificates/send-batch",
                data=json.dumps({"batch_size": 10}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(f"/api/events/{approved_ev.id}/od-letters/pdf", **hdr).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{approved_ev.id}/status",
                data=json.dumps({"action": "unpublish"}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{approved_ev.id}",
                data=json.dumps({"venue": "Post-Unpublish Edit Lab"}),
                content_type="application/json",
                **hdr,
            ).status_code,
            200,
        )

        # Unrelated event stays strictly blocked for T1
        self.assertEqual(
            self.client.patch(
                f"/api/events/{unrelated_ev.id}",
                data=json.dumps({"venue": "Blocked"}),
                content_type="application/json",
                **hdr,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                f"/api/events/{unrelated_ev.id}/report",
                data=json.dumps({"answers_json": {}, "photo_urls": []}),
                content_type="application/json",
                **hdr,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{unrelated_ev.id}/certificates/send-batch",
                data=json.dumps({"batch_size": 10}),
                content_type="application/json",
                **hdr,
            ).status_code,
            403,
        )

    def test_managed_events_union_includes_approved_by_and_prevents_leaks(self):
        now = timezone.now()
        diverged_ev = Event.objects.create(
            slug="diverged-approver-ev",
            title="Diverged Approver Event",
            community=self.dept_b,
            start_at=now + timedelta(days=5),
            end_at=now + timedelta(days=5, hours=2),
            status=EventStatus.PUBLISHED,
            approver=self.hod_a,
            approved_by=self.teacher_1,
            created_by=self.student_other_dept,
            is_paid=True,
            registration_fee=250,
        )
        private_dept_b_draft = Event.objects.create(
            slug="private-dept-b-draft",
            title="Private Dept B Draft",
            community=self.dept_b,
            start_at=now + timedelta(days=6),
            end_at=now + timedelta(days=6, hours=2),
            status=EventStatus.DRAFT,
            created_by=self.student_other_dept,
        )
        Registration.objects.create(
            event=diverged_ev,
            student=self.student_b,
            status=RegistrationStatus.REGISTERED,
            qr_token="EV-SECRET-QR-99",
            utr_number="123456789012",
            payment_screenshot_url="https://example.com/secret-proof.png",
        )

        # Student sees zero unrelated department events
        stu_tok = self._login(self.student_a.email)
        stu_managed = self.client.get(
            "/api/events/managed",
            HTTP_AUTHORIZATION=f"Bearer {stu_tok}",
        ).json()
        self.assertEqual(stu_managed, [])

        # T1 sees the event where approved_by_id == T1 (even with different approver_id),
        # and does NOT see Dept B's private draft
        t1_tok = self._login(self.teacher_1.email)
        t1_ids = {
            item["id"]
            for item in self.client.get(
                "/api/events/managed",
                HTTP_AUTHORIZATION=f"Bearer {t1_tok}",
            ).json()
        }
        self.assertIn(str(diverged_ev.id), t1_ids)
        self.assertNotIn(str(private_dept_b_draft.id), t1_ids)

        # Read-only teacher (T2) gets redacted qr_token & payment proofs from queue and roster
        t2_tok = self._login(self.teacher_2.email)
        t2_hdr = {"HTTP_AUTHORIZATION": f"Bearer {t2_tok}"}
        vq_res = self.client.get(f"/api/events/{diverged_ev.id}/verification-queue", **t2_hdr)
        self.assertEqual(vq_res.status_code, 200, vq_res.content)
        vq_reg = vq_res.json()["registrations"][0]
        self.assertIsNone(vq_reg["qr_token"])
        self.assertIsNone(vq_reg["utr_number"])
        self.assertIsNone(vq_reg["payment_screenshot_url"])

        roster_res = self.client.get(f"/api/events/{diverged_ev.id}/attendance/roster", **t2_hdr)
        self.assertEqual(roster_res.status_code, 200, roster_res.content)
        self.assertIsNone(roster_res.json()["entries"][0]["qr_token"])

    def test_post_approval_edits_and_subresource_mutations_write_audit_logs(self):
        now = timezone.now()
        ev = Event.objects.create(
            slug="audit-log-ev",
            title="Audit Log Event",
            community=self.dept_a,
            start_at=now + timedelta(days=4),
            end_at=now + timedelta(days=4, hours=2),
            status=EventStatus.DRAFT,
            approver=self.hod_a,
            created_by=self.student_a,
            is_paid=True,
            registration_fee=100,
        )
        t1_tok = self._login(self.teacher_1.email)
        stu_tok = self._login(self.student_a.email)
        t1_hdr = {"HTTP_AUTHORIZATION": f"Bearer {t1_tok}"}
        stu_hdr = {"HTTP_AUTHORIZATION": f"Bearer {stu_tok}"}

        # Moving draft to another community student can create in re-resolves approver
        self.dept_a.coordinator = self.hod_a
        self.dept_a.save(update_fields=["coordinator"])
        self.club.coordinator = self.teacher_b
        self.club.save(update_fields=["coordinator"])
        UserRole.objects.get_or_create(
            user=self.student_a,
            role=Role.objects.get(slug="community_lead"),
            scope_type=ScopeType.COMMUNITY,
            scope_community=self.club,
        )
        move_res = self.client.patch(
            f"/api/events/{ev.id}",
            data=json.dumps({"community_id": str(self.club.id)}),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(move_res.status_code, 200, move_res.content)
        ev.refresh_from_db()
        self.assertEqual(ev.approver_id, self.teacher_b.id)

        # Move back to dept_a and approve by T1
        self.client.patch(
            f"/api/events/{ev.id}",
            data=json.dumps({"community_id": str(self.dept_a.id)}),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev.id}/status",
                data=json.dumps({"action": "approve"}),
                content_type="application/json",
                **t1_hdr,
            ).status_code,
            200,
        )

        # Post-approval edit logs status='published' and actor=teacher_1
        self.assertEqual(
            self.client.patch(
                f"/api/events/{ev.id}",
                data=json.dumps({"venue": "Updated Live Hall"}),
                content_type="application/json",
                **t1_hdr,
            ).status_code,
            200,
        )
        edit_log = (
            AuditLog.objects.filter(action="event.edit", target_id=str(ev.id))
            .order_by("-created_at")
            .first()
        )
        self.assertIsNotNone(edit_log)
        self.assertEqual(edit_log.actor_id, self.teacher_1.id)
        self.assertEqual(edit_log.metadata.get("status"), "published")

        # Ticket CRUD audit logs
        tk_res = self.client.post(
            f"/api/events/{ev.id}/tickets",
            data=json.dumps({"name": "VIP", "price": 200, "team_size": 1}),
            content_type="application/json",
            **t1_hdr,
        )
        self.assertEqual(tk_res.status_code, 201, tk_res.content)
        tk_id = tk_res.json()["id"]
        self.client.patch(
            f"/api/events/{ev.id}/tickets/{tk_id}",
            data=json.dumps({"price": 250}),
            content_type="application/json",
            **t1_hdr,
        )
        self.client.delete(f"/api/events/{ev.id}/tickets/{tk_id}", **t1_hdr)

        # UPI CRUD audit logs
        upi_res = self.client.post(
            f"/api/events/{ev.id}/upi-accounts",
            data=json.dumps({"label": "Desk 1", "upi_id": "desk1@okaxis", "daily_limit": 10}),
            content_type="application/json",
            **t1_hdr,
        )
        self.assertEqual(upi_res.status_code, 201, upi_res.content)
        upi_id = upi_res.json()["id"]
        self.client.patch(
            f"/api/events/{ev.id}/upi-accounts/{upi_id}",
            data=json.dumps({"daily_limit": 15}),
            content_type="application/json",
            **t1_hdr,
        )
        self.client.delete(f"/api/events/{ev.id}/upi-accounts/{upi_id}", **t1_hdr)

        # Report upsert & certificate batch audit logs
        self.assertEqual(
            self.client.put(
                f"/api/events/{ev.id}/report",
                data=json.dumps({"answers_json": {"objectives": "Audit"}, "photo_urls": []}),
                content_type="application/json",
                **t1_hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{ev.id}/certificates/send-batch",
                data=json.dumps({"batch_size": 10}),
                content_type="application/json",
                **t1_hdr,
            ).status_code,
            200,
        )

        recorded_actions = set(
            AuditLog.objects.filter(actor_id=self.teacher_1.id).values_list("action", flat=True)
        )
        for expected in (
            "event.approve",
            "event.edit",
            "ticket.create",
            "ticket.update",
            "ticket.delete",
            "upi.create",
            "upi.update",
            "upi.delete",
            "report.upsert",
            "certificate.send_batch",
        ):
            self.assertIn(expected, recorded_actions, f"Missing audit log for {expected}")


class BugReportTests(TestCase):
    """Tests for public/authenticated bug reporting and admin-only triage endpoints."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        from django.core.cache import cache

        cache.clear()
        self.client = Client()
        seed_builtin_roles()
        self.admin = Profile.objects.create_superuser(
            email="bug.admin@example.com",
            password="StrongPassword123!",
            full_name="Bug Admin",
        )
        self.student = Profile.objects.create_user(
            email="bug.student@example.com",
            password="StrongPassword123!",
            full_name="Bug Student",
            base_role=BaseRole.STUDENT,
        )
        self.teacher = Profile.objects.create_user(
            email="bug.teacher@example.com",
            password="StrongPassword123!",
            full_name="Bug Teacher",
            base_role=BaseRole.TEACHER,
        )

    def tearDown(self):
        from django.core.cache import cache

        cache.clear()

    def _auth_header(self, email: str, password: str = "StrongPassword123!") -> dict[str, str]:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        token = res.json()["access"]
        return {"HTTP_AUTHORIZATION": f"Bearer {token}"}

    def _make_png_file(self, name: str = "shot.png", size_bytes: int | None = None):
        from io import BytesIO
        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        buf = BytesIO()
        Image.new("RGB", (10, 10), color=(29, 78, 216)).save(buf, format="PNG")
        content = buf.getvalue()
        if size_bytes is not None and len(content) < size_bytes:
            content = content + b"\x00" * (size_bytes - len(content))
        return SimpleUploadedFile(name, content, content_type="image/png")

    def test_guest_submission_creates_report_and_audit_log(self):
        from core.models import BugReport, BugReportCategory, BugReportStatus

        res = self.client.post(
            "/api/bug-reports",
            data=json.dumps(
                {
                    "category": "ui_layout",
                    "title": "Sidebar overlaps mobile view",
                    "description": "When opening the site on a narrow screen the sidebar overlaps the cards.",
                    "reporter_email": "guest@example.com",
                    "page_url": "https://passiffy.local/tickets",
                    "user_agent": "TestBrowser/1.0",
                }
            ),
            content_type="application/json",
            REMOTE_ADDR="10.0.0.1",
        )
        self.assertEqual(res.status_code, 201, res.content)
        body = res.json()
        self.assertIsNone(body["reporter_id"])
        self.assertEqual(body["reporter_email"], "guest@example.com")
        self.assertEqual(body["category"], BugReportCategory.UI_LAYOUT)
        self.assertEqual(body["status"], BugReportStatus.OPEN)

        report = BugReport.objects.get(id=body["id"])
        self.assertIsNone(report.reporter_id)
        self.assertEqual(report.page_url, "https://passiffy.local/tickets")
        self.assertTrue(
            AuditLog.objects.filter(
                action="bug_report.create",
                target_id=str(report.id),
                actor__isnull=True,
            ).exists()
        )

    def test_authenticated_submission_attaches_reporter(self):
        from core.models import BugReport

        headers = self._auth_header(self.student.email)
        res = self.client.post(
            "/api/bug-reports",
            data=json.dumps(
                {
                    "category": "tickets_qr",
                    "title": "QR pass not scanning",
                    "description": "Scanner rejects a valid ticket QR code from the My Tickets screen.",
                }
            ),
            content_type="application/json",
            REMOTE_ADDR="10.0.0.2",
            **headers,
        )
        self.assertEqual(res.status_code, 201, res.content)
        body = res.json()
        self.assertEqual(body["reporter_id"], str(self.student.id))
        self.assertEqual(body["reporter_name"], self.student.full_name)
        self.assertEqual(body["reporter_email"], self.student.email)

        report = BugReport.objects.get(id=body["id"])
        self.assertEqual(report.reporter_id, self.student.id)
        self.assertTrue(
            AuditLog.objects.filter(
                action="bug_report.create",
                target_id=str(report.id),
                actor_id=self.student.id,
            ).exists()
        )

    def test_screenshot_upload_validation(self):
        import tempfile
        from django.core.files.uploadedfile import SimpleUploadedFile
        from django.test import override_settings

        with tempfile.TemporaryDirectory() as tmp_media:
            with override_settings(
                MEDIA_ROOT=tmp_media,
                SUPABASE_URL="",
                SUPABASE_SERVICE_ROLE_KEY="",
            ):
                # Valid PNG upload
                valid_png = self._make_png_file("bug.png")
                ok_res = self.client.post(
                    "/api/bug-reports",
                    data={
                        "category": "payments",
                        "title": "Payment proof button clipped",
                        "description": "Screenshot attached showing the clipped upload button on checkout.",
                        "screenshot": valid_png,
                    },
                    REMOTE_ADDR="10.0.0.3",
                )
                self.assertEqual(ok_res.status_code, 201, ok_res.content)
                self.assertTrue(ok_res.json()["screenshot_url"])

                # Disallowed SVG disguised as upload
                svg_file = SimpleUploadedFile(
                    "bad.svg",
                    b"<svg xmlns='http://www.w3.org/2000/svg'></svg>",
                    content_type="image/svg+xml",
                )
                bad_res = self.client.post(
                    "/api/bug-reports",
                    data={
                        "category": "other",
                        "title": "Bad attachment test",
                        "description": "Attempting to upload an SVG file should fail validation.",
                        "screenshot": svg_file,
                    },
                    REMOTE_ADDR="10.0.0.3",
                )
                self.assertEqual(bad_res.status_code, 400, bad_res.content)

                # Oversized > 5 MB file
                oversized = self._make_png_file("huge.png", size_bytes=5 * 1024 * 1024 + 10)
                big_res = self.client.post(
                    "/api/bug-reports",
                    data={
                        "category": "other",
                        "title": "Oversized screenshot test",
                        "description": "Attempting to upload a file over 5 MB should be rejected.",
                        "screenshot": oversized,
                    },
                    REMOTE_ADDR="10.0.0.3",
                )
                self.assertEqual(big_res.status_code, 413, big_res.content)

    def test_honeypot_rejection(self):
        from core.models import BugReport

        res = self.client.post(
            "/api/bug-reports",
            data=json.dumps(
                {
                    "category": "other",
                    "title": "Spam submission",
                    "description": "This spam bot filled in the hidden website field.",
                    "website": "https://spam.example.com",
                }
            ),
            content_type="application/json",
            REMOTE_ADDR="10.0.0.4",
        )
        self.assertEqual(res.status_code, 400, res.content)
        self.assertEqual(BugReport.objects.count(), 0)

    def test_ip_rate_limiting(self):
        payload = {
            "category": "other",
            "title": "Rate limit check",
            "description": "Testing the IP-based rate limit on public bug report submissions.",
        }
        for i in range(5):
            res = self.client.post(
                "/api/bug-reports",
                data=json.dumps({**payload, "title": f"Rate limit check {i}"}),
                content_type="application/json",
                REMOTE_ADDR="10.0.0.5",
            )
            self.assertEqual(res.status_code, 201, res.content)

        # 6th from same IP is rejected
        blocked = self.client.post(
            "/api/bug-reports",
            data=json.dumps({**payload, "title": "Rate limit blocked"}),
            content_type="application/json",
            REMOTE_ADDR="10.0.0.5",
        )
        self.assertEqual(blocked.status_code, 429, blocked.content)

        # Different IP still succeeds
        other_ip = self.client.post(
            "/api/bug-reports",
            data=json.dumps({**payload, "title": "Other IP allowed"}),
            content_type="application/json",
            REMOTE_ADDR="10.0.0.6",
        )
        self.assertEqual(other_ip.status_code, 201, other_ip.content)

    def test_validation_errors(self):
        cases = [
            {"category": "other", "title": "Hi", "description": "Valid description here."},
            {"category": "other", "title": "Valid title", "description": "Short"},
            {"category": "invalid_cat", "title": "Valid title", "description": "Valid description here."},
            {
                "category": "other",
                "title": "Valid title",
                "description": "Valid description here.",
                "reporter_email": "not-an-email",
            },
        ]
        for idx, body in enumerate(cases):
            res = self.client.post(
                "/api/bug-reports",
                data=json.dumps(body),
                content_type="application/json",
                REMOTE_ADDR=f"10.0.1.{idx}",
            )
            self.assertEqual(res.status_code, 400, f"Case {idx} failed: {res.status_code} {res.content}")

    def test_admin_only_listing_and_status_updates(self):
        create_res = self.client.post(
            "/api/bug-reports",
            data=json.dumps(
                {
                    "category": "permissions",
                    "title": "Cannot view logs page",
                    "description": "Seeing an unexpected error message when opening the logs page.",
                }
            ),
            content_type="application/json",
            REMOTE_ADDR="10.0.0.9",
        )
        self.assertEqual(create_res.status_code, 201, create_res.content)
        report_id = create_res.json()["id"]

        # Guest -> 401
        self.assertEqual(self.client.get("/api/bug-reports").status_code, 401)
        self.assertEqual(
            self.client.patch(
                f"/api/bug-reports/{report_id}",
                data=json.dumps({"status": "in_progress"}),
                content_type="application/json",
            ).status_code,
            401,
        )

        # Student -> 403
        student_hdr = self._auth_header(self.student.email)
        self.assertEqual(self.client.get("/api/bug-reports", **student_hdr).status_code, 403)
        self.assertEqual(
            self.client.patch(
                f"/api/bug-reports/{report_id}",
                data=json.dumps({"status": "in_progress"}),
                content_type="application/json",
                **student_hdr,
            ).status_code,
            403,
        )

        # Teacher -> 403
        teacher_hdr = self._auth_header(self.teacher.email)
        self.assertEqual(self.client.get("/api/bug-reports", **teacher_hdr).status_code, 403)
        self.assertEqual(
            self.client.patch(
                f"/api/bug-reports/{report_id}",
                data=json.dumps({"status": "in_progress"}),
                content_type="application/json",
                **teacher_hdr,
            ).status_code,
            403,
        )

        # Admin -> 200 list and status update
        admin_hdr = self._auth_header(self.admin.email)
        list_res = self.client.get("/api/bug-reports", **admin_hdr)
        self.assertEqual(list_res.status_code, 200, list_res.content)
        self.assertEqual(list_res.json()["total"], 1)

        patch_res = self.client.patch(
            f"/api/bug-reports/{report_id}",
            data=json.dumps({"status": "resolved"}),
            content_type="application/json",
            **admin_hdr,
        )
        self.assertEqual(patch_res.status_code, 200, patch_res.content)
        self.assertEqual(patch_res.json()["status"], "resolved")
        self.assertTrue(
            AuditLog.objects.filter(
                action="bug_report.status_update",
                target_id=report_id,
                actor_id=self.admin.id,
            ).exists()
        )




class SecurityPerformance3NFRegressionTests(TestCase):
    """Focused regression tests for Critical/High security, concurrency, RLS, and 3NF fixes."""

    def setUp(self):
        from django.core.cache import caches as _caches
        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.dept = Community.objects.get(slug="computer-science")
        self.other_dept = Community.objects.get(slug="commerce")

        self.admin = Profile.objects.create_superuser(
            email="sec.admin@example.com",
            password="StrongPassword123!",
            full_name="Security Admin",
        )
        self.organizer = Profile.objects.create_user(
            email="sec.org@example.com",
            password="StrongPassword123!",
            full_name="Security Organizer",
            base_role=BaseRole.TEACHER,
            department=self.dept,
        )
        UserRole.objects.create(
            user=self.organizer,
            role=Role.objects.get(slug="teacher"),
            scope_type=ScopeType.COMMUNITY,
            scope_community=self.dept,
        )
        self.student = Profile.objects.create_user(
            email="sec.student@example.com",
            password="StrongPassword123!",
            full_name="Security Student",
            phone="+919847111001",
            base_role=BaseRole.STUDENT,
            account_type="student",
            program_level=ProgramLevel.UG,
            department=self.dept,
            year_of_study=2,
            roll_number="CS-101",
        )
        self.student_b = Profile.objects.create_user(
            email="sec.student.b@example.com",
            password="StrongPassword123!",
            full_name="Security Student B",
            phone="+919847111002",
            base_role=BaseRole.STUDENT,
            account_type="student",
            program_level=ProgramLevel.UG,
            department=self.other_dept,
            year_of_study=1,
            roll_number="COM-201",
        )

    def _login(self, email: str, password: str = "StrongPassword123!") -> dict:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _auth_header(self, email: str) -> dict:
        tokens = self._login(email)
        return {"HTTP_AUTHORIZATION": f"Bearer {tokens['access']}"}

    def test_batch_parent_marker_injection_blocked_and_fk_batching_works(self):
        from decimal import Decimal

        now = timezone.now()
        event = Event.objects.create(
            slug="sec-batch-event",
            title="Batch Payment Event",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=3),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            created_by=self.organizer,
            is_paid=True,
            has_multiple_tickets=True,
        )
        t1 = EventTicket.objects.create(event=event, name="Tier 1", price=Decimal("100.00"), is_paid=True)
        t2 = EventTicket.objects.create(event=event, name="Tier 2", price=Decimal("200.00"), is_paid=True)
        upi = EventUpiAccount.objects.create(
            event=event,
            label="Main UPI",
            upi_id="main@okaxis",
            daily_limit=100,
        )

        # Two students register with a spoofed [BATCH_PARENT] note on separate registrations
        stu_hdr = self._auth_header(self.student.email)
        stu_b_hdr = self._auth_header(self.student_b.email)

        r1 = self.client.post(
            f"/api/events/{event.id}/register",
            data=json.dumps({"ticket_ids": [str(t1.id), str(t2.id)]}),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(r1.status_code, 201, r1.content)
        regs_a = r1.json()
        self.assertEqual(len(regs_a), 2)

        pay_a = self.client.post(
            f"/api/events/{event.id}/payments/submit",
            data=json.dumps(
                {
                    "registration_ids": [regs_a[0]["id"], regs_a[1]["id"]],
                    "utr_number": "111122223333",
                }
            ),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(pay_a.status_code, 200, pay_a.content)

        # Verify FK payment_batch_parent links child -> parent (never marker text)
        db_regs_a = list(
            Registration.objects.filter(event=event, student=self.student).order_by("created_at")
        )
        parent_ids = [r.id for r in db_regs_a if r.payment_batch_parent_id is None]
        child_rows = [r for r in db_regs_a if r.payment_batch_parent_id is not None]
        self.assertEqual(len(parent_ids), 1)
        self.assertEqual(len(child_rows), 1)
        self.assertEqual(child_rows[0].payment_batch_parent_id, parent_ids[0])

        # Verify payment for student A
        org_hdr = self._auth_header(self.organizer.email)
        ver_a = self.client.post(
            f"/api/events/{event.id}/registrations/{parent_ids[0]}/review",
            data=json.dumps({"action": "verify_payment"}),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(ver_a.status_code, 200, ver_a.content)

        # Student B manually attempts to inject "[BATCH_PARENT]" marker
        r_b = self.client.post(
            f"/api/events/{event.id}/register",
            data=json.dumps({"ticket_ids": [str(t1.id)]}),
            content_type="application/json",
            **stu_b_hdr,
        )
        self.assertEqual(r_b.status_code, 201, r_b.content)
        reg_b_id = r_b.json()[0]["id"]
        Registration.objects.filter(id=reg_b_id).update(
            payment_note="[BATCH_PARENT]",
            utr_number="444455556666",
            status=RegistrationStatus.PAYMENT_PENDING,
            assigned_upi=upi,
        )

        # Verification queue must count student B's ₹100 despite spoofed note
        q_res = self.client.get(f"/api/events/{event.id}/verification-queue", **org_hdr)
        self.assertEqual(q_res.status_code, 200, q_res.content)
        q_data = q_res.json()
        self.assertEqual(Decimal(str(q_data["verified_total"])), Decimal("300.00"))
        self.assertEqual(Decimal(str(q_data["pending_total"])), Decimal("100.00"))

    def test_patch_auth_me_blocks_non_admin_privilege_escalation(self):
        stu_hdr = self._auth_header(self.student.email)

        for field_payload in (
            {"department_id": str(self.other_dept.id)},
            {"department": self.other_dept.name},
            {"account_type": "staff"},
            {"designation": "hod"},
            {"staff_id": "EMP-FAKE-1"},
        ):
            res = self.client.patch(
                "/api/auth/me",
                data=json.dumps(field_payload),
                content_type="application/json",
                **stu_hdr,
            )
            self.assertEqual(res.status_code, 403, f"{field_payload} returned {res.status_code}: {res.content}")

        self.student.refresh_from_db()
        self.assertEqual(self.student.department_id, self.dept.id)
        self.assertEqual(self.student.account_type, "student")
        self.assertIsNone(self.student.designation)
        self.assertIsNone(self.student.staff_id)

        # Safe self-service fields continue to succeed
        ok = self.client.patch(
            "/api/auth/me",
            data=json.dumps({"full_name": "Updated Student Name", "roll_number": "CS-999"}),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(ok.status_code, 200, ok.content)
        self.student.refresh_from_db()
        self.assertEqual(self.student.full_name, "Updated Student Name")
        self.assertEqual(self.student.roll_number, "CS-999")

    def test_draft_event_guest_lookup_manual_reg_and_template_preview_locked_down(self):
        now = timezone.now()
        draft = Event.objects.create(
            slug="sec-draft-student-event",
            title="Student Draft Event",
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=2),
            community=self.dept,
            status=EventStatus.DRAFT,
            created_by=self.student,
        )
        stu_hdr = self._auth_header(self.student.email)

        self.assertEqual(
            self.client.get(
                f"/api/events/{draft.id}/guests/lookup?email={self.student_b.email}",
                **stu_hdr,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{draft.id}/registrations/manual",
                data=json.dumps({"email": "new.walkin@example.com", "full_name": "Walkin"}),
                content_type="application/json",
                **stu_hdr,
            ).status_code,
            403,
        )

        # Published event: organizer cannot IDOR non-registrant student_id or relay email
        pub = Event.objects.create(
            slug="sec-pub-preview-event",
            title="Published Preview Event",
            start_at=now + timedelta(days=4),
            end_at=now + timedelta(days=4, hours=2),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            created_by=self.organizer,
        )
        org_hdr = self._auth_header(self.organizer.email)
        idor_res = self.client.post(
            f"/api/events/{pub.id}/templates/preview",
            data=json.dumps({"kind": "ticket", "student_id": str(self.student_b.id)}),
            content_type="application/json",
            **org_hdr,
        )
        self.assertIn(idor_res.status_code, (403, 404), idor_res.content)

        relay_res = self.client.post(
            f"/api/events/{pub.id}/templates/preview",
            data=json.dumps(
                {
                    "kind": "ticket",
                    "send_test_email": True,
                    "test_email": "victim.outside@example.com",
                }
            ),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(relay_res.status_code, 403, relay_res.content)

    def test_stored_xss_sanitization_and_unsafe_url_rejection(self):
        now = timezone.now()
        org_hdr = self._auth_header(self.organizer.email)

        ev_res = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Sanitized Event",
                    "community_id": str(self.dept.id),
                    "description_rich_html": '<script>alert(1)</script><p onclick="x()">Hello</p>',
                    "start_at": (now + timedelta(days=5)).isoformat(),
                    "end_at": (now + timedelta(days=5, hours=2)).isoformat(),
                    "publish": True,
                }
            ),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(ev_res.status_code, 201, ev_res.content)
        html = ev_res.json()["description_rich_html"]
        self.assertNotIn("<script", html.lower())
        self.assertNotIn("onclick", html.lower())
        self.assertIn("<p>Hello</p>", html)

        # Unsafe meeting_url
        bad_meet = self.client.post(
            "/api/events/",
            data=json.dumps(
                {
                    "title": "Bad Meet",
                    "community_id": str(self.dept.id),
                    "event_mode": "online",
                    "meeting_url": "javascript:alert(1)",
                    "start_at": (now + timedelta(days=6)).isoformat(),
                    "end_at": (now + timedelta(days=6, hours=2)).isoformat(),
                    "publish": False,
                }
            ),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(bad_meet.status_code, 400, bad_meet.content)

        # Unsafe social_links_json
        bad_social = self.client.patch(
            f"/api/events/{ev_res.json()['id']}",
            data=json.dumps({"social_links_json": {"website": "javascript:alert(2)"}}),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(bad_social.status_code, 400, bad_social.content)

        # Unsafe media_links_json
        bad_media = self.client.patch(
            f"/api/events/{ev_res.json()['id']}",
            data=json.dumps(
                {"media_links_json": [{"label": "Bad", "url": "data:text/html,<script>1</script>"}]}
            ),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(bad_media.status_code, 400, bad_media.content)

        # Unsafe BugReport page_url
        bad_bug = self.client.post(
            "/api/bug-reports",
            data={
                "category": "other",
                "title": "Bad URL bug",
                "description": "Testing unsafe page_url rejection on bug report endpoint.",
                "page_url": "javascript:alert(1)",
            },
        )
        self.assertEqual(bad_bug.status_code, 400, bad_bug.content)

    def test_qr_cooldown_amount_snapshot_immutability_and_ticket_protect(self):
        from decimal import Decimal

        now = timezone.now()
        event = Event.objects.create(
            slug="sec-qr-snapshot-event",
            title="QR Snapshot Event",
            start_at=now + timedelta(days=1),
            end_at=now + timedelta(days=1, hours=4),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            created_by=self.organizer,
            attendance_mode=AttendanceMode.DUAL,
            is_paid=True,
            has_multiple_tickets=True,
        )
        ticket = EventTicket.objects.create(
            event=event,
            name="Standard Pass",
            price=Decimal("250.00"),
            is_paid=True,
            capacity=10,
        )
        EventUpiAccount.objects.create(
            event=event,
            label="UPI 1",
            upi_id="upi1@okaxis",
            daily_limit=50,
        )

        stu_hdr = self._auth_header(self.student.email)
        org_hdr = self._auth_header(self.organizer.email)

        reg_res = self.client.post(
            f"/api/events/{event.id}/register",
            data=json.dumps({"ticket_ids": [str(ticket.id)]}),
            content_type="application/json",
            **stu_hdr,
        )
        self.assertEqual(reg_res.status_code, 201, reg_res.content)
        reg_id = reg_res.json()[0]["id"]
        reg = Registration.objects.get(id=reg_id)
        self.assertEqual(reg.amount_snapshot, Decimal("250.00"))

        # Price change must NOT mutate existing registration's amount_snapshot
        ticket.price = Decimal("500.00")
        ticket.save(update_fields=["price"])
        reg.refresh_from_db()
        self.assertEqual(reg.amount_snapshot, Decimal("250.00"))

        # Deleting a referenced ticket must return 409 (PROTECT)
        del_ticket = self.client.delete(
            f"/api/events/{event.id}/tickets/{ticket.id}",
            **org_hdr,
        )
        self.assertEqual(del_ticket.status_code, 409, del_ticket.content)

        # Verify payment so QR token is issued, then scan twice within 5 minutes in auto mode
        reg.utr_number = "999988887777"
        reg.save(update_fields=["utr_number"])
        ver_res = self.client.post(
            f"/api/events/{event.id}/registrations/{reg.id}/review",
            data=json.dumps({"action": "verify_payment"}),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(ver_res.status_code, 200, ver_res.content)
        reg.refresh_from_db()
        self.assertTrue(reg.qr_token)
        self.assertGreaterEqual(len(reg.qr_token), 32)

        scan1 = self.client.post(
            f"/api/events/{event.id}/attendance/scan",
            data=json.dumps({"qr_token": reg.qr_token, "session": "auto"}),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(scan1.status_code, 200, scan1.content)
        self.assertEqual(scan1.json()["outcome"], "partial")

        scan2 = self.client.post(
            f"/api/events/{event.id}/attendance/scan",
            data=json.dumps({"qr_token": reg.qr_token, "session": "auto"}),
            content_type="application/json",
            **org_hdr,
        )
        self.assertEqual(scan2.status_code, 409, scan2.content)
        self.assertTrue(scan2.json()["already_scanned"])
        self.assertEqual(scan2.json()["outcome"], "already_scanned_session")
        self.assertIn("just scanned", scan2.json()["detail"].lower())
        reg.refresh_from_db()
        self.assertIsNotNone(reg.morning_scanned_at)
        self.assertIsNone(reg.afternoon_scanned_at)
        self.assertNotEqual(reg.status, RegistrationStatus.ATTENDED)

    def test_token_version_revocation_on_logout_and_deactivated_refresh_blocked(self):
        tokens = self._login(self.student.email)
        access = tokens["access"]
        refresh = tokens["refresh"]

        # Logout bumps token_version and revokes existing access & refresh tokens
        logout_res = self.client.post(
            "/api/auth/logout",
            HTTP_AUTHORIZATION=f"Bearer {access}",
        )
        self.assertEqual(logout_res.status_code, 200, logout_res.content)

        self.assertEqual(
            self.client.get(
                "/api/auth/me",
                HTTP_AUTHORIZATION=f"Bearer {access}",
            ).status_code,
            401,
        )
        self.assertEqual(
            self.client.post(
                "/api/auth/refresh",
                data=json.dumps({"refresh": refresh}),
                content_type="application/json",
            ).status_code,
            401,
        )

        # Deactivated user refresh must return 401 even with a freshly minted refresh token
        fresh = self._login(self.student_b.email)
        self.student_b.is_active = False
        self.student_b.save(update_fields=["is_active"])
        self.assertEqual(
            self.client.post(
                "/api/auth/refresh",
                data=json.dumps({"refresh": fresh["refresh"]}),
                content_type="application/json",
            ).status_code,
            401,
        )

    def test_enable_rls_and_revoke_all_on_postgresql(self):
        from unittest.mock import MagicMock, patch
        from core.services.rls import enable_rls_on_public_tables

        executed: list[str] = []
        mock_cursor = MagicMock()
        mock_cursor.__enter__.return_value = mock_cursor
        mock_cursor.__exit__.return_value = False

        def _exec(sql, params=None):
            executed.append(str(sql))

        mock_cursor.execute.side_effect = _exec
        mock_cursor.fetchall.side_effect = [
            [("core_event",), ("core_profile",)],  # tables in public schema
            [("anon",), ("authenticated",)],  # supabase roles
            [],  # pg_policies check
        ]

        mock_conn = MagicMock()
        mock_conn.vendor = "postgresql"
        mock_conn.ops.quote_name.side_effect = lambda name: f'"{name}"'
        mock_conn.cursor.return_value = mock_cursor

        with patch("core.services.rls.connections", {"default": mock_conn}):
            enable_rls_on_public_tables()

        joined = "\n".join(executed)
        self.assertIn("ENABLE ROW LEVEL SECURITY", joined)
        self.assertIn('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "anon", "authenticated"', joined)
        self.assertIn('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM "anon", "authenticated"', joined)
        self.assertIn("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL", joined)

    def test_ssrf_guards_and_reportlab_xml_escaping(self):
        from core.services.pdf_certs import load_media_bytes
        from core.services.pdf_documents import (
            compute_attendance_breakdown,
            generate_event_report_pdf,
        )

        for blocked_url in (
            "http://127.0.0.1/secret",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/internal",
            "/media/payments/receipt.png",
        ):
            self.assertIsNone(load_media_bytes(blocked_url)[0], f"Expected SSRF block for {blocked_url}")

        now = timezone.now()
        event = Event.objects.create(
            slug="sec-reportlab-escape",
            title='Tech <Talk> & "Workshop"',
            venue="Hall A & B <Main>",
            start_at=now - timedelta(days=1),
            end_at=now - timedelta(days=1) + timedelta(hours=2),
            community=self.dept,
            status=EventStatus.COMPLETED,
            created_by=self.organizer,
        )
        Registration.objects.create(
            event=event,
            student=self.student,
            status=RegistrationStatus.ATTENDED,
            qr_token="A" * 32,
            morning_scanned_at=now - timedelta(days=1),
        )
        report = EventReport.objects.create(
            event=event,
            answers_json={
                "summary": "Students learned <SQL> & XSS safety!",
                "objectives": "Q&A <script>alert(1)</script>",
            },
            created_by=self.organizer,
        )
        pdf_bytes = generate_event_report_pdf(
            event,
            report,
            compute_attendance_breakdown(event),
        )
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))

    def test_query_count_bounds_auth_me_and_event_detail(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        now = timezone.now()
        event = Event.objects.create(
            slug="sec-query-bounds",
            title="Query Bounds Event",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=2),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            created_by=self.organizer,
        )
        event.sync_social_links({"website": "https://example.com"})
        event.sync_media_links([{"label": "Gallery", "url": "https://example.com/photos", "type": "photo"}])
        stu_hdr = self._auth_header(self.student.email)

        with CaptureQueriesContext(connection) as me_ctx:
            me_res = self.client.get("/api/auth/me", **stu_hdr)
        self.assertEqual(me_res.status_code, 200, me_res.content)
        self.assertLessEqual(len(me_ctx), 10, f"/api/auth/me ran {len(me_ctx)} queries")

        with CaptureQueriesContext(connection) as ev_ctx:
            ev_res = self.client.get(f"/api/events/by-slug/{event.slug}", **stu_hdr)
        self.assertEqual(ev_res.status_code, 200, ev_res.content)
        self.assertLessEqual(len(ev_ctx), 12, f"/api/events/by-slug ran {len(ev_ctx)} queries")


class WaitlistApprovalAndCreatorRbacTests(TestCase):
    def setUp(self):
        from django.core.cache import caches as _caches

        _caches["ratelimit"].clear()
        _caches["default"].clear()
        self.client = Client()
        seed_builtin_roles()
        seed_starter_communities()
        self.dept, _ = Community.objects.get_or_create(
            slug="bca",
            defaults={
                "name": "BCA",
                "kind": CommunityKind.DEPARTMENT,
                "is_active": True,
            },
        )
        self.admin = Profile.objects.create_superuser(
            email="wl.admin@example.com",
            password="Password123!",
            full_name="Waitlist Admin",
        )
        self.creator = Profile.objects.create_user(
            email="wl.creator@example.com",
            password="Password123!",
            full_name="Creator Student",
            department=self.dept,
            base_role=BaseRole.STUDENT,
        )
        self.other_student = Profile.objects.create_user(
            email="wl.other@example.com",
            password="Password123!",
            full_name="Other Student",
            department=self.dept,
            base_role=BaseRole.STUDENT,
        )
        self.suni = Profile.objects.create_user(
            email="suni@example.com",
            password="Password123!",
            full_name="Suni",
            department=self.dept,
            base_role=BaseRole.STUDENT,
        )
        self.editor = Profile.objects.create_user(
            email="wl.editor@example.com",
            password="Password123!",
            full_name="Editor Student",
            department=self.dept,
            base_role=BaseRole.STUDENT,
        )
        student_role = Role.objects.get(slug="student")
        for u in (self.creator, self.other_student, self.suni, self.editor):
            UserRole.objects.get_or_create(
                user=u, role=student_role, scope_type=ScopeType.GLOBAL
            )

        now = timezone.now()
        self.free_event = Event.objects.create(
            slug="wl-free-event",
            title="Free Waitlist Event",
            start_at=now + timedelta(days=2),
            end_at=now + timedelta(days=2, hours=3),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            enable_waitlist=True,
            is_paid=False,
            created_by=self.creator,
        )
        self.other_event = Event.objects.create(
            slug="wl-other-event",
            title="Other Student Event",
            start_at=now + timedelta(days=4),
            end_at=now + timedelta(days=4, hours=3),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            enable_waitlist=True,
            is_paid=False,
            created_by=self.other_student,
        )
        EventCollaborator.objects.create(
            event=self.free_event,
            email=self.editor.email,
            user=self.editor,
            event_role=CollaboratorRole.EDITOR,
            added_by=self.admin,
        )

    def _auth_header(self, email: str, password: str = "Password123!") -> dict:
        res = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": email, "password": password}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        return {"HTTP_AUTHORIZATION": f"Bearer {res.json()['access']}"}

    def test_admin_approves_free_waitlisted_guest_with_safe_select_for_update(self):
        from django.db.models import QuerySet
        from django.test import override_settings
        from unittest.mock import patch

        reg = Registration.objects.create(
            event=self.free_event,
            student=self.suni,
            amount_snapshot=0,
            status=RegistrationStatus.WAITLISTED,
        )
        admin_hdr = self._auth_header(self.admin.email)
        sfu_calls = []
        orig_sfu = QuerySet.select_for_update

        def spy_sfu(qs, *args, **kwargs):
            sfu_calls.append((qs.model.__name__, kwargs.get("of")))
            return orig_sfu(qs, *args, **kwargs)

        with override_settings(ENABLE_NON_AUTH_EMAILS=False):
            with patch.object(QuerySet, "select_for_update", new=spy_sfu):
                res = self.client.post(
                    f"/api/events/{self.free_event.id}/registrations/{reg.id}/review",
                    data=json.dumps({"action": "approve_waitlist"}),
                    content_type="application/json",
                    **admin_hdr,
                )

        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["status"], "registered")
        self.assertEqual(body["student_name"], "Suni")
        self.assertTrue(body["qr_token"])
        self.assertIn(("Registration", ("self",)), sfu_calls)

        reg.refresh_from_db()
        self.assertEqual(reg.status, RegistrationStatus.REGISTERED)
        self.assertEqual(reg.qr_token, body["qr_token"])

    def test_creator_and_editor_waitlist_rbac_vs_non_creator_and_payment_verify(self):
        reg_approve = Registration.objects.create(
            event=self.free_event,
            student=self.suni,
            amount_snapshot=0,
            status=RegistrationStatus.WAITLISTED,
        )
        reg_reject = Registration.objects.create(
            event=self.free_event,
            student=self.other_student,
            amount_snapshot=0,
            status=RegistrationStatus.WAITLISTED,
        )
        paid_reg = Registration.objects.create(
            event=self.free_event,
            student=self.editor,
            amount_snapshot=100,
            status=RegistrationStatus.PAYMENT_PENDING,
        )
        other_event_reg = Registration.objects.create(
            event=self.other_event,
            student=self.suni,
            amount_snapshot=0,
            status=RegistrationStatus.WAITLISTED,
        )

        creator_hdr = self._auth_header(self.creator.email)
        other_hdr = self._auth_header(self.other_student.email)
        editor_hdr = self._auth_header(self.editor.email)

        # Creator has full event-level flags on own published event, and False for approve/publish_direct
        creator_det = self.client.get(
            f"/api/events/by-slug/{self.free_event.slug}", **creator_hdr
        )
        self.assertEqual(creator_det.status_code, 200, creator_det.content)
        creator_body = creator_det.json()
        for flag in (
            "can_edit",
            "can_delete",
            "can_manage_collaborators",
            "can_scan",
            "can_verify",
            "can_customize_templates",
            "can_manage_certificates",
            "can_generate_od",
            "can_create_report",
        ):
            self.assertTrue(creator_body[flag], f"Expected {flag}=True for event creator")
        self.assertFalse(creator_body["can_approve"])
        self.assertFalse(creator_body["can_publish_direct"])

        other_det = self.client.get(
            f"/api/events/by-slug/{self.free_event.slug}", **other_hdr
        )
        self.assertEqual(other_det.status_code, 200, other_det.content)
        other_body = other_det.json()
        for flag in (
            "can_edit",
            "can_delete",
            "can_manage_collaborators",
            "can_scan",
            "can_verify",
            "can_customize_templates",
            "can_manage_certificates",
            "can_generate_od",
            "can_create_report",
        ):
            self.assertFalse(other_body[flag], f"Expected {flag}=False for non-creator")

        # Non-creator cannot approve or reject waitlist on creator's event
        self.assertEqual(
            self.client.post(
                f"/api/events/{self.free_event.id}/registrations/{reg_approve.id}/review",
                data=json.dumps({"action": "approve_waitlist"}),
                content_type="application/json",
                **other_hdr,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/events/{self.free_event.id}/registrations/{reg_reject.id}/review",
                data=json.dumps({"action": "reject_waitlist"}),
                content_type="application/json",
                **other_hdr,
            ).status_code,
            403,
        )

        # Creator can approve and reject waitlisted guests on own event
        approve_res = self.client.post(
            f"/api/events/{self.free_event.id}/registrations/{reg_approve.id}/review",
            data=json.dumps({"action": "approve_waitlist"}),
            content_type="application/json",
            **creator_hdr,
        )
        self.assertEqual(approve_res.status_code, 200, approve_res.content)
        self.assertEqual(approve_res.json()["status"], "registered")
        self.assertTrue(approve_res.json()["qr_token"])

        reject_res = self.client.post(
            f"/api/events/{self.free_event.id}/registrations/{reg_reject.id}/review",
            data=json.dumps({"action": "reject_waitlist", "note": "Capacity full"}),
            content_type="application/json",
            **creator_hdr,
        )
        self.assertEqual(reject_res.status_code, 200, reject_res.content)
        self.assertEqual(reject_res.json()["status"], "rejected")

        # Creator can verify payment, reject payment, scan QR, manual check-in override,
        # manage collaborators, templates, OD letters, reports, edit, and delete on own event
        ver_pay = self.client.post(
            f"/api/events/{self.free_event.id}/registrations/{paid_reg.id}/review",
            data=json.dumps({"action": "verify_payment"}),
            content_type="application/json",
            **creator_hdr,
        )
        self.assertEqual(ver_pay.status_code, 200, ver_pay.content)
        self.assertEqual(ver_pay.json()["status"], "registered")
        self.assertTrue(ver_pay.json()["qr_token"])

        qr_scan = self.client.post(
            f"/api/events/{self.free_event.id}/attendance/scan",
            data=json.dumps(
                {"qr_token": approve_res.json()["qr_token"], "session": "auto", "source": "qr"}
            ),
            content_type="application/json",
            **creator_hdr,
        )
        self.assertEqual(qr_scan.status_code, 200, qr_scan.content)
        self.assertEqual(qr_scan.json()["status"], "attended")

        manual_scan = self.client.post(
            f"/api/events/{self.free_event.id}/attendance/scan",
            data=json.dumps(
                {"registration_id": str(paid_reg.id), "session": "auto", "source": "manual"}
            ),
            content_type="application/json",
            **creator_hdr,
        )
        self.assertEqual(manual_scan.status_code, 200, manual_scan.content)
        self.assertEqual(manual_scan.json()["status"], "attended")

        self.assertEqual(
            self.client.post(
                f"/api/events/{self.free_event.id}/collaborators",
                data=json.dumps({"email": self.suni.email, "event_role": "scanner"}),
                content_type="application/json",
                **creator_hdr,
            ).status_code,
            201,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.free_event.id}/templates",
                data=json.dumps({"ticket_config_json": {"preset": "collegiate"}}),
                content_type="application/json",
                **creator_hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(
                f"/api/events/{self.free_event.id}/od-letters/preview",
                **creator_hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.put(
                f"/api/events/{self.free_event.id}/report",
                data=json.dumps({"answers_json": {"summary": "Great event"}}),
                content_type="application/json",
                **creator_hdr,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/events/{self.free_event.id}",
                data=json.dumps({"venue": "Main Auditorium"}),
                content_type="application/json",
                **creator_hdr,
            ).status_code,
            200,
        )

        # Creator gets 403 on all management endpoints for another student's event
        other_paid_reg = Registration.objects.create(
            event=self.other_event,
            student=self.editor,
            amount_snapshot=100,
            status=RegistrationStatus.PAYMENT_PENDING,
        )
        other_confirmed_reg = Registration.objects.create(
            event=self.other_event,
            student=self.other_student,
            amount_snapshot=0,
            status=RegistrationStatus.REGISTERED,
            qr_token="EV-OTHER-QR-LOCKED",
        )
        for method, url, payload in (
            ("POST", f"/api/events/{self.other_event.id}/registrations/{other_event_reg.id}/review", {"action": "approve_waitlist"}),
            ("POST", f"/api/events/{self.other_event.id}/registrations/{other_paid_reg.id}/review", {"action": "verify_payment"}),
            ("POST", f"/api/events/{self.other_event.id}/attendance/scan", {"qr_token": other_confirmed_reg.qr_token, "session": "auto", "source": "qr"}),
            ("POST", f"/api/events/{self.other_event.id}/attendance/scan", {"registration_id": str(other_confirmed_reg.id), "session": "auto", "source": "manual"}),
            ("POST", f"/api/events/{self.other_event.id}/collaborators", {"email": self.suni.email, "event_role": "scanner"}),
            ("PATCH", f"/api/events/{self.other_event.id}/templates", {"ticket_config_json": {"preset": "collegiate"}}),
            ("PUT", f"/api/events/{self.other_event.id}/report", {"answers_json": {"summary": "Blocked"}}),
            ("PATCH", f"/api/events/{self.other_event.id}", {"venue": "Blocked"}),
            ("DELETE", f"/api/events/{self.other_event.id}", None),
        ):
            if method == "POST":
                r = self.client.post(url, data=json.dumps(payload), content_type="application/json", **creator_hdr)
            elif method == "PATCH":
                r = self.client.patch(url, data=json.dumps(payload), content_type="application/json", **creator_hdr)
            elif method == "PUT":
                r = self.client.put(url, data=json.dumps(payload), content_type="application/json", **creator_hdr)
            else:
                r = self.client.delete(url, **creator_hdr)
            self.assertEqual(r.status_code, 403, f"Expected 403 for {method} {url}, got {r.status_code}: {r.content}")

        # Creator can delete their own event
        self.assertEqual(
            self.client.delete(
                f"/api/events/{self.free_event.id}",
                **creator_hdr,
            ).status_code,
            200,
        )

        # Recreate event-scoped collaborator check on a fresh event
        collab_ev = Event.objects.create(
            slug="wl-collab-event",
            title="Collab Waitlist Event",
            start_at=timezone.now() + timedelta(days=5),
            end_at=timezone.now() + timedelta(days=5, hours=3),
            community=self.dept,
            status=EventStatus.PUBLISHED,
            enable_waitlist=True,
            is_paid=False,
            created_by=self.admin,
        )
        EventCollaborator.objects.create(
            event=collab_ev,
            email=self.editor.email,
            user=self.editor,
            event_role=CollaboratorRole.EDITOR,
            added_by=self.admin,
        )
        editor_reg = Registration.objects.create(
            event=collab_ev,
            student=self.editor,
            ticket=EventTicket.objects.create(
                event=collab_ev, name="General", price=0, is_paid=False
            ),
            amount_snapshot=0,
            status=RegistrationStatus.WAITLISTED,
        )
        editor_approve = self.client.post(
            f"/api/events/{collab_ev.id}/registrations/{editor_reg.id}/review",
            data=json.dumps({"action": "approve_waitlist"}),
            content_type="application/json",
            **editor_hdr,
        )
        self.assertEqual(editor_approve.status_code, 200, editor_approve.content)
        self.assertEqual(editor_approve.json()["status"], "registered")

        self.assertEqual(
            self.client.post(
                f"/api/events/{self.other_event.id}/registrations/{other_event_reg.id}/review",
                data=json.dumps({"action": "approve_waitlist"}),
                content_type="application/json",
                **editor_hdr,
            ).status_code,
            403,
        )
