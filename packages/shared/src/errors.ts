import { z } from "zod";

/** Stable machine-readable error codes. Never rename; add new ones only. */
export const ERROR_CODES = [
  "VALIDATION_ERROR", // 400 malformed body/query/params; `details` lists the fields
  "UNAUTHENTICATED", // 401 missing/invalid/expired access token, or refresh failed definitively
  "INVALID_CREDENTIALS", // 401 wrong username or password (login, password change)
  "USER_DISABLED", // 403 account disabled
  "FORBIDDEN", // 403 e.g. Origin check failed on /api/auth/*
  "NOT_FOUND", // 404 unknown route, or resource of another user
  "CONFLICT", // 409 generic uniqueness clash (e.g. duplicate name)
  "IDEMPOTENCY_CONFLICT", // 409 expense id exists with a different payload
  "CATEGORY_NOT_EMPTY", // 409 category still has types
  "TYPE_ARCHIVED", // 409 write references an archived type
  "WEAK_PASSWORD", // 422 password shorter than 12 characters
  "RATE_LIMITED", // 429 `Retry-After` header set
  "INTERNAL_ERROR", // 500
  "SERVICE_UNAVAILABLE", // 503
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  USER_DISABLED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  CATEGORY_NOT_EMPTY: 409,
  TYPE_ARCHIVED: 409,
  WEAK_PASSWORD: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};

/** Default Turkish, user-visible message for every code. */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: "Gönderilen bilgiler geçersiz.",
  UNAUTHENTICATED: "Oturum açmanız gerekiyor.",
  INVALID_CREDENTIALS: "Kullanıcı adı veya parola hatalı.",
  USER_DISABLED: "Bu hesap devre dışı bırakılmış.",
  FORBIDDEN:
    "Bu adres reddedildi. Bir vekil sunucu Host başlığını değiştiriyor olabilir; sunucuda PUBLIC_ORIGIN ayarlanabilir.",
  NOT_FOUND: "Kayıt bulunamadı.",
  CONFLICT: "Bu işlem mevcut bir kayıtla çakışıyor.",
  IDEMPOTENCY_CONFLICT: "Bu kimlikle farklı içerikte bir kayıt zaten var.",
  CATEGORY_NOT_EMPTY: "Kategori boş olmadığı için silinemez.",
  TYPE_ARCHIVED: "Arşivlenmiş bir tür kullanılamaz.",
  WEAK_PASSWORD: "Parola en az 12 karakter olmalı.",
  RATE_LIMITED: "Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin.",
  INTERNAL_ERROR: "Beklenmeyen bir hata oluştu.",
  SERVICE_UNAVAILABLE: "Servis şu anda kullanılamıyor.",
};

export const ErrorDetailSchema = z.object({
  /** Dotted path of the offending field, e.g. "amountMinor" or "ids.2"; "" for the whole body. */
  path: z.string(),
  message: z.string(),
});
export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

/** Every non-2xx response from `/api/*` has exactly this shape. */
export const ErrorResponseSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.array(ErrorDetailSchema).optional(),
    requestId: z.string().optional(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
