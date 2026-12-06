# ADR 0010: Use Drizzle for the first PostgreSQL schema and migration boundary

- Status: Accepted
- Date: 2026-08-14
- Supersedes: none

## Context

M4 needs PostgreSQL to become the durable source of truth without allowing an
ORM record to replace the domain model. The first schema must preserve company
boundaries in the database itself, make state values finite, and be safe to
apply again after a process restart. The normal repository gate must still run
without a database connection; only the explicit infrastructure verification
uses the local stack.

## Decision

`@openceo/database` uses the following exact dependencies, verified against
official package and documentation sources on 2026-08-14:

| Package       | Version   | Role                                                       |
| ------------- | --------- | ---------------------------------------------------------- |
| `drizzle-orm` | `0.45.2`  | typed PostgreSQL schema and query builder                  |
| `drizzle-kit` | `0.31.10` | generated SQL migration and consistency checks             |
| `postgres`    | `3.4.9`   | PostgreSQL wire client for the Drizzle postgres-js adapter |

- [Drizzle PostgreSQL guide](https://orm.drizzle.team/docs/get-started/postgresql-new)
  documents supported PostgreSQL drivers and the schema/migration layout.
- [Drizzle Kit overview](https://orm.drizzle.team/docs/kit-overview) documents
  `generate`, `migrate`, and `check`; this repository uses generated SQL and
  the ORM migrator, not schema push, as the repeatable path.
- [Drizzle ORM package](https://www.npmjs.com/package/drizzle-orm) and
  [Drizzle Kit package](https://www.npmjs.com/package/drizzle-kit) record the
  exact package releases selected here.
- `drizzle-orm 0.45.2` is used because the official
  [security advisory](https://github.com/drizzle-team/drizzle-orm/security/advisories/GHSA-gpj5-g38j-94v9)
  identifies it as the patched release for the affected identifier escaping
  issue.

The schema contains `companies`, `memberships`,
`membership_capabilities`, `projects`, `employee_profiles`, `employments`,
`work_items`, and `runs`. State machines are PostgreSQL enums matching the
domain package. Company/project ownership is carried through composite foreign
keys, and run identity plus `(work_item_id, attempt)` are unique. Membership
capabilities are rows rather than JSONB so an authorization query cannot treat
a document field, ltree path, or vector result as authority.

`src/schema.ts` is the schema source. Drizzle Kit writes the SQL and metadata
under `packages/database/migrations/`; those generated files are not hand
edited. The package's `migration:check` applies the generated migrations twice,
checks the expected tables and `ltree`/`vector` extensions, then exercises the
cross-company foreign key, duplicate-attempt constraint, and repository scope.
The local infrastructure initialization owns extension installation; this task
verifies that the extensions are present and does not use them for authorization.

The default Drizzle migration journal (`drizzle.__drizzle_migrations`) is used
for one OpenCEO database. A future multi-project database arrangement needs a
new reviewed decision rather than silently changing the journal namespace.

## Consequences

- TypeScript schema changes have a reviewable SQL migration and a consistency
  check before application.
- The database package can be imported by an application composition root, but
  the pure domain package remains free of Drizzle, PostgreSQL, and provider
  types.
- `corepack pnpm run gate` remains database-free; `migration:check` requires
  `infra:up` or an explicitly supplied `DATABASE_URL` for a disposable database.
- The local connection fallback is the loopback, disposable credential already
  defined by ADR 0009. No production credential is committed or required.

## Non-goals

This ADR does not implement authorization membership policy, outbox atomicity,
approval records, ledger entries, provider adapters, production migrations, or
real user data. Those remain separate tasks with their own contracts and tests.
