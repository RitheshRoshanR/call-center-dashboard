import type { PrismaClient } from '@prisma/client';
import { persistAndProjectEvent } from './repository.js';
import { parseAndValidateWebhook } from './schema.js';
import { verifyWebhookSignature } from './signature.js';

export type WebhookIngestOutcome =
  | { status: 'accepted'; runId: string; eventId: string; type: string }
  | { status: 'duplicate'; runId: string; eventId: string; type: string }
  | { status: 'ignored'; runId: string; eventId: string; type: string };

export interface WebhookServiceDependencies {
  prisma: PrismaClient;
  webhookSecret: string;
  onEventAccepted?: (runId: string) => void;
}

/**
 * Orchestrates webhook authentication, payload validation, idempotent persistence,
 * and projection updates without mixing HTTP concerns.
 */
export async function handleIncomingWebhook(
  deps: WebhookServiceDependencies,
  rawBody: Buffer,
  signatureHeader: string | string[] | undefined,
): Promise<WebhookIngestOutcome> {
  // 1. Authenticate raw bytes before parsing or validating body
  verifyWebhookSignature(rawBody, signatureHeader, deps.webhookSecret);

  // 2. Parse JSON and validate contract
  const validated = parseAndValidateWebhook(rawBody);

  // 3. Unknown event types with valid common fields are acknowledged (2xx) and ignored
  if (validated.kind === 'unknown') {
    return {
      status: 'ignored',
      runId: validated.runId,
      eventId: validated.eventId,
      type: validated.type,
    };
  }

  // 4. Persist known event and project onto calls/agents atomically
  const persisted = await persistAndProjectEvent(
    deps.prisma,
    validated.event,
    validated.occurredAt,
    validated.rawPayload,
  );

  if (persisted.status === 'accepted') {
    deps.onEventAccepted?.(persisted.runId);
  }

  return {
    status: persisted.status,
    runId: persisted.runId,
    eventId: persisted.eventId,
    type: validated.event.type,
  };
}
