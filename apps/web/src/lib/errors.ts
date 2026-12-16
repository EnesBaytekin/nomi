import { ERROR_MESSAGES, type ErrorCode } from "@nomi/shared";

/** An API or transport failure. `status` is 0 when the server was never reached. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | null;
  readonly retryAfterSeconds: number | null;

  constructor(status: number, code: ErrorCode | null, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }
}

/**
 * A request was bound to one user (`expectUserId`) but the signed-in account is now another one
 * (another tab logged in as someone else). Nothing was sent.
 */
export class WrongUserError extends Error {
  constructor() {
    super("Başka bir hesaba geçildi; istek gönderilmedi.");
    this.name = "WrongUserError";
  }
}

export const NETWORK_MESSAGE = "Sunucuya ulaşılamıyor. Bağlantınızı kontrol edin.";

/** Turkish, user-visible text for any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code) return ERROR_MESSAGES[err.code];
    if (err.status === 0) return NETWORK_MESSAGE;
    return err.message;
  }
  return "Beklenmeyen bir hata oluştu.";
}
