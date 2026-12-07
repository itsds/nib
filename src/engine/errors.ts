import Anthropic from '@anthropic-ai/sdk';
import { NibError, type ErrorCode } from '../shared/errors';

/**
 * Map anything an engine call can throw to a Nib error code.
 *
 * Specific SDK classes are checked first, most specific to least specific
 * (subclasses before their parents), then the API error `type` for errors
 * that arrive in a stream without a status. Messages are never matched: their
 * wording can change.
 */
export function toErrorCode(error: unknown, online = true): ErrorCode {
  if (error instanceof NibError) return error.code;

  // No response at all.
  if (error instanceof Anthropic.APIUserAbortError) return 'ABORTED';
  if (error instanceof Anthropic.APIConnectionTimeoutError) return 'TIMEOUT';
  if (error instanceof Anthropic.APIConnectionError) return online ? 'NETWORK' : 'OFFLINE';

  // Subclasses that carry an error code, before their status classes.
  if (
    error instanceof Anthropic.EnforcedSpendLimitReachedError ||
    error instanceof Anthropic.ContractSpendLimitReachedError ||
    error instanceof Anthropic.OrganizationOnHoldError
  ) {
    return 'BILLING';
  }

  // One class per HTTP status.
  if (error instanceof Anthropic.PaymentRequiredError) return 'BILLING';
  if (error instanceof Anthropic.AuthenticationError) return 'BAD_KEY';
  if (error instanceof Anthropic.PermissionDeniedError) return 'FORBIDDEN';
  if (error instanceof Anthropic.NotFoundError) return 'BAD_MODEL';
  if (error instanceof Anthropic.ContentTooLargeError) return 'TOO_LARGE';
  if (error instanceof Anthropic.RateLimitError) return 'RATE_LIMITED';
  if (error instanceof Anthropic.RequestTimeoutError) return 'TIMEOUT';
  if (error instanceof Anthropic.GatewayTimeoutError) return 'TIMEOUT';
  if (error instanceof Anthropic.OverloadedError) return 'OVERLOADED';
  if (error instanceof Anthropic.InternalServerError) return 'OVERLOADED';
  if (error instanceof Anthropic.BadRequestError) return 'BAD_REQUEST';

  // Anything else from the API, including errors inside a stream (no status).
  if (error instanceof Anthropic.APIError) {
    if (error.status === 402) return 'BILLING';
    switch (error.type) {
      case 'billing_error':
        return 'BILLING';
      case 'authentication_error':
        return 'BAD_KEY';
      case 'permission_error':
        return 'FORBIDDEN';
      case 'not_found_error':
        return 'BAD_MODEL';
      case 'rate_limit_error':
        return 'RATE_LIMITED';
      case 'timeout_error':
        return 'TIMEOUT';
      case 'overloaded_error':
      case 'api_error':
        return 'OVERLOADED';
      case 'invalid_request_error':
        return 'BAD_REQUEST';
      default:
        return 'UNKNOWN';
    }
  }

  // An AbortSignal fired outside the SDK.
  if (error instanceof DOMException && error.name === 'AbortError') return 'ABORTED';
  return 'UNKNOWN';
}
