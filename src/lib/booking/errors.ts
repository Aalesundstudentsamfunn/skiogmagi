export class BookingError extends Error {
  readonly code: string;
  readonly status: number;
  /** Seconds the client should wait before trying again. */
  readonly retryAfter?: number;

  constructor(code: string, status = 400, retryAfter?: number) {
    super(code);
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
