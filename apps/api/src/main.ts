// Entry point for the GO API. Reads and validates the environment, checks the database with one read-only SELECT 1, and
// only then accepts requests. Run with:
//   node apps/api/src/main.ts        (Node 22.6+ runs TypeScript directly)
// Refuses to start on any configuration problem, and exits non-zero when the database check fails. Messages name the
// variable or the SQLSTATE, never a value.

import { ConfigError, loadApiConfig } from './config.ts';
import { createApiServer } from './app.ts';
import { createPgPool } from './pg-runtime.ts';
import { pgExecutor } from './pg-executor.ts';
import { PgConfigError } from './pg-config.ts';
import { StartupCheckError, verifyDatabase } from './startup-check.ts';

async function start(): Promise<void> {
  let config: ReturnType<typeof loadApiConfig>;
  let pool: ReturnType<typeof createPgPool>;
  try {
    config = loadApiConfig(process.env);
    pool = createPgPool(process.env);
  } catch (error) {
    const message = error instanceof ConfigError || error instanceof PgConfigError ? error.message : 'Configuration could not be read';
    process.stderr.write(`go-api: ${message}\n`);
    process.exit(1);
  }

  const sql = pgExecutor(pool);
  // Fail closed: no listener is opened unless the database answers. The pool is closed before the process exits.
  try {
    await verifyDatabase(sql);
  } catch (error) {
    const message = error instanceof StartupCheckError ? error.message : 'database start-up check failed';
    process.stderr.write(`go-api: ${message}\n`);
    await pool.end().catch(() => undefined);
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ event: 'database_check', result: 'ok' }) + '\n');

  const server = createApiServer({ config, sql });
  server.listen(config.port, () => {
    process.stdout.write(JSON.stringify({
      event: 'started',
      port: config.port,
      environment: config.environment,
      flightSupplier: config.flightSupplier,
      hotelCatalogue: config.hotelCatalogue,
      carRentalCatalogue: config.carRentalCatalogue,
      devJourney: config.devJourney,
    }) + '\n');
  });

  // Stop accepting requests, let in-flight ones finish (up to 5 seconds), then close the pool so no connection is left open.
  const shutdown = (): void => {
    const exit = (): void => {
      pool.end().catch(() => undefined).finally(() => process.exit(0));
    };
    server.close(exit);
    setTimeout(exit, 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch(() => {
  process.stderr.write('go-api: start-up failed (no details are printed)\n');
  process.exit(1);
});
