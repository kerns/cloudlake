/** An answer other than success. `body` is sent as JSON as it is. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Record<string, string> = {},
  ) {
    super(typeof body === 'string' ? body : JSON.stringify(body))
  }
}

const REASON: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  429: 'Too Many Requests',
  501: 'Not Implemented',
}

/** The gateway's error shape: `{statusCode, error, message}`. */
export function boom(status: number, message: string, extra: Record<string, unknown> = {}) {
  return new HttpError(status, {
    statusCode: status,
    error: REASON[status] ?? 'Error',
    message,
    ...extra,
  })
}

/** The Content Lake's error shape: `{error: {type, description}}`. */
export function lake(status: number, type: string, description: string) {
  return new HttpError(status, {error: {type, description}})
}

export const unsupported = (what: string) =>
  boom(501, `${what} is not supported by this server`)
