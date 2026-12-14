# 32. Airport catalogue

Status: integrated for customer flight search. Source: OurAirports `airports.csv`, supplied by the owner (uploaded to the ChatGPT Library on 5 December 2026).

## Source and licence

- File: `airports.csv`, 12,774,864 bytes, SHA-256 `feee91e90bdaf42abd047b2b98f060ab39d647b822a3a0ac9d3af87856b6b5c1`. The importer accepts only this checksum unless told otherwise (`--accept-other-file`, used by tests only).
- Columns match the OurAirports data dictionary (`id` to `keywords`, 19 columns). The file has no version number or date inside it. Provenance is therefore the checksum and the upload date.
- Licence: OurAirports states its data is released to the public domain, with credit requested but not required. This was taken from the repository's existing notes. The OurAirports site could not be reached from the build environment, so the licence statement was not re-checked live.
- The file was not downloaded from the internet. The earlier "48,079-record import" cannot be confirmed from this file: no record of it exists in the repository, and no filter reproduces that count exactly (the nearest filter gives 48,083).

## What the file contains (verified by the importer)

| Measure | Count |
| --- | --- |
| Records | 86,476 (all ids and idents unique) |
| Records with an IATA code | 9,054 (all three capital letters, no duplicate code among commercial airports) |
| Records with scheduled service = yes | 4,338 |
| IATA code and scheduled service = yes | 4,134 |
| Commercial airports (the customer-search set) | 4,009 |
| Municipality present | 81,699 |
| Countries (ISO code) | 247 (233 have a commercial airport) |
| Commercial airports by continent | Africa 377, Europe 564, Asia 1,227, North America 1,117, South America 337, Oceania 387, Antarctica 0 |

Types: small_airport 42,803; heliport 23,321; closed 13,733; medium_airport 4,106; seaplane_base 1,277; large_airport 1,174; balloonport 62.

## Commercial rule

An airport is offered as a flight destination only when all three hold (`packages/airports/src/commercial.ts`):

1. it has a three-letter IATA code;
2. its type is `large_airport`, `medium_airport` or `small_airport`;
3. its `scheduled_service` flag is `yes`.

Everything else stays in the dataset and is labelled. Airports with an IATA code but no scheduled service are `iata_not_scheduled`. Heliports, seaplane bases, balloonports and closed airports with IATA codes are `iata_excluded_type`. Airports without an IATA code are `no_iata`. Only `commercial` rows are ever returned by search. The flag is not fully reliable: Dakar (DKR) is a large airport marked `scheduled_service = no`, so it is not offered until the source is corrected.

## Time zones

OurAirports has no time-zone column. An airport gets a time zone only when its country has exactly one zone in the system tz database's `zone.tab`. Multi-zone countries (United States, Canada, Brazil, Australia, Russia, Mexico and others) are left unknown rather than guessed: a nearest-reference rule put Seattle in `America/Boise`, an hour out. Germany's exclave zone `Europe/Busingen` is excluded, so Frankfurt is `Europe/Berlin`. Customer times come from the supplier's own time zones, not from this field. On the attached file, 1,853 of the 4,009 commercial airports have a time zone.

## Import pipeline

`scripts/import-airports.mjs --csv <file>` (run with `--experimental-strip-types`; `PGDATABASE` must be set explicitly):

1. Read the file once and compute its SHA-256. A different file is refused.
2. Parse with a real RFC 4180 parser (`packages/airports/src/csv.ts`). Quoted commas, doubled quotes and line breaks are handled. An unterminated quote is an error.
3. Validate every row and collect every problem with its line number. Any problem stops the import: header mismatch, wrong field count, bad id, duplicate ident, unknown type, coordinates out of range, bad ISO country, bad IATA code, or two commercial airports with the same IATA code. Nothing is skipped silently.
4. Derive time zones from `zone.tab` (its checksum is recorded).
5. Stage: one transaction inserts the version row and all airport rows into `airport_staging`, then calls `airport_publish()`. The database refuses if the staged row count or the commercial count does not match the validated counts, or if the same file is already published (GO071, GO072, GO073). Any refusal rolls back the whole transaction.
6. Publish: `airport_publish()` moves the staged rows into `airports`, retires the previous version and deletes its airport rows, and points `airport_catalogue_pointer` at the new version. Searches read only the pointer's version, so a half-loaded import is never visible.

Re-running the same file reports `already-published` and changes nothing. A second file replaces the first. A published version cannot be rolled back (the rollback refuses, GO081).

Result on the attached file: 1 published version, 86,476 airport rows, 4,009 commercial, 0 staged rows.

## Search and lookup

- `GET /api/airports/search?q=&limit=` (public, 1 to 60 characters, limit 1 to 50, default 20). Returns the exact `total`, the `shown` count and `truncated`. There is no silent cap.
- `GET /api/airports/lookup?codes=` (public, up to 50 IATA codes). Names any IATA-coded airport and says whether it is commercial.
- `503 unavailable` when no catalogue is published. The page then shows that search is unavailable and offers no suggestions.

Ranking (`airport_search()`), highest first: IATA code exact 100; IATA prefix 80; ICAO code exact 90; municipality prefix 60; municipality contains 40; airport name contains 20; country code exact 15; country name 10. Equal scores are ordered by airport size (large, medium, small) and then by IATA code.

Two rules fix the reported bugs:
- A three-letter code never matches a country name. Country names match only for texts of four or more letters, and a two-letter text matches only an exact country code (`packages/airports/src/search-query.ts`). This is why FRA no longer ranks Charles de Gaulle first.
- Matches inside a word (municipality contains, name contains) need four or more letters, so FRA does not match "Roissy-en-France".

The browser holds no airport list. The picker calls the API (debounced, with stale answers discarded), shows "Showing N of M matches" when the list is shorter than the total, and labels airports from the catalogue. The fixture module (`packages/flights/src/airports.ts`) and its tests were removed.

## Known limits

- **Accents.** "Sao Paulo" does not match "São Paulo". The database does not fold accents. Customers must type the accented form for those municipalities.
- **Names that are not the city.** Narita's municipality is "Narita", so "Tokyo" returns only Haneda (HND). "Narita" finds NRT. The source defines the city.
- **Cities with several large airports.** The source names no main airport. Johannesburg offers JNB and HLA; São Paulo offers GRU and CGH; Buenos Aires offers EZE and AEP. Each is offered, ordered by code, with its name. GO does not choose a primary airport.
- **Multi-zone time zones** are unknown (see above).
- **Freshness.** The catalogue is a snapshot. OurAirports regenerates the file nightly. A refresh is a new file with a new checksum, so the pinned checksum must be updated deliberately after review.
- **Fares.** The development flight supplier prices only a few routes. Searches for other airports return "no flights" honestly. No fares are invented to cover the catalogue. Region-wide fares need a real supplier.

## Tests

- Unit (`packages/airports/test`, 28 tests): CSV parsing, commercial rules, time zones, validation refusals, country-match rules, SQL generation and escaping.
- Database (`supabase/tests/airport_catalogue.sql`, checks A1 to A12): ranking, the code-versus-country bug, exact totals, the limit, non-commercial airports never offered, lookup flags, time zones, duplicate publication refused, row-count refusal, search refused with no catalogue. `scripts/test-db.sh` also runs the migration's rollback round trip, the refusal of rollback while published, and a second file that retires the first.
- API integration (`apps/api/test/airport.integration.test.ts`, 6 tests): cities, names, codes and ICAO codes across Africa, Europe, Asia, North America, South America and Oceania; country names; totals; refusals; lookup.
- Browser (`scripts/browser-airport-journey.mjs`, run by `scripts/run-flight-journey.sh` against the full attached file): 23 picker queries across all six regions, then 5 real flight searches between airports on different continents. Each search must complete honestly; LOS to LHR returns the fixture fare, the others return "no flights".

Counts above are from the attached file and from the importer's dry run and publication report. Running the journey imports that file into the journey database with `AIRPORTS_CSV` (defaults to the attachment path).
