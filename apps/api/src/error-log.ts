// Structured logging for unexpected 5xx responses. The log line may contain only the fields below. It never contains
// an error message, a stack, SQL text, a password, a token, a connection string or request data. A driver message can
// carry any of those, so the message is never read.
import { LedgerDatabaseError } from '../../../packages/operations/src/sql-executor.ts';

const SQLSTATE = /^[0-9A-Z]{5}$/;
const CATEGORY = /^[a-z_]{1,40}$/;
const CLASS_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

export type SafeErrorFields = {
  readonly errorClass: string;
  // A PostgreSQL SQLSTATE (for example '28P01'), when the failure carried one.
  readonly sqlstate?: string;
  // A fixed internal category (for example 'database_error'), when the failure carried one and it is not a SQLSTATE.
  readonly category?: string;
};

export function safeErrorFields(error: unknown): SafeErrorFields {
  if (error === undefined || error === null) return { errorClass: 'none' };
  if (typeof error !== 'object') return { errorClass: 'non_object' };
  const name = error instanceof LedgerDatabaseError ? 'LedgerDatabaseError' : error.constructor?.name;
  const errorClass = typeof name === 'string' && CLASS_NAME.test(name) ? name : 'unknown';
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && SQLSTATE.test(code)) return { errorClass, sqlstate: code };
  if (typeof code === 'string' && CATEGORY.test(code)) return { errorClass, category: code };
  return { errorClass };
}

// One JSON line per failure. `sink` receives the line without a newline.
export type LogSink = (line: string) => void;

export const stderrSink: LogSink = (line) => {
  process.stderr.write(`${line}\n`);
};

export function internalErrorLogger(sink: LogSink = stderrSink) {
  return ({ requestId, error }: { readonly requestId: string; readonly error: unknown }): void => {
    sink(JSON.stringify({
      time: new Date().toISOString(),
      level: 'error',
      event: 'http_5xx',
      status: 500,
      requestId,
      ...safeErrorFields(error),
    }));
  };
}
