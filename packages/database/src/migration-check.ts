import { fileURLToPath } from "node:url";
import process from "node:process";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { companyId, projectId, runId, workItemId } from "@openceo/domain";
import { LOCAL_DATABASE_OPTIONS, openDatabase } from "./connection.ts";
import { createRepositories } from "./repositories.ts";
import { companies, projects, runs, workItems } from "./schema.ts";

const EXPECTED_TABLES = [
  "agencies",
  "aggregate_streams",
  "activity_executions",
  "companies",
  "consumer_cursors",
  "consumer_event_receipts",
  "employee_profiles",
  "employments",
  "idempotency_records",
  "membership_capabilities",
  "memberships",
  "outbox_messages",
  "projects",
  "runs",
  "runtime_events",
  "work_items",
] as const;

function requireCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function verifyDatabaseShape(
  db: ReturnType<typeof openDatabase>["db"],
): Promise<void> {
  const tableRows = await db.execute(sql`
    select table_name
    from information_schema.tables
    where table_schema = 'public'
      and table_name in (${sql.join(
        EXPECTED_TABLES.map((name) => sql`${name}`),
        sql`, `,
      )})
    order by table_name
  `);
  const actualTables = new Set(
    tableRows.map((row) => String(row["table_name"])),
  );
  for (const table of EXPECTED_TABLES) {
    requireCondition(actualTables.has(table), `missing table: ${table}`);
  }

  const extensionRows = await db.execute(sql`
    select extname
    from pg_extension
    where extname in ('ltree', 'vector')
    order by extname
  `);
  const extensions = new Set(
    extensionRows.map((row) => String(row["extname"])),
  );
  requireCondition(extensions.has("ltree"), "missing extension: ltree");
  requireCondition(extensions.has("vector"), "missing extension: vector");
}

async function verifyConstraints(
  db: ReturnType<typeof openDatabase>["db"],
): Promise<void> {
  const companyA = companyId("dbcheck-company-a");
  const companyB = companyId("dbcheck-company-b");
  const projectA = projectId("dbcheck-project-a");
  const workA = workItemId("dbcheck-work-item-a");
  const workCross = workItemId("dbcheck-work-cross");
  const runA = runId("dbcheck-run-a");
  const runDuplicateAttempt = runId("dbcheck-run-b");

  try {
    await db.insert(companies).values([{ id: companyA }, { id: companyB }]);
    await db.insert(projects).values({ id: projectA, companyId: companyA });

    let crossCompanyRejected = false;
    try {
      await db.insert(workItems).values({
        id: workCross,
        companyId: companyB,
        projectId: projectA,
      });
    } catch {
      crossCompanyRejected = true;
    }
    requireCondition(
      crossCompanyRejected,
      "a work item crossed a company/project foreign key",
    );

    await db.insert(workItems).values({
      id: workA,
      companyId: companyA,
      projectId: projectA,
    });
    await db.insert(runs).values({
      id: runA,
      companyId: companyA,
      projectId: projectA,
      workItemId: workA,
    });

    let duplicateAttemptRejected = false;
    try {
      await db.insert(runs).values({
        id: runDuplicateAttempt,
        companyId: companyA,
        projectId: projectA,
        workItemId: workA,
      });
    } catch {
      duplicateAttemptRejected = true;
    }
    requireCondition(
      duplicateAttemptRejected,
      "a work item accepted two runs with the same attempt",
    );

    const repositories = createRepositories(db);
    const scopedProject = await repositories.projects.find({
      companyId: companyA,
      projectId: projectA,
    });
    requireCondition(scopedProject !== null, "scoped project was not found");
    const hiddenProject = await repositories.projects.find({
      companyId: companyB,
      projectId: projectA,
    });
    requireCondition(
      hiddenProject === null,
      "a project was visible outside its company scope",
    );
  } finally {
    await db.delete(runs).where(eq(runs.id, runA));
    await db.delete(workItems).where(eq(workItems.id, workA));
    await db.delete(workItems).where(eq(workItems.id, workCross));
    await db.delete(projects).where(eq(projects.id, projectA));
    await db.delete(companies).where(eq(companies.id, companyA));
    await db.delete(companies).where(eq(companies.id, companyB));
  }
}

async function main(): Promise<void> {
  const migrationsFolder = fileURLToPath(
    new URL("../migrations", import.meta.url),
  );
  const handle = openDatabase(
    process.env["DATABASE_URL"] ?? LOCAL_DATABASE_OPTIONS,
  );
  try {
    const migrationConfig = { migrationsFolder } as const;
    await migrate(handle.db, migrationConfig);
    await migrate(handle.db, migrationConfig);
    await verifyDatabaseShape(handle.db);
    await verifyConstraints(handle.db);
    process.stdout.write(
      "Migration check passed: applied twice, schema verified, extensions present, constraints and scopes enforced.\n",
    );
  } finally {
    await handle.close();
  }
}

main().catch(() => {
  process.stderr.write(
    "Migration check failed. Start the local PostgreSQL stack or provide DATABASE_URL for a disposable database.\n",
  );
  process.exitCode = 1;
});
