-- ===========================================================================
-- Transaction arithmetic and 2-Phase Commit ordering as database constraints.
--
-- The point is to make architecture.md invariant #2 UNFALSIFIABLE rather than
-- merely implemented: no application bug, no manual SQL fix, no future worker can
-- record a payout dispatched before the pay-in was authorized, because the row
-- will not be accepted.
-- ===========================================================================

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_amounts_non_negative;
ALTER TABLE transactions ADD CONSTRAINT tx_amounts_non_negative CHECK (
  gross_eur_cents     >= 0 AND
  fee_eur_cents       >= 0 AND
  principal_eur_cents >= 0 AND
  payout_xof_units    >= 0
);

-- gross = fee + principal. The fee is broken out, never folded in
-- (project-overview.md "frais transparents").
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_gross_equals_fee_plus_principal;
ALTER TABLE transactions ADD CONSTRAINT tx_gross_equals_fee_plus_principal CHECK (
  gross_eur_cents = fee_eur_cents + principal_eur_cents
);

-- The parity is a legal fixed rate (invariant #5), stored per row for audit
-- replay. The denominator carries the EUR exponent too, so the whole conversion
-- is checkable here: payout = floor(principal * num / (den * 100)).
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_parity_positive;
ALTER TABLE transactions ADD CONSTRAINT tx_parity_positive CHECK (
  parity_num > 0 AND parity_den > 0
);

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_payout_matches_parity;
ALTER TABLE transactions ADD CONSTRAINT tx_payout_matches_parity CHECK (
  payout_xof_units = (principal_eur_cents * parity_num) / (parity_den * 100)
);

-- invariant #2, the strict ordering of the financial 2-Phase Commit: a payout
-- order may not be recorded as dispatched unless the pay-in was authorized first,
-- and not later than the dispatch.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_2pc_ordering;
ALTER TABLE transactions ADD CONSTRAINT tx_2pc_ordering CHECK (
  payout_dispatched_at IS NULL
  OR (payin_authorized_at IS NOT NULL AND payin_authorized_at <= payout_dispatched_at)
);

-- Corollary: capture happens only after the pay-in was authorized.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_capture_after_auth;
ALTER TABLE transactions ADD CONSTRAINT tx_capture_after_auth CHECK (
  payin_captured_at IS NULL
  OR (payin_authorized_at IS NOT NULL AND payin_authorized_at <= payin_captured_at)
);

-- A single authorization cannot be both captured and voided.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS tx_capture_xor_void;
ALTER TABLE transactions ADD CONSTRAINT tx_capture_xor_void CHECK (
  payin_captured_at IS NULL OR payin_voided_at IS NULL
);

-- Ledger line amounts and journal shape are constrained in the balance migration.
-- Float snapshots: delta must be the stated difference, so a snapshot cannot
-- quietly disagree with itself.
ALTER TABLE float_snapshots DROP CONSTRAINT IF EXISTS float_delta_consistent;
ALTER TABLE float_snapshots ADD CONSTRAINT float_delta_consistent CHECK (
  delta_xof_units = provider_xof_units - ledger_xof_units
);

-- A ceiling hold reserves a positive amount over a non-empty window.
ALTER TABLE compliance_holds DROP CONSTRAINT IF EXISTS hold_positive_window;
ALTER TABLE compliance_holds ADD CONSTRAINT hold_positive_window CHECK (
  xof_units > 0 AND window_start < window_end
);

-- A quote's arithmetic obeys the same identities as the transaction it prices,
-- so a transfer cannot be derived from an internally inconsistent quote.
ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quote_gross_equals_fee_plus_principal;
ALTER TABLE quotes ADD CONSTRAINT quote_gross_equals_fee_plus_principal CHECK (
  gross_eur_cents = fee_eur_cents + principal_eur_cents
  AND payout_xof_units = (principal_eur_cents * parity_num) / (parity_den * 100)
  AND residual_den > 0
  AND residual_num >= 0
  AND residual_num < residual_den
);

-- Fee rules: a band must be non-empty and the percentage is basis points, so it
-- is an integer between 0 and 10000.
ALTER TABLE fee_rules DROP CONSTRAINT IF EXISTS fee_rule_sane;
ALTER TABLE fee_rules ADD CONSTRAINT fee_rule_sane CHECK (
  min_eur_cents >= 0
  AND (max_eur_cents IS NULL OR max_eur_cents > min_eur_cents)
  AND percent_bps BETWEEN 0 AND 10000
  AND fixed_fee_eur_cents >= 0
  AND min_fee_eur_cents >= 0
  AND (max_fee_eur_cents IS NULL OR max_fee_eur_cents >= min_fee_eur_cents)
);
