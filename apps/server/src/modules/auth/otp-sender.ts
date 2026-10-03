/**
 * OTP delivery port.
 *
 * No SMS provider is chosen in the specs, so delivery sits behind a port exactly like
 * the payment providers do. The default adapter only logs, which is enough to drive the
 * whole login flow locally and in tests without an SMS account.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config';

export abstract class OtpSender {
  abstract send(phoneE164: string, code: string): Promise<void>;
}

@Injectable()
export class LogOtpSender extends OtpSender {
  private readonly logger = new Logger(LogOtpSender.name);
  /**
   * Last code per phone. A test seam, not a feature: an e2e test needs the code the
   * "SMS" carried, and reading it back here is simpler than scraping logs.
   */
  private readonly lastCodes = new Map<string, string>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    super();
  }

  send(phoneE164: string, code: string): Promise<void> {
    // In production this adapter must not be the one wired: a log-only sender there
    // would silently lock every user out. Refused loudly rather than degraded quietly.
    if (this.config.isProduction) {
      throw new Error('LogOtpSender is a development adapter; wire a real SMS sender');
    }
    this.lastCodes.set(phoneE164, code);
    this.logger.debug(`OTP for ${phoneE164}: ${code}`);
    return Promise.resolve();
  }

  lastCodeFor(phoneE164: string): string | undefined {
    return this.lastCodes.get(phoneE164);
  }
}
