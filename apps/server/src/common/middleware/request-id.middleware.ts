/**
 * Request correlation id.
 *
 * Accepts an inbound `X-Request-Id` when it looks safe (so a gateway's id survives
 * into our logs) and mints a UUIDv7 otherwise. Echoed on the response and stamped
 * onto every `AuditLog` row, which is what makes an admin able to follow one user
 * action across the HTTP request, the queue jobs it spawned and the ledger journals
 * it posted.
 */
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { newId } from '../ids/uuid';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Conservative: printable ASCII, bounded length, no header-injection characters. */
const SAFE_INBOUND_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export interface RequestWithId extends Request {
  requestId?: string;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: RequestWithId, res: Response, next: NextFunction): void {
    const raw = req.headers[REQUEST_ID_HEADER];
    const inbound = Array.isArray(raw) ? raw[0] : raw;
    const requestId =
      inbound !== undefined && SAFE_INBOUND_ID.test(inbound) ? inbound : newId();
    req.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);
    next();
  }
}
