import crypto from 'node:crypto';
import { UnauthorizedError } from '../../utils/errors.js';

const SIGNATURE_PREFIX = 'sha256=';
const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Computes the expected X-Signature header value for a raw webhook payload.
 */
export function computeWebhookSignature(rawBody: Buffer | string, secret: string): string {
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `${SIGNATURE_PREFIX}${digest}`;
}

/**
 * Verifies X-Signature: sha256=<hex> against the raw request body using
 * constant-time comparison. Throws UnauthorizedError (401) on any mismatch.
 */
export function verifyWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | string[] | undefined,
  secret: string,
): void {
  if (typeof signatureHeader !== 'string' || !signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    throw new UnauthorizedError('Missing or malformed webhook signature', 'INVALID_SIGNATURE');
  }

  const providedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!HEX_SHA256_REGEX.test(providedHex)) {
    throw new UnauthorizedError('Invalid webhook signature format', 'INVALID_SIGNATURE');
  }

  const expectedDigest = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const providedDigest = Buffer.from(providedHex, 'hex');

  if (
    providedDigest.length !== expectedDigest.length ||
    !crypto.timingSafeEqual(providedDigest, expectedDigest)
  ) {
    throw new UnauthorizedError('Invalid webhook signature', 'INVALID_SIGNATURE');
  }
}
