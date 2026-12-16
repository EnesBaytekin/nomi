import { ERROR_HTTP_STATUS, ERROR_MESSAGES } from "@nomi/shared";
import type { ErrorCode, ErrorDetail } from "@nomi/shared";

/** Throw this from routes/repositories; the central error handler turns it into the shared ErrorResponse. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: ErrorDetail[] | undefined;
  readonly headers: Record<string, string> | undefined;

  constructor(
    code: ErrorCode,
    options: { message?: string; details?: ErrorDetail[]; headers?: Record<string, string>; cause?: unknown } = {},
  ) {
    super(options.message ?? ERROR_MESSAGES[code], options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.statusCode = ERROR_HTTP_STATUS[code];
    this.details = options.details;
    this.headers = options.headers;
  }
}
