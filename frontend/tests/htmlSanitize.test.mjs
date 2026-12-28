import assert from "node:assert/strict";
import test from "node:test";
import { escapeCsvCell } from "../src/lib/accountSignup.ts";
import {
  isSafeInternalPath,
  safeExternalUrl,
  sanitizeRichHtml,
} from "../src/lib/htmlSanitize.ts";

test("sanitizeRichHtml strips script, style, svg, iframe, and event handlers", () => {
  const dirty =
    '<p onclick="alert(1)">Hello <strong>world</strong></p>' +
    '<script>alert("xss")</script>' +
    '<iframe src="https://evil.example"></iframe>' +
    '<svg onload="alert(2)"><circle /></svg>' +
    '<style>body{display:none}</style>' +
    '<img src="x" onerror="alert(3)" />';
  const clean = sanitizeRichHtml(dirty);
  assert.equal(clean, "<p>Hello <strong>world</strong></p>");
});

test("sanitizeRichHtml strips unsafe link schemes and enforces rel=noopener noreferrer", () => {
  const dirty =
    '<a href="javascript:alert(1)" onclick="evil()">bad</a> ' +
    '<a href="&#106;avascript:alert(2)">encoded</a> ' +
    '<a href="data:text/html,<script>alert(1)</script>">data</a> ' +
    '<a href="https://example.com/path" target="_blank">ok</a> ' +
    '<a href="mailto:test@example.com">mail</a>';
  const clean = sanitizeRichHtml(dirty);
  assert.equal(clean.includes("javascript:"), false);
  assert.equal(clean.includes("data:"), false);
  assert.equal(clean.includes("onclick"), false);
  assert.match(clean, /<a href="https:\/\/example\.com\/path" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(clean, /<a href="mailto:test@example\.com" rel="noopener noreferrer">mail<\/a>/);
});

test("safeExternalUrl allows only http(s) and optional safe relative/mailto URLs", () => {
  assert.equal(safeExternalUrl("https://passiffy.vercel.app/events"), "https://passiffy.vercel.app/events");
  assert.equal(safeExternalUrl("http://localhost:8000/api/media/private?token=abc"), "http://localhost:8000/api/media/private?token=abc");
  assert.equal(safeExternalUrl("javascript:alert(1)"), null);
  assert.equal(safeExternalUrl("data:image/svg+xml,<svg/>"), null);
  assert.equal(safeExternalUrl("vbscript:msgbox(1)"), null);
  assert.equal(safeExternalUrl("//evil.example/phish", { allowRelative: true }), null);
  assert.equal(safeExternalUrl("/\\evil.example/phish", { allowRelative: true }), null);
  assert.equal(safeExternalUrl("/dashboard?tab=1", { allowRelative: true }), "/dashboard?tab=1");
  assert.equal(safeExternalUrl("mailto:hi@campus.edu", { allowMailto: true }), "mailto:hi@campus.edu");
});

test("isSafeInternalPath blocks protocol-relative and backslash-relative redirects", () => {
  assert.equal(isSafeInternalPath("/dashboard"), true);
  assert.equal(isSafeInternalPath("/event/tech-fest?x=1"), true);
  assert.equal(isSafeInternalPath("//evil.com"), false);
  assert.equal(isSafeInternalPath("/\\evil.com"), false);
  assert.equal(isSafeInternalPath("https://evil.com"), false);
  assert.equal(isSafeInternalPath("javascript:alert(1)"), false);
});

test("escapeCsvCell neutralizes spreadsheet formula injection", () => {
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(escapeCsvCell("+1+1"), "'+1+1");
  assert.equal(escapeCsvCell("-2+3"), "'-2+3");
  assert.equal(escapeCsvCell("@SUM(1,2)"), "\"'@SUM(1,2)\"");
  assert.equal(escapeCsvCell("Normal Name"), "Normal Name");
  assert.equal(escapeCsvCell('A, "B"'), '"A, ""B"""');
});
