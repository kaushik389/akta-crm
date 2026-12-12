// CSV import, browser side. Reads the file, finds the columns by their headings and
// turns each row into { name, phone, email, city, source, stage, notes } for the
// import_preview / import_commit database functions. The server does the counting
// (new / merge / skip), so the preview never depends on what the browser can see.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const t = text.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

export const IMPORT_FIELDS = {
  name: ["name", "full name", "lead name", "client name", "investor name", "contact name", "customer name"],
  phone: ["phone", "mobile", "whatsapp", "contact", "phone number", "mobile number", "mobile no", "whatsapp number", "number"],
  email: ["email", "email address", "e-mail", "email id", "mail"],
  city: ["city", "town", "location", "area", "place"],
  source: ["source", "lead source", "channel", "campaign", "reference", "referred by"],
  stage: ["stage", "status", "lead status", "disposition"],
  notes: ["notes", "note", "comments", "remarks", "talking points", "requirement"],
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
export type ImportRow = Record<ImportField, string>;

export function detectColumns(header: string[]): Partial<Record<ImportField, number>> {
  const map: Partial<Record<ImportField, number>> = {};
  header.forEach((h, i) => {
    const k = h.trim().toLowerCase();
    for (const [f, names] of Object.entries(IMPORT_FIELDS) as [ImportField, readonly string[]][])
      if (map[f] == null && names.includes(k)) map[f] = i;
  });
  const loose = (f: ImportField, re: RegExp) => {
    if (map[f] != null) return;
    const i = header.findIndex((h, j) => re.test(h) && !Object.values(map).includes(j));
    if (i >= 0) map[f] = i;
  };
  loose("name", /name/i);
  loose("phone", /phone|mobile|whats|contact/i);
  loose("email", /mail/i);
  loose("city", /city|location/i);
  return map;
}

/** Reads a CSV file's text into rows for the server, plus which heading each field came from. */
export function rowsForImport(text: string) {
  const all = parseCsv(text);
  const header = all[0] ?? [];
  const map = detectColumns(header);
  const rows: ImportRow[] = all.slice(1).map((r) => {
    const get = (f: ImportField) => (map[f] != null ? (r[map[f]!] ?? "").trim() : "");
    return { name: get("name"), phone: get("phone"), email: get("email"), city: get("city"),
             source: get("source"), stage: get("stage"), notes: get("notes") };
  });
  const detected = Object.fromEntries(Object.entries(map).map(([f, i]) => [f, header[i as number]])) as Partial<Record<ImportField, string>>;
  return { rows, detected, missingName: map.name == null, missingContact: map.phone == null && map.email == null };
}
