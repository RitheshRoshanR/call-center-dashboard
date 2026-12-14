import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { handleIncomingWebhook, type WebhookServiceDependencies } from './service.js';

/**
 * Encapsulated Fastify plugin for POST /webhooks/calls.
 * Captures the exact raw Buffer body within this scope so HMAC verification
 * never depends on re-serialized JSON formatting.
 */
export function createWebhookRoutes(deps: WebhookServiceDependencies): FastifyPluginAsync {
  return async function webhookRoutes(app: FastifyInstance): Promise<void> {
    app.removeAllContentTypeParsers();

    app.addContentTypeParser(
      '*',
      { parseAs: 'buffer' },
      (_request, body, done) => {
        done(null, body);
      },
    );

    app.post('/webhooks/calls', async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(typeof request.body === 'string' ? request.body : '');

      const outcome = await handleIncomingWebhook(
        deps,
        rawBody,
        request.headers['x-signature'],
      );

      request.log.info(
        {
          eventId: outcome.eventId,
          runId: outcome.runId,
          type: outcome.type,
          outcome: outcome.status,
        },
        'Processed webhook event',
      );

      return reply.status(200).send(outcome);
    });
  };
}
