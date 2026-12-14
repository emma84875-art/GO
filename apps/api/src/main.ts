// Entry point for the GO API. Reads and validates the environment, then serves. Run with:
//   node apps/api/src/main.ts        (Node 22.6+ runs TypeScript directly)
// Refuses to start on any configuration problem. The error names the variable, never its value.

import { ConfigError, loadApiConfig } from './config.ts';
import { createApiServer } from './app.ts';
import { psqlExecutor } from '../../../packages/operations/src/sql-executor.ts';

function start(): void {
  let config: ReturnType<typeof loadApiConfig>;
  try {
    config = loadApiConfig(process.env);
  } catch (error) {
    const message = error instanceof ConfigError ? error.message : 'Configuration could not be read';
    process.stderr.write(`go-api: ${message}\n`);
    process.exit(1);
  }

  const server = createApiServer({ config, sql: psqlExecutor(process.env) });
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

  const shutdown = (): void => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start();
