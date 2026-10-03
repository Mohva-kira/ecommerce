-- ===========================================================================
-- The chart of accounts is schema, not data.
--
-- It is inserted as migration DML rather than created at runtime, because the
-- posting service must be able to assume the accounts exist: a journal that has
-- to create its own account on the way in is a journal that can fail halfway and
-- leave a half-posted entry. The only accounts created at runtime are the
-- per-user USER_LIABILITY sub-accounts, which cannot be enumerated in advance.
--
-- Codes come from @corridor/shared LEDGER_ACCOUNT_CODE. Ids are fixed UUIDv7
-- literals so that an entry's account_id is stable across environments and a
-- ledger export from staging is readable against production.
-- ===========================================================================

INSERT INTO ledger_accounts (id, code, currency, type, subject_user_id, subject_key, normal_balance, label, created_at)
VALUES
  -- --- EUR book ------------------------------------------------------------
  -- An authorization is a contingent position, not cash: it belongs in a
  -- clearing account until it is captured or voided.
  ('01900000-0000-7000-8000-000000000001', 'PAYIN_AUTH_SUSPENSE', 'EUR', 'CLEARING',  NULL, 'GLOBAL', 'DEBIT',  'Pay-in authorizations awaiting capture or void (EUR)', NOW()),
  ('01900000-0000-7000-8000-000000000002', 'STRIPE_RECEIVABLE',   'EUR', 'ASSET',     NULL, 'GLOBAL', 'DEBIT',  'Captured, not yet settled by the PSP (EUR)',           NOW()),
  ('01900000-0000-7000-8000-000000000003', 'BANK_EUR',            'EUR', 'ASSET',     NULL, 'GLOBAL', 'DEBIT',  'European settlement bank account (EUR)',              NOW()),
  -- Parent of the per-user sub-accounts. Kept so the trial balance has a row
  -- even before any user exists.
  ('01900000-0000-7000-8000-000000000004', 'USER_LIABILITY',      'EUR', 'LIABILITY', NULL, 'GLOBAL', 'CREDIT', 'Obligation toward senders (EUR, unattributed)',        NOW()),
  ('01900000-0000-7000-8000-000000000005', 'FEE_REVENUE',         'EUR', 'REVENUE',   NULL, 'GLOBAL', 'CREDIT', 'Service fee revenue, recognized at capture (EUR)',    NOW()),
  -- The EUR side of the cross-currency bridge. Its residual against the XOF side
  -- is the real treasury exposure metric.
  ('01900000-0000-7000-8000-000000000006', 'FX_CLEARING',         'EUR', 'CLEARING',  NULL, 'GLOBAL', 'DEBIT',  'EUR leg of the EUR/XOF conversion bridge',            NOW()),
  ('01900000-0000-7000-8000-000000000007', 'PSP_FEE_EXPENSE',     'EUR', 'EXPENSE',   NULL, 'GLOBAL', 'DEBIT',  'PSP fees, from settlement reports (EUR)',             NOW()),
  -- Makes a payout-settled / capture-failed event an explicit, alertable loss
  -- instead of a silently unbalanced bridge.
  ('01900000-0000-7000-8000-000000000008', 'PAYIN_WRITEOFF',      'EUR', 'EXPENSE',   NULL, 'GLOBAL', 'DEBIT',  'Uncollectible pay-in after a settled payout (EUR)',   NOW()),

  -- --- XOF book ------------------------------------------------------------
  ('01900000-0000-7000-8000-000000000009', 'PREFUND_FLOAT',       'XOF', 'ASSET',     NULL, 'GLOBAL', 'DEBIT',  'Local prefunding float at the partner (XOF)',          NOW()),
  ('01900000-0000-7000-8000-00000000000a', 'PARTNER_RECEIVABLE',  'XOF', 'ASSET',     NULL, 'GLOBAL', 'DEBIT',  'Dispatched to the operator, credit unconfirmed (XOF)', NOW()),
  ('01900000-0000-7000-8000-00000000000b', 'FX_CLEARING',         'XOF', 'CLEARING',  NULL, 'GLOBAL', 'DEBIT',  'XOF leg of the EUR/XOF conversion bridge',             NOW()),
  ('01900000-0000-7000-8000-00000000000c', 'FX_ROUNDING',         'XOF', 'REVENUE',   NULL, 'GLOBAL', 'CREDIT', 'Swept sub-franc parity residuals (XOF)',               NOW()),
  ('01900000-0000-7000-8000-00000000000d', 'OPERATOR_FEE_EXPENSE','XOF', 'EXPENSE',   NULL, 'GLOBAL', 'DEBIT',  'Operator cash-in fees (XOF)',                          NOW())
ON CONFLICT (code, currency, subject_key) DO NOTHING;
