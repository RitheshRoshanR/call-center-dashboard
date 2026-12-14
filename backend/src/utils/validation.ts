import { BadRequestError } from './errors.js';

const MAX_IDENTIFIER_LENGTH = 128;

/**
 * Validates URL/query identifiers (run_id, call_id) to reject empty strings,
 * control characters, and oversized parameters.
 */
export function validateIdentifier(value: string | undefined, fieldName: string): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    throw new BadRequestError(`Parameter "${fieldName}" is required`, 'INVALID_PARAMETER');
  }
  if (trimmed.length > MAX_IDENTIFIER_LENGTH) {
    throw new BadRequestError(
      `Parameter "${fieldName}" must be at most ${MAX_IDENTIFIER_LENGTH} characters`,
      'INVALID_PARAMETER',
    );
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      throw new BadRequestError(
        `Parameter "${fieldName}" contains invalid control characters`,
        'INVALID_PARAMETER',
      );
    }
  }
  return trimmed;
}
