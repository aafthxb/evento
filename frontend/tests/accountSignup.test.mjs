import assert from "node:assert/strict";
import test from "node:test";
import {
  ALLOWED_STAFF_DESIGNATIONS,
  CSV_SAMPLE_HEADERS,
  FORBIDDEN_SIGNUP_ROLES,
  buildAccountCreatePayload,
  buildProfileUpdatePayload,
  buildSampleAccountsRows,
  buildSignupPayload,
  formatCsvString,
  formatOptionalRollNumber,
  isForbiddenRoleValue,
  isValidStaffDesignation,
  validateAccountFields,
} from "../src/lib/accountSignup.ts";

test("ALLOWED_STAFF_DESIGNATIONS contains only teacher, hod, principal (no admin/super_admin)", () => {
  assert.deepEqual([...ALLOWED_STAFF_DESIGNATIONS], ["teacher", "hod", "principal"]);
  for (const forbidden of FORBIDDEN_SIGNUP_ROLES) {
    assert.equal(isValidStaffDesignation(forbidden), false);
    assert.equal(isForbiddenRoleValue(forbidden), true);
  }
});

test("student signup requires roll_number, program_level, year_of_study, and department", () => {
  const missingRoll = validateAccountFields(
    {
      accountType: "student",
      fullName: "Aafthab Student",
      email: "stu@example.com",
      phone: "+919847000001",
      password: "SafePassword123!",
      programLevel: "UG",
      department: "BCA",
      yearOfStudy: 2,
      rollNumber: "",
    },
    { requireEmail: true, requirePassword: true }
  );
  assert.match(missingRoll ?? "", /roll number/i);

  const validStudent = {
    accountType: "student",
    fullName: "Aafthab Student",
    email: "stu@example.com",
    phone: "+919847000001",
    password: "SafePassword123!",
    programLevel: "UG",
    department: "BCA",
    yearOfStudy: 2,
    rollNumber: "7",
  };
  assert.equal(
    validateAccountFields(validStudent, { requireEmail: true, requirePassword: true }),
    null
  );
  const payload = buildSignupPayload(validStudent);
  assert.equal(payload.account_type, "student");
  assert.equal(payload.roll_number, "7");
  assert.equal(payload.program_level, "UG");
  assert.equal(payload.year_of_study, 2);
  assert.equal(payload.designation, null);
});

test("staff signup omits roll_number/program/year for teacher, hod, and principal", () => {
  for (const designation of ["teacher", "hod", "principal"]) {
    const fields = {
      accountType: "staff",
      fullName: `Staff ${designation}`,
      email: `${designation}@example.com`,
      phone: "+919847000010",
      password: "SafePassword123!",
      designation,
      department: designation === "principal" ? "" : "BCA",
      staffId: designation === "teacher" ? "emp-042" : "",
      rollNumber: "SHOULD-BE-CLEARED",
      programLevel: "UG",
      yearOfStudy: 3,
    };
    assert.equal(
      validateAccountFields(fields, { requireEmail: true, requirePassword: true }),
      null
    );
    const payload = buildSignupPayload(fields);
    assert.equal(payload.account_type, "staff");
    assert.equal(payload.designation, designation);
    assert.equal(payload.roll_number, null);
    assert.equal(payload.program_level, null);
    assert.equal(payload.year_of_study, null);
    assert.equal(payload.staff_id, designation === "teacher" ? "EMP-042" : null);
  }
});

test("rejects admin and super_admin in accountType or designation", () => {
  for (const bad of ["admin", "super_admin", "SUPER_ADMIN", "Admin"]) {
    assert.match(
      validateAccountFields({
        accountType: "staff",
        fullName: "Bad User",
        phone: "+919847000099",
        designation: bad,
        department: "BCA",
      }) ?? "",
      /not allowed/i
    );
    assert.match(
      validateAccountFields({
        accountType: bad,
        fullName: "Bad User",
        phone: "+919847000099",
      }) ?? "",
      /not allowed/i
    );
  }
});

test("buildProfileUpdatePayload clears student fields for staff updates", () => {
  const payload = buildProfileUpdatePayload({
    accountType: "staff",
    fullName: "Updated Teacher",
    phone: "+919847000022",
    designation: "teacher",
    department: "BCA",
    staffId: "fac-09",
    rollNumber: "OLD123",
    programLevel: "PG",
    yearOfStudy: 2,
  });
  assert.equal(payload.account_type, "staff");
  assert.equal(payload.designation, "teacher");
  assert.equal(payload.staff_id, "FAC-09");
  assert.equal(payload.roll_number, null);
  assert.equal(payload.program_level, null);
  assert.equal(payload.year_of_study, null);
});

test("formatOptionalRollNumber hides empty values and placeholders", () => {
  assert.equal(formatOptionalRollNumber(null), "");
  assert.equal(formatOptionalRollNumber(undefined), "");
  assert.equal(formatOptionalRollNumber(""), "");
  assert.equal(formatOptionalRollNumber("   "), "");
  assert.equal(formatOptionalRollNumber("(No Roll Number)"), "");
  assert.equal(formatOptionalRollNumber("N/A"), "");
  assert.equal(formatOptionalRollNumber("7"), "7");
  assert.equal(formatOptionalRollNumber("12"), "12");
});

test("buildAccountCreatePayload sends null password when omitted so backend auto-generates", () => {
  const payload = buildAccountCreatePayload({
    accountType: "student",
    fullName: "Auto Temp User",
    email: "AUTO.USER@CAMPUS.EDU",
    phone: "+919847000123",
    password: "",
    programLevel: "UG",
    department: "BCA",
    yearOfStudy: 2,
    rollNumber: "12",
  });
  assert.equal(payload.email, "auto.user@campus.edu");
  assert.equal(payload.password, null);
  assert.equal(payload.roll_number, "12");
});

test("buildSampleAccountsRows and formatCsvString respect caller scope and escaping", () => {
  assert.deepEqual([...CSV_SAMPLE_HEADERS], [
    "full_name",
    "email",
    "phone",
    "account_type",
    "designation",
    "department",
    "program",
    "year",
    "roll_number",
    "staff_id",
    "password",
  ]);
  const hodRows = buildSampleAccountsRows({
    allowedRoles: ["student", "teacher"],
    lockedDepartmentName: "Physics",
  });
  assert.equal(hodRows.length, 2);
  assert.equal(hodRows[0][5], "Physics");
  assert.equal(hodRows[0][8], "7");
  assert.equal(hodRows[1][4], "teacher");
  assert.equal(hodRows[1][5], "Physics");

  const hodFullRows = buildSampleAccountsRows({
    allowedRoles: ["student", "teacher", "hod"],
    lockedDepartmentName: "Physics",
  });
  assert.equal(hodFullRows.length, 3);
  assert.deepEqual(
    hodFullRows.map((row) => row[4] || row[3]),
    ["student", "teacher", "hod"]
  );
  assert.ok(hodFullRows.every((row) => row[5] === "Physics"));
  assert.ok(hodFullRows.every((row) => row[4] !== "principal"));

  const adminRows = buildSampleAccountsRows({
    allowedRoles: ["student", "teacher", "hod", "principal"],
  });
  assert.equal(adminRows.length, 4);
  const csv = formatCsvString(["name", "note"], [["Doe, John", 'Uses "quotes"']]);
  assert.equal(csv, 'name,note\r\n"Doe, John","Uses ""quotes"""\r\n');
});
