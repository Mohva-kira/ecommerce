-- ===========================================================================
-- Double-entry balance, enforced by the database rather than by application
-- discipline: debits = credits per journal AND PER CURRENCY.
--
-- Two books (EUR and XOF) are bridged by FX_CLEARING, which exists in both. The
-- grouping by currency is therefore load-bearing: a journal that balanced only
-- "in total" would be one where an amount of euros silently offsets an amount of
-- francs, i.e. an implicit exchange rate inside the ledger. invariant #5 forbids
-- exactly that.
--
-- DEFERRABLE INITIALLY DEFERRED is mandatory, not a tuning choice: the lines of a
-- journal are inserted one at a time, so after the first INSERT the journal is
-- legitimately unbalanced. The equality only holds at COMMIT.
-- ===========================================================================

CREATE OR REPLACE FUNCTION corridor_assert_journal_balanced()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_id text;
  offending record;
BEGIN
  -- Works for a trigger on either table: the header carries `id`, a line carries
  -- `ledger_transaction_id`.
  IF TG_TABLE_NAME = 'ledger_transactions' THEN
    target_id := NEW.id;
  ELSE
    target_id := NEW.ledger_transaction_id;
  END IF;

  SELECT e.currency,
         COALESCE(SUM(CASE WHEN e.direction = 'DEBIT'  THEN e.amount ELSE 0 END), 0) AS debits,
         COALESCE(SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE 0 END), 0) AS credits
    INTO offending
    FROM ledger_entries e
   WHERE e.ledger_transaction_id = target_id
   GROUP BY e.currency
  HAVING COALESCE(SUM(CASE WHEN e.direction = 'DEBIT'  THEN e.amount ELSE 0 END), 0)
      <> COALESCE(SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE 0 END), 0)
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'LEDGER_UNBALANCED: journal % does not balance in %: debits=% credits=%',
      target_id, offending.currency, offending.debits, offending.credits
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- A header with no lines at all is also rejected: an empty journal is a bug,
  -- not a balanced one.
  IF TG_TABLE_NAME = 'ledger_transactions'
     AND NOT EXISTS (SELECT 1 FROM ledger_entries WHERE ledger_transaction_id = target_id) THEN
    RAISE EXCEPTION 'LEDGER_UNBALANCED: journal % has no entries', target_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_transactions_balanced ON ledger_transactions;
CREATE CONSTRAINT TRIGGER trg_ledger_transactions_balanced
  AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION corridor_assert_journal_balanced();

-- Also guards a line appended to an already-committed journal, which the header
-- trigger alone would not see.
DROP TRIGGER IF EXISTS trg_ledger_entries_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION corridor_assert_journal_balanced();

-- A line's amount is always positive; the sign lives in `direction`. A signed
-- amount is how two negatives come to "balance".
ALTER TABLE ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_amount_positive;
ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_amount_positive CHECK (amount > 0);

-- A line's currency must match its account's currency.
CREATE OR REPLACE FUNCTION corridor_assert_entry_currency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  account_currency "Currency";
BEGIN
  SELECT currency INTO account_currency FROM ledger_accounts WHERE id = NEW.account_id;
  IF account_currency IS DISTINCT FROM NEW.currency THEN
    RAISE EXCEPTION
      'LEDGER_UNBALANCED: entry currency % does not match account % currency %',
      NEW.currency, NEW.account_id, account_currency
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_entries_currency ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_currency
  BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION corridor_assert_entry_currency();
