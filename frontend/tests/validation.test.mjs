import assert from "node:assert/strict";
import test from "node:test";
import {
  getEmailError,
  getPhoneError,
  isValidEmail,
  isValidPhone,
  normalizeEmail,
  normalizePhone,
  parseCsvRows,
  validateBulkImportCsv,
} from "../src/lib/validation.ts";

test("normalizeEmail trims whitespace and lowercases", () => {
  assert.equal(normalizeEmail("  Student.Name@Campus.EDU  "), "student.name@campus.edu");
  assert.equal(normalizeEmail(null), "");
  assert.equal(normalizeEmail(undefined), "");
});

test("isValidEmail accepts valid addresses and rejects malformed ones", () => {
  const validEmails = [
    "user@campus.edu",
    "  USER@CAMPUS.EDU  ",
    "first.last+tag@sub.campus.edu.in",
    "a@b.co",
    "rahul_123@example-domain.org",
  ];
  for (const email of validEmails) {
    assert.equal(isValidEmail(email), true, `Expected valid email: ${email}`);
    assert.equal(getEmailError(email), null, `Expected no error for: ${email}`);
  }

  const invalidEmails = [
    "",
    "   ",
    "plainaddress",
    "user name@campus.edu",
    "user@camp us.edu",
    "a@@campus.edu",
    "a@b@campus.edu",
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
  ];
  for (const email of invalidEmails) {
    assert.equal(isValidEmail(email), false, `Expected invalid email: ${email}`);
    assert.ok(getEmailError(email), `Expected error message for: ${email}`);
  }

  assert.match(getEmailError("") ?? "", /required/i);
  assert.match(getEmailError("bad@localhost") ?? "", /valid email/i);
});

test("isValidPhone and normalizePhone handle Indian mobile formats consistently", () => {
  const validCases = [
    ["9847000000", "+919847000000"],
    ["6000000000", "+916000000000"],
    ["7123456789", "+917123456789"],
    ["8123456789", "+918123456789"],
    ["+91 98470 00000", "+919847000000"],
    ["(+91) 98470-00000", "+919847000000"],
    ["+919847000000", "+919847000000"],
    ["919847000000", "+919847000000"],
    ["91 98470 00000", "+919847000000"],
    ["09847000000", "+919847000000"],
    ["0 98470-00000", "+919847000000"],
  ];
  for (const [input, expected] of validCases) {
    assert.equal(isValidPhone(input), true, `Expected valid phone: ${input}`);
    assert.equal(normalizePhone(input), expected, `Unexpected normalization for: ${input}`);
    assert.equal(getPhoneError(input), null, `Expected no error for: ${input}`);
  }

  const invalidPhones = [
    "",
    "   ",
    "98470",
    "98470000001",
    "5847000000",
    "1234567890",
    "0123456789",
    "98470abcde",
    "+1 9847000000",
    "+9109847000000",
    "---",
    "N/A",
    "()",
  ];
  for (const phone of invalidPhones) {
    assert.equal(isValidPhone(phone), false, `Expected invalid phone: ${phone}`);
    assert.ok(getPhoneError(phone), `Expected error message for: ${phone}`);
  }

  assert.match(getPhoneError("") ?? "", /required/i);
  assert.match(getPhoneError("12345") ?? "", /indian mobile/i);
});

test("parseCsvRows and validateBulkImportCsv handle BOM, quoted commas, blank rows, and flagging", () => {
  const bomCsv =
    "\uFEFF" +
    [
      "full_name,email,phone,account_type,designation,department,program,year,roll_number,staff_id,password",
      '"Nair, Ananya",ananya.nair@campus.edu,+91 98470 00101,student,,BCA,UG,2,7,,',
      "   ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ",
      "Rahul,bad..email@campus.edu,9847000102,student,,BCA,UG,1,8,,",
      "Meera,meera@campus.edu,5847000103,staff,teacher,BCA,,,,EMP-1,",
      "Arvind,arvind@localhost,12345,staff,teacher,BCA,,,,EMP-2,",
    ].join("\r\n");

  const parsed = parseCsvRows(bomCsv);
  assert.equal(parsed[0][0], "full_name");
  assert.equal(parsed[1][0], "Nair, Ananya");

  const preview = validateBulkImportCsv(bomCsv);
  assert.equal(preview.error, null);
  assert.equal(preview.totalRows, 4);
  assert.equal(preview.validCount, 1);
  assert.equal(preview.invalidCount, 3);

  assert.equal(preview.rows[0].rowNumber, 2);
  assert.equal(preview.rows[0].fullName, "Nair, Ananya");
  assert.equal(preview.rows[0].isValid, true);

  // Blank line at index 2 (row 3) was skipped, so next row is rowNumber 4
  assert.equal(preview.rows[1].rowNumber, 4);
  assert.equal(preview.rows[1].isValid, false);
  assert.match(preview.rows[1].emailError ?? "", /valid email/i);
  assert.equal(preview.rows[1].phoneError, null);

  assert.equal(preview.rows[2].rowNumber, 5);
  assert.equal(preview.rows[2].isValid, false);
  assert.equal(preview.rows[2].emailError, null);
  assert.match(preview.rows[2].phoneError ?? "", /indian mobile/i);

  assert.equal(preview.rows[3].rowNumber, 6);
  assert.equal(preview.rows[3].isValid, false);
  assert.ok(preview.rows[3].emailError);
  assert.ok(preview.rows[3].phoneError);
});

test("validateBulkImportCsv rejects missing required email or phone columns", () => {
  const missingCols = validateBulkImportCsv("full_name,department\nAlice,BCA\n");
  assert.match(missingCols.error ?? "", /email, phone/i);
  assert.equal(missingCols.totalRows, 0);

  const emptyRows = validateBulkImportCsv("full_name,email,phone\n  ,  ,  \n");
  assert.match(emptyRows.error ?? "", /no data rows/i);
});
