import assert from "node:assert/strict";
import test from "node:test";
import {
  canApproveEventGuests,
  canManageOwnEvent,
  isEventCreator,
} from "../src/lib/permissions.ts";

test("isEventCreator matches strictly on created_by_id and user id", () => {
  assert.equal(isEventCreator({ created_by_id: "student-1" }, { id: "student-1" }), true);
  assert.equal(isEventCreator({ created_by_id: "student-1" }, { id: "student-2" }), false);
  assert.equal(isEventCreator({ created_by_id: null }, { id: "student-1" }), false);
  assert.equal(isEventCreator(null, { id: "student-1" }), false);
  assert.equal(isEventCreator({ created_by_id: "student-1" }, null), false);
});

test("canManageOwnEvent allows creator except while pending_approval", () => {
  for (const status of ["draft", "published", "completed", "rejected"]) {
    assert.equal(
      canManageOwnEvent({ created_by_id: "student-1", status }, { id: "student-1" }),
      true,
      `Expected true for creator on status=${status}`
    );
  }
  assert.equal(
    canManageOwnEvent(
      { created_by_id: "student-1", status: "pending_approval" },
      { id: "student-1" }
    ),
    false
  );
  assert.equal(
    canManageOwnEvent(
      { created_by_id: "student-1", status: "published" },
      { id: "student-2" }
    ),
    false
  );
  assert.equal(canManageOwnEvent(null, { id: "student-1" }), false);
  assert.equal(
    canManageOwnEvent({ created_by_id: "student-1", status: "published" }, undefined),
    false
  );
});

test("canApproveEventGuests allows event creator even when can_verify and can_edit are false", () => {
  const event = {
    created_by_id: "student-1",
    can_verify: false,
    can_edit: false,
  };
  assert.equal(canApproveEventGuests(event, { id: "student-1" }), true);
});

test("canApproveEventGuests allows non-creator with can_verify or can_edit", () => {
  assert.equal(
    canApproveEventGuests(
      { created_by_id: "student-1", can_verify: true, can_edit: false },
      { id: "admin-1" }
    ),
    true
  );
  assert.equal(
    canApproveEventGuests(
      { created_by_id: "student-1", can_verify: false, can_edit: true },
      { id: "editor-1" }
    ),
    true
  );
});

test("canApproveEventGuests denies non-creator student without verify or edit permissions", () => {
  const event = {
    created_by_id: "student-1",
    can_verify: false,
    can_edit: false,
  };
  assert.equal(canApproveEventGuests(event, { id: "student-2" }), false);
  assert.equal(canApproveEventGuests(event, null), false);
});

test("canApproveEventGuests returns false when event is null or undefined", () => {
  assert.equal(canApproveEventGuests(null, { id: "student-1" }), false);
  assert.equal(canApproveEventGuests(undefined, { id: "student-1" }), false);
});
