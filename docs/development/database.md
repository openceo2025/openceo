# Database development

`@openceo/database` owns the PostgreSQL schema, generated migrations, and
company/project-scoped repositories. The domain package remains pure and does
not import Drizzle or PostgreSQL.

## Commands

Run the local stack first when using the database:

```powershell
corepack pnpm run infra:up
corepack pnpm --filter @openceo/database run migration:check
corepack pnpm --filter @openceo/database run migration:lint
corepack pnpm --filter @openceo/database run test
```

`migration:check` applies the generated migrations twice, verifies the core
tables and `ltree`/`vector`, rejects a cross-company work item, rejects a
duplicate run attempt, and checks that a project is invisible outside its
company/project scope. It uses `DATABASE_URL` when supplied; otherwise it uses
the loopback-only disposable database from [ADR 0009](../decisions/0009-local-infrastructure-pinning.md).
It does not print the connection value.

`migration:lint` is offline and runs `drizzle-kit check`. `test` is also
offline: it checks the schema source and state enum correspondence. The root
`gate` deliberately does not start Docker.

## Changing the schema

1. Edit `packages/database/src/schema.ts` and its tests.
2. Run `corepack pnpm --filter @openceo/database run generate`.
3. Inspect the generated SQL and metadata under `packages/database/migrations/`.
4. Run `migration:lint`, `migration:check`, and the root `gate`.
5. Update [ADR 0010](../decisions/0010-database-schema-and-migrations.md) or a
   new ADR when the boundary or migration policy changes.

Do not use `drizzle-kit push` for the repository verification path. Do not use
`ltree`, `vector`, or JSONB as authorization state; ownership and capability
checks remain relational and server-side.
