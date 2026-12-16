import { z } from "zod";
import { EpochMsSchema, IdSchema, TimeZoneSchema } from "./common.js";

export const MIN_PASSWORD_LENGTH = 12;
export const ACCESS_TOKEN_TTL_SECONDS = 600;
/** Refresh cookie used when the page was loaded over https (Secure). */
export const REFRESH_COOKIE_NAME = "__Secure-nomi_rt";
/** Refresh cookie used over plain http, where browsers drop Secure cookies. Never read on https requests. */
export const REFRESH_COOKIE_NAME_HTTP = "nomi_rt";

export const UserSchema = z.object({
  id: IdSchema,
  username: z.string(),
  timezone: z.string(),
  currency: z.literal("TRY"),
  createdAt: EpochMsSchema,
});
export type User = z.infer<typeof UserSchema>;

/** POST /api/auth/login */
export const LoginRequestSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(1024),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

/** Response of login and refresh. The refresh token travels only in the Set-Cookie header. */
export const AuthTokenResponseSchema = z.object({
  accessToken: z.string(),
  /** Seconds until the access token expires. */
  expiresIn: z.number().int().positive(),
  user: UserSchema,
});
export type AuthTokenResponse = z.infer<typeof AuthTokenResponseSchema>;
export const LoginResponseSchema = AuthTokenResponseSchema;
export const RefreshResponseSchema = AuthTokenResponseSchema;

/** POST /api/auth/refresh: no body (cookie only). POST /api/auth/logout: no body, 204. */

/** POST /api/auth/password -> 204. Other sessions are revoked. */
export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(MIN_PASSWORD_LENGTH, "Parola en az 12 karakter olmalı.").max(1024),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const SessionInfoSchema = z.object({
  id: IdSchema,
  createdAt: EpochMsSchema,
  lastSeenAt: EpochMsSchema,
  expiresAt: EpochMsSchema,
  userAgent: z.string().nullable(),
  /** True for the session that made this request. */
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfoSchema>;

/** GET /api/auth/sessions (active, non-revoked sessions only). */
export const SessionListResponseSchema = z.object({ sessions: z.array(SessionInfoSchema) });
export type SessionListResponse = z.infer<typeof SessionListResponseSchema>;
/** DELETE /api/auth/sessions/:id -> 204 (404 if not the caller's). Params: IdParamsSchema. */

/** GET /api/me */
export const MeResponseSchema = z.object({ user: UserSchema });
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** PATCH /api/me -> MeResponse. Changing timezone does not rewrite stored local_date values. */
export const UpdateMeRequestSchema = z
  .object({ timezone: TimeZoneSchema })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "En az bir alan gerekli.");
export type UpdateMeRequest = z.infer<typeof UpdateMeRequestSchema>;
