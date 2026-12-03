import type { ImportRow } from './index.ts';

/** Minimal CSV reader: quoted fields, doubled quotes, CRLF, BOM, and comma / semicolon / tab separators. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((c) => [c, firstLine.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const ALIASES: Record<keyof ImportRow, string[]> = {
  first: ['first', 'firstname', 'first name', 'given name', 'given'],
  last: ['last', 'lastname', 'last name', 'surname', 'family name'],
  phone: ['phone', 'mobile', 'cell', 'phone number', 'telephone'],
  email: ['email', 'e-mail', 'email address'],
  address: ['address', 'street address', 'home address'],
  birthday: ['birthday', 'birthdate', 'birth date', 'dob', 'date of birth'],
};

/** Header row + data rows -> import rows. Returns the columns that were not recognised. */
export function csvToImportRows(table: string[][]): { rows: ImportRow[]; unknown: string[]; missing: string[] } {
  const [header = [], ...data] = table;
  const index = {} as Record<keyof ImportRow, number>;
  const unknown: string[] = [];
  header.forEach((h, i) => {
    const key = (Object.keys(ALIASES) as (keyof ImportRow)[]).find((k) => ALIASES[k].includes(h.trim().toLowerCase()));
    if (key && index[key] === undefined) index[key] = i;
    else if (h.trim()) unknown.push(h.trim());
  });
  const get = (r: string[], k: keyof ImportRow) => (index[k] === undefined ? '' : (r[index[k]] ?? '').trim());
  const rows = data.map((r) => ({
    first: get(r, 'first'),
    last: get(r, 'last'),
    phone: get(r, 'phone'),
    email: get(r, 'email'),
    address: get(r, 'address'),
    birthday: get(r, 'birthday'),
  }));
  const missing = (['first', 'last'] as const).filter((k) => index[k] === undefined);
  return { rows, unknown, missing };
}
