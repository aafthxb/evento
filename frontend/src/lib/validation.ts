/**
 * Shared, pure validation and normalization helpers for email addresses,
 * Indian mobile phone numbers, and bulk account import CSV previews.
 * Zero DOM/Next/relative imports so this module can be unit-tested directly with Node.
 */

const EMAIL_BASIC_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,}|xn--[a-z0-9]{2,})$/;

const PHONE_STRIP_RE = /[\s\-()]/g;
const INDIAN_MOBILE_RE = /^(?:\+91|91|0)?([6-9]\d{9})$/;

export function normalizeEmail(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function isValidEmail(value: string | null | undefined): boolean {
  const normalized = normalizeEmail(value);
  if (!normalized || normalized.length > 254) return false;
  if (normalized.includes("..")) return false;
  if (!EMAIL_BASIC_RE.test(normalized)) return false;

  const parts = normalized.split("@");
  if (parts.length !== 2) return false;

  const [local, domain] = parts;
  if (!local || local.length > 64 || local.startsWith(".") || local.endsWith(".")) {
    return false;
  }
  if (!domain || domain.startsWith(".") || domain.endsWith(".")) {
    return false;
  }

  const labels = domain.split(".");
  if (labels.length < 2) return false;

  for (const label of labels) {
    if (!DOMAIN_LABEL_RE.test(label)) return false;
  }

  const tld = labels[labels.length - 1];
  return TLD_RE.test(tld);
}

export function getEmailError(value: string | null | undefined): string | null {
  const normalized = normalizeEmail(value);
  if (!normalized) {
    return "Email address is required.";
  }
  if (!isValidEmail(normalized)) {
    return "Enter a valid email address (e.g. name@campus.edu).";
  }
  return null;
}

function stripPhoneFormatting(value: string | null | undefined): string {
  return (value ?? "").trim().replace(PHONE_STRIP_RE, "");
}

export function isValidPhone(value: string | null | undefined): boolean {
  const stripped = stripPhoneFormatting(value);
  if (!stripped) return false;
  return INDIAN_MOBILE_RE.test(stripped);
}

export function normalizePhone(value: string | null | undefined): string {
  const stripped = stripPhoneFormatting(value);
  const match = INDIAN_MOBILE_RE.exec(stripped);
  if (match) {
    return `+91${match[1]}`;
  }
  return (value ?? "").trim();
}

export function getPhoneError(value: string | null | undefined): string | null {
  if (!(value ?? "").trim()) {
    return "Phone number is required.";
  }
  if (!isValidPhone(value)) {
    return "Enter a valid 10-digit Indian mobile number (e.g. 9847000000 or +91 98470 00000).";
  }
  return null;
}

export interface CsvPreviewRow {
  rowNumber: number;
  fullName: string;
  email: string;
  phone: string;
  role: string;
  department: string;
  emailError: string | null;
  phoneError: string | null;
  isValid: boolean;
}

export interface CsvValidationPreview {
  error: string | null;
  totalRows: number;
  validCount: number;
  invalidCount: number;
  rows: CsvPreviewRow[];
}

export function parseCsvRows(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (source[i + 1] === "\n") {
        i++;
      }
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function normalizeCsvHeader(header: string): string {
  return header.trim().toLowerCase().replace(/\s+/g, "_").replace(/-/g, "_");
}

export function validateBulkImportCsv(
  text: string,
  maxRows = 1000
): CsvValidationPreview {
  const rawRows = parseCsvRows(text);
  if (rawRows.length === 0 || !rawRows[0].some((h) => h.trim().length > 0)) {
    return {
      error: "CSV file must include a header row.",
      totalRows: 0,
      validCount: 0,
      invalidCount: 0,
      rows: [],
    };
  }

  const headers = rawRows[0].map(normalizeCsvHeader);
  const headerSet = new Set(headers);
  const missingColumns: string[] = [];
  if (!headerSet.has("email")) missingColumns.push("email");
  if (!headerSet.has("phone")) missingColumns.push("phone");

  if (missingColumns.length > 0) {
    return {
      error: `CSV header is missing required column(s): ${missingColumns.join(", ")}.`,
      totalRows: 0,
      validCount: 0,
      invalidCount: 0,
      rows: [],
    };
  }

  const previewRows: CsvPreviewRow[] = [];
  let validCount = 0;
  let invalidCount = 0;

  for (let i = 1; i < rawRows.length; i++) {
    const rawRow = rawRows[i];
    if (!rawRow.some((cell) => cell.trim().length > 0)) {
      continue;
    }

    if (previewRows.length >= maxRows) {
      return {
        error: `CSV import supports at most ${maxRows} accounts per upload.`,
        totalRows: 0,
        validCount: 0,
        invalidCount: 0,
        rows: [],
      };
    }

    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      record[key] = (rawRow[c] ?? "").trim();
    }

    const email = record.email ?? "";
    const phone = record.phone ?? "";
    const emailError = getEmailError(email);
    const phoneError = getPhoneError(phone);
    const isValid = !emailError && !phoneError;

    if (isValid) {
      validCount++;
    } else {
      invalidCount++;
    }

    previewRows.push({
      rowNumber: i + 1,
      fullName: record.full_name ?? "",
      email,
      phone,
      role: record.designation || record.role || record.account_type || "student",
      department: record.department || record.department_name || "",
      emailError,
      phoneError,
      isValid,
    });
  }

  if (previewRows.length === 0) {
    return {
      error: "CSV file contains no data rows to import.",
      totalRows: 0,
      validCount: 0,
      invalidCount: 0,
      rows: [],
    };
  }

  return {
    error: null,
    totalRows: previewRows.length,
    validCount,
    invalidCount,
    rows: previewRows,
  };
}
