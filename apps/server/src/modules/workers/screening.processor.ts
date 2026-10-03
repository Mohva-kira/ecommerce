/**
 * The asynchronous screening pass.
 *
 * Runs after the response, alongside the payout. It can only DOWNGRADE a transaction -
 * flag it for review - and never unblock one the gating check held. That asymmetry is
 * what lets an asynchronous pass exist at all without weakening architecture.md
 * invariant #4: the check that gates a debit is the synchronous one.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUE } from '../../infrastructure';
import { ComplianceService } from '../compliance';

@Processor(QUEUE.COMPLIANCE_SCREENING, { concurrency: 10 })
export class ScreeningProcessor extends WorkerHost {
  constructor(private readonly compliance: ComplianceService) {
    super();
  }

  async process(job: Job<{ txId: string }>): Promise<void> {
    await this.compliance.enrich(job.data.txId);
  }
}
