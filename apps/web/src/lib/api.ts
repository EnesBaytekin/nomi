/**
 * API client for feature code. Handles the bearer token, one refresh + retry on 401,
 * and throws `ApiError` (status 0 = offline/unreachable). Pass a shared zod schema to validate:
 *
 *   const { types } = await api.get("/api/types", { schema: TypeListResponseSchema });
 *   await api.post("/api/expenses", body);          // unvalidated
 */
import { auth } from "./auth";

export const api = {
  get: auth.get,
  post: auth.post,
  put: auth.put,
  patch: auth.patch,
  delete: auth.delete,
};
export { ApiError, errorMessage } from "./errors";
