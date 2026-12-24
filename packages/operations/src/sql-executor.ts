// TEST-ONLY ADAPTER. The API runtime and the migration runner use the pooled pg executor (apps/api/src/pg-executor.ts).
// This psql-based executor is kept only for the integration test harness and must not be used at runtime.
//
// psqlExecutor runs each statement through the psql command-line client, with the SQL on standard input. It exists only
// because no PostgreSQL driver can be installed in this environment (the npm registry is unreachable). It is not a
// connection pool, does not reuse connections, opens one process per statement, passes connection settings through the
// environment, and reports errors by parsing psql's exit code. It must not be used in any deployed environment.
//
// The intended replacement is a maintained driver such as `pg`, added as a dependency with its lockfile entry once the
// registry is reachable and the owner approves it (docs/01). The replacement implements the same SqlExecutor type, so
// the ledger, the state layer and the application do not change.

// Runs one SQL statement against PostgreSQL and returns its unaligned, tuples-only output.
//
// The production executor shells out to psql. The SQL is written to psql's standard input, so no statement or value
// appears in the process arguments. Connection settings come from the standard PG* environment variables (PGHOST,
// PGPORT, PGDATABASE, PGUSER, PGPASSWORD or a service file), never from code or from a committed file.
//
// This is a stop-gap for the absence of a database driver dependency, which needs owner approval (docs/01). A driver
// may replace it behind the SqlExecutor type without changing the ledger.

import { spawn } from 'node:child_process';

// CONTRACT. A call is atomic: every statement in one call commits together, or none of them does. The pooled executor
// (apps/api/src/pg-executor.ts) guarantees this, and callers may rely on it. The test-only psqlExecutor below does NOT:
// psql autocommits each statement, so statements before a failing one stay committed. The regression tests in
// apps/api/test/executor-compat.integration.test.ts record that difference.
export type SqlExecutor = (sql: string) => Promise<string>;

// `code` is the SQLSTATE when the database raised the error (for example '23514' for check_violation), so a caller can
// tell an explicit refusal from an ambiguous failure. It is 'database_error' when no SQLSTATE was reported, such as a
// connection failure.
export class LedgerDatabaseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'LedgerDatabaseError';
    this.code = code;
  }
}

// psql prints "psql:<file>:<line>: ERROR:  <SQLSTATE>" when \set VERBOSITY sqlstate is in effect (see psqlExecutor). The
// prefix before ERROR: varies with the input, so only the end of the line is anchored: a message is never a bare code.
const SQLSTATE_LINE = /ERROR:\s+([0-9A-Z]{5})\s*$/m;

export function psqlExecutor(env: NodeJS.ProcessEnv = process.env, psqlBinary = 'psql'): SqlExecutor {
  return (sql: string) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(psqlBinary, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => { stdout += chunk; });
      child.stderr.on('data', (chunk: string) => { stderr += chunk; });
      child.on('error', (error) => reject(new LedgerDatabaseError('database_unavailable', `Could not start psql: ${error.message}`)));
      child.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
          return;
        }
        // stderr may echo parts of the statement, so it is attached for the caller's own debugging but not in the message.
        const sqlstate = SQLSTATE_LINE.exec(stderr)?.[1];
        const error = new LedgerDatabaseError(sqlstate ?? 'database_error', `Ledger database call failed (psql exit ${code}).`);
        (error as Error & { detail?: string }).detail = stderr.trim();
        reject(error);
      });
      // psql can exit before it reads its input (for example when the database refuses the connection). Writing to the
      // closed pipe then fails with EPIPE. That is not a crash: the close handler above reports the failure.
      child.stdin.on('error', () => undefined);
      // VERBOSITY sqlstate makes psql print the SQLSTATE of a failed statement, and nothing else of the statement.
      child.stdin.end(`\\set VERBOSITY sqlstate\n${sql}`);
    });
}
