## Application Building Context

Read the following files in order before implementing
or making any architectural decision:

1. `context/project-overview.md` — product definition,
   goals, features, and scope
2. `context/architecture.md` — system structure,
   boundaries, storage model, and invariants
3. `context/ui-context.md` — theme, colors, typography,
   and component conventions
4. `context/code-standards.md` — implementation rules
   and conventions
5. `context/ai-workflow-rules.md` — development workflow,
   scoping rules, and delivery approach
6. `context/progress-tracker.md` — current phase,
   completed work, open questions, and next steps

Update `context/progress-tracker.md` after each
meaningful implementation change.

If implementation changes the architecture, scope, or
standards documented in the context files, update the
relevant file before continuing.

## Monorepo layout

npm workspaces + Turborepo. Run tasks from the repo root
(`npx turbo run build lint test`) or per workspace
(`npm --workspace @corridor/server run test`).

| Path | Workspace | Role |
| --- | --- | --- |
| `apps/server` | `@corridor/server` | NestJS BFF + Prisma + BullMQ. Also hosts `/admin/v1/*`. |
| `apps/mobile` | `@corridor/mobile` | Expo React Native, glassmorphic agent-first UI. |
| `apps/admin` | `@corridor/admin` | Vite + React + TanStack Router compliance back-office. |
| `packages/shared` | `@corridor/shared` | The contract: zod DTOs, enums, regulatory constants. |
| `packages/config` | `@corridor/config` | Shared tsconfig, ESLint and Prettier. |

`_legacy/` holds the original flat Expo scaffold, kept only as a
reference during the migration. Never import from it, never
modify it. It is gitignored and will be deleted.

## Non-negotiables

These come from `context/architecture.md` invariants and
`context/code-standards.md`. Violating one is a bug, not a
style preference.

- **Money is `BigInt` in minor units.** `eurCents` (exponent 2)
  and `xofUnits` (exponent 0 — the franc CFA has no subunit).
  No floats, ever. Amounts cross the wire as decimal strings,
  because `JSON.stringify` throws on BigInt and a JSON number
  loses precision above 2^53.
- **The EUR/XOF parity lives in exactly one place**:
  `packages/shared/src/constants/currency.ts`, as an exact
  rational (655957 / 1000). That file is protected — do not
  modify it without an explicit instruction in the active unit.
- **The ledger is append-only.** No `UPDATE`, no `DELETE`. A
  correction is a new compensating double entry. Only
  `apps/server/src/modules/ledger/posting.service.ts` writes
  ledger rows.
- **Only `transaction-engine/fsm` writes `Transaction.status`**,
  and only through the declarative transition table.
- **Every financial mutation needs an `Idempotency-Key`**
  (UUIDv7) and a step-up assertion.
- **Pay-In must be authorized before any payout order leaves.**
  Capture happens only after the disbursement is confirmed.
- **No `any`.** Use unions, `unknown` with narrowing, or a
  proper type. Validate every external input (API bodies,
  provider responses, webhooks) with zod or class-validator
  before it reaches business logic.
- **Fail-safe.** On doubt or a network anomaly, move to a safe
  state. Never assume an unverified disbursement either
  succeeded or failed — that is what `PAYOUT_UNKNOWN` is for.
- **`process.env` is read only in `apps/server/src/config`**,
  through a zod-validated schema.

## Local development

```
docker compose up -d        # postgres:16, redis:7, minio
cp .env.example .env
npm install
npm run db:deploy && npm run db:seed
```

Provider adapters default to `STUB`, so the whole money path
runs offline with no provider credentials. Stub outcomes are
selected by the last two digits of the beneficiary MSISDN:
`00` success, `01` payout rejected, `02` payout timeout,
`03` 3DS required, `04` capture failure.
