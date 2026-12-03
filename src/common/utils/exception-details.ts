/**
 * What an HTTP exception carries besides its message (`new ConflictException({ message, capability, limit })`), to send the caller as `details`. The plan limits tell which capability and
 * which limit, so a screen can say "your plan allows 1" instead of a bare refusal. `{}` when there is nothing more (a string response, or only `message`, `error` and `statusCode`).
 */
export function exceptionDetails(exceptionResponse: unknown): { details?: Record<string, unknown> } {
  if (typeof exceptionResponse !== 'object' || exceptionResponse === null) {
    return {};
  }
  const { message: _message, error: _error, statusCode: _statusCode, ...extra } = exceptionResponse as Record<string, unknown>;
  return Object.keys(extra).length > 0 ? { details: extra } : {};
}
