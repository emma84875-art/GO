// Configuration for the GO API, read from environment variables. Every value is validated at start-up. Error messages name
// the variable and never its value, so a mistyped secret cannot reach a log.
//
// Variables:
//   GO_ENVIRONMENT            required. "development" or "production". Development-only switches are refused in production.
//   API_ALLOWED_ORIGINS       required. Comma-separated exact origins of the web app (https, or http://localhost in development).
//   API_ALLOW_LOCAL_ORIGINS   optional. "true" also allows http://localhost and http://127.0.0.1. Development only.
//   API_HTTPS                 optional. "false" disables HSTS. Development only.
//   API_JWT_SECRET            required. HS256 secret for verifying session tokens. At least 32 characters.
//   API_JWT_ISSUER            required. The issuer the session tokens must carry.
//   GO_FIELD_KEY              required. Base64 of 32 random bytes. Encrypts passenger names and dates of birth at rest.
//   GO_FIELD_KEY_ID           optional. Key identifier stored in each ciphertext. Default "k1".
//   HOTEL_CATALOGUE           optional. "none" (default: hotel search and booking are refused) or "fixture".
//                             "fixture" is development only and returns GO's development hotel catalogue, never live rooms.
//   CAR_RENTAL_CATALOGUE       optional. "none" (default: car rental search and booking are refused) or "fixture".
//                             "fixture" is development only and returns GO's development car rental catalogue, never live vehicles.
//   FLIGHT_SUPPLIER           optional. "none" (default: bookings are refused with a clear message) or "fixture".
//                             "fixture" is development only and returns development fixtures, never live fares.
//   GO_DEV_JOURNEY            optional. "true" issues development sign-in tokens for the customer journey. Development only.
//   PORT                      optional. Default 3002.
//   PG* variables             read by the database client (PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD).
//
// A production start with a development-only switch, or without a required value, exits before serving a request.

export type FlightSupplierChoice = 'none' | 'fixture';
export type HotelCatalogueChoice = 'none' | 'fixture';
export type CarRentalCatalogueChoice = 'none' | 'fixture';

export interface ApiConfig {
  readonly environment: 'development' | 'production';
  readonly port: number;
  readonly allowedOrigins: readonly string[];
  readonly https: boolean;
  readonly maxBodyBytes: number;
  readonly rateLimit: { readonly limit: number; readonly windowSeconds: number };
  readonly jwt: { readonly hmacSecret: string; readonly issuer: string };
  readonly fieldKey: { readonly keyId: string; readonly key: Uint8Array };
  readonly flightSupplier: FlightSupplierChoice;
  // Hotel rooms and rates. 'fixture' serves GO's development catalogue, never live inventory; development only.
  readonly hotelCatalogue: HotelCatalogueChoice;
  // Car rental vehicles and rates. 'fixture' serves GO's development catalogue, never live fleets; development only.
  readonly carRentalCatalogue: CarRentalCatalogueChoice;
  readonly devJourney: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

export function parseAllowedOrigins(raw: string | undefined, allowLocal: boolean): readonly string[] {
  if (raw === undefined || raw.trim() === '') throw new ConfigError('API_ALLOWED_ORIGINS is required (the web app origin)');
  const origins: string[] = [];
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (candidate.includes('*')) throw new ConfigError('API_ALLOWED_ORIGINS must list exact origins, never a wildcard');
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new ConfigError('API_ALLOWED_ORIGINS contains a value that is not a URL');
    }
    const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (url.protocol !== 'https:' && !(local && allowLocal)) {
      throw new ConfigError('API_ALLOWED_ORIGINS must use https (http is allowed only for localhost in development)');
    }
    if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') {
      throw new ConfigError('API_ALLOWED_ORIGINS entries must be origins only: no path, query or credentials');
    }
    origins.push(url.origin);
  }
  return origins;
}

function readInteger(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new ConfigError(`${name} must be a whole number`);
  const value = Number(raw.trim());
  if (value < min || value > max) throw new ConfigError(`${name} must be between ${min} and ${max}`);
  return value;
}

export function loadApiConfig(env: Env): ApiConfig {
  const environment = env.GO_ENVIRONMENT;
  if (environment !== 'development' && environment !== 'production') {
    throw new ConfigError('GO_ENVIRONMENT must be "development" or "production"');
  }
  const development = environment === 'development';

  const allowLocal = env.API_ALLOW_LOCAL_ORIGINS === 'true';
  if (allowLocal && !development) throw new ConfigError('API_ALLOW_LOCAL_ORIGINS is allowed only in development');
  if (env.API_HTTPS === 'false' && !development) throw new ConfigError('API_HTTPS=false is allowed only in development');

  const secret = env.API_JWT_SECRET ?? '';
  if (secret.length < 32) throw new ConfigError('API_JWT_SECRET is required and must be at least 32 characters');
  const issuer = (env.API_JWT_ISSUER ?? '').trim();
  if (issuer === '') throw new ConfigError('API_JWT_ISSUER is required');

  const keyId = (env.GO_FIELD_KEY_ID ?? 'k1').trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(keyId)) throw new ConfigError('GO_FIELD_KEY_ID must be 1 to 32 letters, digits, dots, dashes or underscores');
  const rawKey = (env.GO_FIELD_KEY ?? '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawKey)) throw new ConfigError('GO_FIELD_KEY is required and must be base64');
  const key = Buffer.from(rawKey, 'base64');
  if (key.length !== 32) throw new ConfigError('GO_FIELD_KEY must decode to exactly 32 bytes');

  const supplierRaw = (env.FLIGHT_SUPPLIER ?? 'none').trim();
  if (supplierRaw !== 'none' && supplierRaw !== 'fixture') throw new ConfigError('FLIGHT_SUPPLIER must be "none" or "fixture"');
  if (supplierRaw === 'fixture' && !development) throw new ConfigError('FLIGHT_SUPPLIER=fixture is allowed only in development');

  const hotelRaw = (env.HOTEL_CATALOGUE ?? 'none').trim();
  if (hotelRaw !== 'none' && hotelRaw !== 'fixture') throw new ConfigError('HOTEL_CATALOGUE must be "none" or "fixture"');
  if (hotelRaw === 'fixture' && !development) throw new ConfigError('HOTEL_CATALOGUE=fixture is allowed only in development');

  const carRaw = (env.CAR_RENTAL_CATALOGUE ?? 'none').trim();
  if (carRaw !== 'none' && carRaw !== 'fixture') throw new ConfigError('CAR_RENTAL_CATALOGUE must be "none" or "fixture"');
  if (carRaw === 'fixture' && !development) throw new ConfigError('CAR_RENTAL_CATALOGUE=fixture is allowed only in development');

  if (env.GO_DEV_JOURNEY === 'true' && !development) throw new ConfigError('GO_DEV_JOURNEY is allowed only in development');

  return {
    environment,
    port: readInteger(env, 'PORT', 3002, 1, 65535),
    allowedOrigins: parseAllowedOrigins(env.API_ALLOWED_ORIGINS, allowLocal),
    https: env.API_HTTPS !== 'false',
    maxBodyBytes: readInteger(env, 'API_MAX_BODY_BYTES', 16_384, 1024, 65_536),
    rateLimit: {
      limit: readInteger(env, 'API_RATE_LIMIT', 60, 1, 1000),
      windowSeconds: readInteger(env, 'API_RATE_WINDOW_SECONDS', 60, 1, 3600),
    },
    jwt: { hmacSecret: secret, issuer },
    fieldKey: { keyId, key: new Uint8Array(key) },
    flightSupplier: supplierRaw,
    hotelCatalogue: hotelRaw,
    carRentalCatalogue: carRaw,
    devJourney: env.GO_DEV_JOURNEY === 'true',
  };
}
