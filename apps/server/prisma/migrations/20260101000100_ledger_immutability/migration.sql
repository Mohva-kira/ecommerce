-- ===========================================================================
-- architecture.md invariant #3 — "Immuabilite Integrale du Grand Livre".
--
-- Defended in THREE layers, because relying on one is how this invariant erodes
-- silently:
--
--   1. Statement-level triggers. STATEMENT and not ROW, because a ROW trigger is
--      never fired by TRUNCATE: `TRUNCATE ledger_entries` would wipe the ledger
--      with a row trigger happily installed. A statement trigger covers raw SQL
--      from any client, psql included.
--   2. Revoked privileges on a non-owner role. `app_runtime` does not own these
--      tables, so it cannot `ALTER TABLE ... DISABLE TRIGGER` to get around
--      layer 1 either. This is the layer that survives a compromised
--      application credential.
--   3. A Prisma client extension (src/infrastructure/prisma) that refuses the
--      call before it leaves Node, so a developer gets a readable error instead
--      of a Postgres code.
-- ===========================================================================

-- --- Roles -----------------------------------------------------------------
-- `app_migrator` owns the schema and is used only by `prisma migrate`.
-- `app_runtime` carries the application connection.
-- Created idempotently: `CREATE ROLE` has no IF NOT EXISTS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_migrator') THEN
    CREATE ROLE app_migrator NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    -- The dev password matches .env.example. In any deployed environment this
    -- role is created out of band with a managed secret.
    CREATE ROLE app_runtime LOGIN PASSWORD 'app_runtime_dev_secret';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT USAGE ON SCHEMA public TO app_migrator;

-- Default privileges for everything the migrator creates from now on.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

-- --- Layer 2: the append-only tables are INSERT + SELECT only --------------
REVOKE UPDATE, DELETE, TRUNCATE ON ledger_entries       FROM app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON ledger_transactions  FROM app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs           FROM app_runtime;
GRANT  SELECT, INSERT              ON ledger_entries       TO app_runtime;
GRANT  SELECT, INSERT              ON ledger_transactions  TO app_runtime;
GRANT  SELECT, INSERT              ON audit_logs           TO app_runtime;

-- --- Layer 1: statement-level triggers -------------------------------------
CREATE OR REPLACE FUNCTION corridor_deny_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'LEDGER_IMMUTABLE: % on % is forbidden. A correction is a new compensating double entry (architecture.md invariant #3).',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION corridor_deny_mutation();

DROP TRIGGER IF EXISTS trg_ledger_transactions_immutable ON ledger_transactions;
CREATE TRIGGER trg_ledger_transactions_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION corridor_deny_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION corridor_deny_mutation();
