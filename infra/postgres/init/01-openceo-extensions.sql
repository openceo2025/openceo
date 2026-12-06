-- Runs once, when PostgreSQL initialises an empty data directory.
--
-- The extensions are created here rather than by a migration because a
-- migration that has to be superuser is a migration that cannot run against a
-- managed database later. `DB-001` owns the schema; this file owns only what
-- the server must be able to offer before any schema exists.
--
-- Both are created explicitly. Neither is ever an authorization mechanism:
-- `ltree` orders knowledge, `vector` ranks search candidates, and ownership is
-- decided by relational keys and server-side policy (INV-019).

CREATE EXTENSION IF NOT EXISTS ltree;
CREATE EXTENSION IF NOT EXISTS vector;

-- A separate database for the application, so Temporal's own tables and the
-- business tables cannot be confused for one another even by accident. Temporal
-- creates `temporal` and `temporal_visibility` itself at startup.
--
-- `openceo` is the database the image already created from POSTGRES_DB, so
-- nothing more is needed here. This file exists to prove the extensions were
-- installed deliberately.
