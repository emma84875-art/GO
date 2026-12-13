// SQL literal helpers. Every value that reaches a statement passes through one of these. They reject NUL bytes and
// validate the shapes that matter (UUIDs, integers, JSON), so a value can never end a literal early. Standard strings are
// on by default in PostgreSQL, so backslashes are ordinary characters inside a literal.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class UnsafeValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeValueError';
  }
}

export function lit(value: string): string {
  if (typeof value !== 'string') throw new UnsafeValueError('expected a string');
  if (value.includes('\0')) throw new UnsafeValueError('NUL bytes are not allowed');
  return `'${value.replace(/'/g, "''")}'`;
}

export function litUuid(value: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new UnsafeValueError('expected a UUID');
  return `'${value.toLowerCase()}'::uuid`;
}

export function litInt(value: number): string {
  if (!Number.isSafeInteger(value)) throw new UnsafeValueError('expected a safe integer');
  return String(value);
}

export function litJson(value: unknown): string {
  const text = JSON.stringify(value);
  if (text === undefined) throw new UnsafeValueError('value is not JSON');
  return `${lit(text)}::jsonb`;
}

export function litCurrency(value: string): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new UnsafeValueError('expected a currency code');
  return `${lit(value)}::bpchar`;
}
