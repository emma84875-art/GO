// Entry point for the GO API. Reads and validates the environment, then serves. Run with:
//   node apps/api/src/main.ts        (Node 22.6+ runs TypeScript directly)
// Refuses to start on any configuration problem. The error names the variable, never its value.

import { ConfigError, loadApiConfig } from './config.ts';
import { createApiServer } from './app.ts';
import { createPgPool } from './pg-runtime.ts';
import { pgExecutor } from './pg-executor.ts';
import { PgConfigError } from './pg-config.ts';

function start(): void {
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

  const server = createApiServer({ config, sql: pgExecutor(pool) });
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

start();
