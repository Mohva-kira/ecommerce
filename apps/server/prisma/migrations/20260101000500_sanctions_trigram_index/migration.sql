-- ===========================================================================
-- Sanctions screening is SYNCHRONOUS and BLOCKING inside the initiation request
-- (architecture.md invariant #4: screening precedes any debit). That only works
-- if it is fast, which is why the gating check runs against a local replica with
-- a trigram index rather than against a remote API.
--
-- pg_trgm gives similarity search on a normalised name. The GIN index makes
-- `normalized_name % $1` and `similarity(...)` cheap enough for a p99 under 20 ms
-- on a list of a few hundred thousand entries.
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS sanctions_list_entries_normalized_name_trgm_idx
  ON sanctions_list_entries
  USING GIN (normalized_name gin_trgm_ops);

-- Token-level matching ("DOE JOHN" vs "JOHN DOE") walks the alias array too.
CREATE INDEX IF NOT EXISTS sanctions_list_entries_aliases_idx
  ON sanctions_list_entries
  USING GIN (aliases);

-- A screening decision records which replica snapshot produced it, so the admin
-- back-office can replay a historic decision. That lookup is by version.
CREATE INDEX IF NOT EXISTS aml_screenings_list_version_idx
  ON aml_screenings (list_version);

-- The gating ceiling check sums transactions under an advisory lock; this partial
-- index keeps that sum off a sequential scan as volume grows.
CREATE INDEX IF NOT EXISTS transactions_ceiling_window_idx
  ON transactions (sender_id, counts_toward_ceiling_at)
  WHERE counts_toward_ceiling_at IS NOT NULL;

-- The payout-unknown reconciliation sweep runs every 5 minutes and is only ever
-- interested in the handful of rows in an indeterminate state.
CREATE INDEX IF NOT EXISTS transactions_indeterminate_idx
  ON transactions (status, status_changed_at)
  WHERE status IN ('PAYOUT_UNKNOWN', 'RECONCILIATION_REQUIRED', 'PAYOUT_DISPATCHED');
