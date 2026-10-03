-- Dual control: financial admin actions wait for a second, distinct administrator.

CREATE TYPE "ApprovalKind" AS ENUM ('REFUND', 'LEDGER_ADJUSTMENT');
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED');

CREATE TABLE "admin_approvals" (
    "id" TEXT NOT NULL,
    "kind" "ApprovalKind" NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "payload" JSONB NOT NULL,
    "justification" TEXT NOT NULL,
    "requested_by_admin_id" TEXT NOT NULL,
    "decided_by_admin_id" TEXT,
    "decision_note" TEXT,
    "result_ref" TEXT,
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),
    "executed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_approvals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admin_approvals_status_created_at_idx" ON "admin_approvals"("status", "created_at");
CREATE INDEX "admin_approvals_requested_by_admin_id_idx" ON "admin_approvals"("requested_by_admin_id");

-- The two administrators must differ. Enforced here as well as in the service, so a bug
-- or a direct SQL write cannot approve one's own request.
ALTER TABLE "admin_approvals"
  ADD CONSTRAINT "admin_approvals_distinct_approver"
  CHECK ("decided_by_admin_id" IS NULL OR "decided_by_admin_id" <> "requested_by_admin_id");

-- The migrator-created table must be usable by the application role.
GRANT SELECT, INSERT, UPDATE, DELETE ON "admin_approvals" TO app_runtime;
