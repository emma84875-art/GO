// The start-up database check. It runs a single read-only SELECT 1 before the API accepts requests. It runs no migration,
// writes nothing and reads no data. A failure stops the process (see main.ts); the message names only the SQLSTATE or the
// fixed category, never the driver's text, the host, the user or the password.
import type { SqlExecutor } from '../../../packages/operations/src/sql-executor.ts';
import { safeErrorFields } from './error-log.ts';

export class StartupCheckError extends Error {
  constructor(detail: string) {
    super(`database start-up check failed: ${detail}`);
    this.name = 'StartupCheckError';
  }
}

export async function verifyDatabase(sql: SqlExecutor): Promise<void> {
  let answer: string;
  try {
    answer = (await sql('select 1;')).trim();
  } catch (error) {
    const fields = safeErrorFields(error);
    if (fields.sqlstate !== undefined) throw new StartupCheckError(`SQLSTATE ${fields.sqlstate}`);
    throw new StartupCheckError(`no SQLSTATE (${fields.category ?? 'connection failed'}); check the host, port and TLS settings`);
  }
  if (answer !== '1') throw new StartupCheckError('the database did not answer');
}
