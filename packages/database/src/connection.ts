import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "./schema.ts";

export interface DatabaseConnectionOptions {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly username: string;
  readonly password: string;
  readonly maxConnections?: number;
}

export type DatabaseConnection = string | DatabaseConnectionOptions;

/** The only implicit connection is the disposable loopback development stack. */
export const LOCAL_DATABASE_OPTIONS: DatabaseConnectionOptions = Object.freeze({
  host: "127.0.0.1",
  port: 55432,
  database: "openceo",
  username: "openceo",
  password: "openceo-local-only",
  maxConnections: 4,
});

export type Database = PostgresJsDatabase<typeof schema>;

/** The transaction-scoped executor used by repositories and nested savepoints. */
export type DatabaseTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];
export type DatabaseExecutor = Database | DatabaseTransaction;

export interface DatabaseHandle {
  readonly db: Database;
  readonly close: () => Promise<void>;
}

/**
 * Opens the storage adapter. The domain package never imports this module;
 * applications choose the connection at the composition root.
 */
export function openDatabase(
  connection: DatabaseConnection = LOCAL_DATABASE_OPTIONS,
): DatabaseHandle {
  const client =
    typeof connection === "string"
      ? postgres(connection, { max: 4, onnotice: () => {} })
      : postgres({
          host: connection.host,
          port: connection.port,
          database: connection.database,
          username: connection.username,
          password: connection.password,
          max: connection.maxConnections ?? 4,
          onnotice: () => {},
        });
  const db = drizzle({ client, schema });
  return Object.freeze({
    db,
    close: () => client.end({ timeout: 5 }),
  });
}
