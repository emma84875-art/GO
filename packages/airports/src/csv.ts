// RFC 4180 CSV parser for the airport source file. Handles quoted fields, doubled quotes, commas and line breaks inside
// quotes, CRLF or LF line endings and a leading byte-order mark. It refuses an unterminated quote instead of guessing.

export class CsvError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(`${message} (line ${line})`);
    this.name = 'CsvError';
    this.line = line;
  }
}

export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStarted = false;
  let line = 1;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = '';
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < input.length) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r' && input[i + 1] === '\n') {
      endRow();
      line += 1;
      i += 2;
      continue;
    }
    if (ch === '\n') {
      endRow();
      line += 1;
      i += 1;
      continue;
    }
    if (ch === '"') throw new CsvError('quote inside an unquoted field', line);
    field += ch;
    fieldStarted = true;
    i += 1;
  }
  if (quoted) throw new CsvError('unterminated quoted field', line);
  if (fieldStarted || row.length > 0) endRow();
  return rows;
}
