# 38. Supabase Security Advisor review (go-dev-free)

Project `go-dev-free` (eu-west-2, PostgreSQL 17). Migration `20261231000000_security_advisor_remediation`.
No secret, credential or customer data is recorded here.

## Audit of the intended access model

The access model is in `docs/19-security-remediation.md` and `docs/25-phase-19-1-schema-risks.md`:

- Signed-in users reach data only through row level security policies that check `aal2` and the caller's role.
- The airport catalogue, the hold, idempotency, quote and booking-internal tables are backend only. The service role is
  the only reader and writer. Migration `20261217000600` removed the default grants from `anon` and `authenticated`.
- Two groups of SECURITY DEFINER functions are executable by `authenticated` by design:
  - Predicates used inside RLS policies: `current_app_role`, `is_staff_mfa`, `is_admin_mfa`, `is_finance_mfa`,
    `is_super_admin_mfa`. A policy runs as the caller, so these must stay executable by `authenticated`.
  - Staff procedures: `staff_passenger_details`, and the four staff MFA reset procedures
    (`request_`, `verify_`, `complete_`, `cancel_staff_mfa_reset`). Each checks the caller's role, MFA session and
    assignment itself. `staff_passenger_details` also writes an access log entry.
- `anon` and `PUBLIC` cannot execute any function in `public`.

## Findings and actions

| Advisor | Count | Action |
|---|---|---|
| `rls_enabled_no_policy` (INFO) | 25 tables | Added an explicit restrictive deny policy for `anon` and `authenticated` on each table. These tables have no grant for those roles, so access is unchanged. Restrictive policies can only narrow access. Now 0 tables without a policy. |
| `function_search_path_mutable` (WARN) | 3 airport functions | Pinned `search_path` to `public, pg_temp`. All references are schema-qualified or `pg_catalog`. |
| `authenticated_security_definer_function_executable` (WARN) | 10 functions | **Not changed. Approved as documented exceptions.** Permissions are kept and the functions are not redesigned in this remediation. Any future move of the predicates to a private schema is a separate change. |
| `auth_leaked_password_protection` (WARN) | 1 | Approved to enable on go-dev-free. The change is an Auth setting, not SQL, and is recorded in the verification section below once it has been made and re-read. |

## Ledger

`public.go_schema_migrations` is the ledger that `scripts/migrate.mjs` reads. It holds 20 rows, one per repository
migration from `20261112000000_initial_schema.sql` through `20261217000600_airport_catalogue_permissions.sql`. Each row's
SHA-256 matches the file in the repository, so the airport migrations were applied and are recorded. The new migration
was recorded the same way (name and SHA-256 `771f145e9bf9767978ce50134d5578554d8bd10dfa1ef12fc003edb5176818b0`).

The Supabase CLI ledger (`supabase_migrations.schema_migrations`) has 7 rows with different version numbers. The
repository does not use it, so it was left unchanged. Its absence of airport rows is not a sign that the airport
migrations are unapplied.

## Verification

- Scratch PostgreSQL 16: the repository migrations, including the new one, apply in order. The RLS, constraint and
  booking lifecycle checks pass.
- `supabase/tests/security_advisor.sql` passes. Rollback `20261231000000_security_advisor_remediation.down.sql` was run and
  re-applied cleanly.
- The airport sample fixture (38 rows) was published with the importer's own SQL generator. `airport_permissions.sql` and
  `airport_catalogue.sql` pass.
- go-dev-free: the migration was applied in one transaction with the ledger row. Advisor now shows 2 WARN items (above).
