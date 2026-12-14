import { z } from 'zod';
import { BadRequestError } from '../../utils/errors.js';

export const KNOWN_EVENT_TYPES = [
  'call.queued',
  'call.ringing',
  'call.answered',
  'call.ended',
  'agent.status_changed',
] as const;

export type KnownEventType = (typeof KNOWN_EVENT_TYPES)[number];

const KNOWN_EVENT_SET = new Set<string>(KNOWN_EVENT_TYPES);

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Parses an event timestamp string strictly. Rejects non-ISO strings,
 * NaN dates, and invalid calendar dates (e.g., 2026-02-30).
 */
export function parseOccurredAt(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!ISO_TIMESTAMP_REGEX.test(trimmed)) {
    return null;
  }

  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  // Guard against JS Date rollover (e.g. 2026-02-30 rolling into March)
  const [datePart] = trimmed.split(/[T ]/);
  if (datePart) {
    const [yearStr, monthStr, dayStr] = datePart.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);

    // Validate calendar components using a UTC date constructed directly from Y/M/D
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() + 1 !== month ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
  }

  return date;
}

const nonEmptyString = z.string().trim().min(1);

const baseEnvelopeSchema = z.object({
  event_id: nonEmptyString,
  run_id: nonEmptyString,
  type: nonEmptyString,
  occurred_at: nonEmptyString,
});

const callQueuedSchema = baseEnvelopeSchema.extend({
  type: z.literal('call.queued'),
  call_id: nonEmptyString,
  data: z
    .object({
      from: z.string().optional(),
      queue: z.string().optional(),
    })
    .optional(),
});

const callRingingSchema = baseEnvelopeSchema.extend({
  type: z.literal('call.ringing'),
  call_id: nonEmptyString,
  agent_id: nonEmptyString,
});

const callAnsweredSchema = baseEnvelopeSchema.extend({
  type: z.literal('call.answered'),
  call_id: nonEmptyString,
  agent_id: nonEmptyString,
});

const callEndedSchema = baseEnvelopeSchema.extend({
  type: z.literal('call.ended'),
  call_id: nonEmptyString,
  data: z.object({
    reason: z.enum(['completed', 'abandoned']),
  }),
});

const agentStatusChangedSchema = baseEnvelopeSchema.extend({
  type: z.literal('agent.status_changed'),
  agent_id: nonEmptyString,
  data: z.object({
    status: z.enum(['available', 'on_call', 'break', 'offline']),
    name: z.string().optional(),
  }),
});

const knownEventSchema = z.discriminatedUnion('type', [
  callQueuedSchema,
  callRingingSchema,
  callAnsweredSchema,
  callEndedSchema,
  agentStatusChangedSchema,
]);

export type KnownWebhookEvent = z.infer<typeof knownEventSchema>;

export type ValidatedWebhookPayload =
  | {
      kind: 'unknown';
      eventId: string;
      runId: string;
      type: string;
      occurredAt: Date;
    }
  | {
      kind: 'known';
      event: KnownWebhookEvent;
      occurredAt: Date;
      rawPayload: Record<string, unknown>;
    };

/**
 * Parses raw JSON bytes and validates the webhook payload contract.
 * Throws BadRequestError (400) for invalid JSON, missing fields, or invalid timestamps.
 */
export function parseAndValidateWebhook(rawBody: Buffer): ValidatedWebhookPayload {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new BadRequestError('Malformed JSON request body', 'INVALID_JSON');
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    throw new BadRequestError('Webhook body must be a JSON object', 'INVALID_PAYLOAD');
  }

  const baseResult = baseEnvelopeSchema.safeParse(parsedJson);
  if (!baseResult.success) {
    const details = baseResult.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new BadRequestError(`Missing or invalid required fields: ${details}`, 'INVALID_PAYLOAD');
  }

  const occurredAt = parseOccurredAt(baseResult.data.occurred_at);
  if (!occurredAt) {
    throw new BadRequestError(
      'occurred_at must be a valid ISO-8601 timestamp',
      'INVALID_TIMESTAMP',
    );
  }

  if (!KNOWN_EVENT_SET.has(baseResult.data.type)) {
    return {
      kind: 'unknown',
      eventId: baseResult.data.event_id,
      runId: baseResult.data.run_id,
      type: baseResult.data.type,
      occurredAt,
    };
  }

  const knownResult = knownEventSchema.safeParse(parsedJson);
  if (!knownResult.success) {
    const details = knownResult.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new BadRequestError(
      `Invalid fields for event type ${baseResult.data.type}: ${details}`,
      'INVALID_PAYLOAD',
    );
  }

  return {
    kind: 'known',
    event: knownResult.data,
    occurredAt,
    rawPayload: parsedJson as Record<string, unknown>,
  };
}
