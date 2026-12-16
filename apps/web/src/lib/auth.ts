import {
  AuthTokenResponseSchema,
  ErrorResponseSchema,
  ERROR_MESSAGES,
  ERROR_HTTP_STATUS,
  type ErrorCode,
  type User,
} from "@nomi/shared";
import type { z } from "zod";
import { ApiError, WrongUserError } from "./errors";
import { withLock, type LockManagerLike } from "./locks";

/** ok = new access token; unauthenticated = definitive 401; unavailable = network, 5xx or anything else. */
export type RefreshOutcome = "ok" | "unauthenticated" | "unavailable";

export interface AuthState {
  /** loading: cold start without a known user, refresh pending. */
  status: "loading" | "authed" | "anon";
  user: User | null;
  hasToken: boolean;
  /** Refresh answered 403 FORBIDDEN: the server's Origin check rejects this site (misconfiguration, not a logout). */
  refreshForbidden: boolean;
}

export interface RequestOptions<S extends z.ZodType | undefined = undefined> {
  body?: unknown;
  schema?: S;
  signal?: AbortSignal;
  /** Do not attach the bearer token or react to 401 (login, refresh, logout). */
  anonymous?: boolean;
  /**
   * Bind the request to this user. The bearer token is only attached while it belongs to that user,
   * checked synchronously right before every send (including the retry after a refresh); otherwise
   * nothing is sent and `WrongUserError` is thrown.
   */
  expectUserId?: string;
}

export interface AuthClientDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
  /** undefined: use navigator.locks when present. null: force the in-tab fallback. */
  locks?: LockManagerLike | null;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

const LAST_USER_KEY = "nomi.lastUser";
const EXPIRY_SKEW_MS = 15_000;
export const REFRESH_LOCK = "nomi-refresh";

function readLastUser(storage: AuthClientDeps["storage"]): User | null {
  try {
    const raw = storage?.getItem(LAST_USER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<User>;
    if (typeof v.id === "string" && typeof v.username === "string") {
      return { id: v.id, username: v.username, timezone: v.timezone ?? "Europe/Istanbul", currency: "TRY", createdAt: v.createdAt ?? 0 };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export type AuthClient = ReturnType<typeof createAuthClient>;

/**
 * Auth + API client. The access token lives only in this closure (JS memory).
 * The refresh token is an HttpOnly cookie that JS never sees. Only the non-secret
 * last-user profile (id, username, timezone) is persisted, so the app can render offline.
 */
export function createAuthClient(deps: AuthClientDeps = {}) {
  const fetchFn: typeof fetch = deps.fetchFn ?? ((...a) => fetch(...a));
  const now = deps.now ?? Date.now;
  const storage = deps.storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : deps.storage;

  let token: string | null = null;
  /** Owner of `token`; always set together with it. */
  let tokenUserId: string | null = null;
  let expiresAt = 0;
  let state: AuthState = { status: "loading", user: null, hasToken: false, refreshForbidden: false };
  let refreshInflight: Promise<RefreshOutcome> | null = null;
  /** True after a definitive 401 or an explicit logout: no silent retries until the next login. */
  let signedOut = false;
  const listeners = new Set<() => void>();

  function setState(next: Partial<AuthState>) {
    state = { ...state, ...next, hasToken: token !== null };
    for (const l of [...listeners]) l();
  }

  function saveUser(user: User) {
    try {
      storage?.setItem(LAST_USER_KEY, JSON.stringify(user));
    } catch {
      /* ignore */
    }
  }

  function clearSession(definitive: boolean) {
    token = null;
    tokenUserId = null;
    expiresAt = 0;
    signedOut = definitive;
    if (definitive) {
      try {
        storage?.removeItem(LAST_USER_KEY);
      } catch {
        /* ignore */
      }
    }
    setState({ status: "anon", user: null });
  }

  function accept(res: z.infer<typeof AuthTokenResponseSchema>) {
    token = res.accessToken;
    tokenUserId = res.user.id;
    expiresAt = now() + res.expiresIn * 1000;
    saveUser(res.user);
    signedOut = false;
    setState({ status: "authed", user: res.user, refreshForbidden: false });
  }

  function tokenFresh(): boolean {
    return token !== null && now() < expiresAt - EXPIRY_SKEW_MS;
  }

  async function parseError(res: Response): Promise<ApiError> {
    let code: ErrorCode | null = null;
    let message = `HTTP ${res.status}`;
    try {
      const parsed = ErrorResponseSchema.safeParse(await res.json());
      if (parsed.success) {
        code = parsed.data.error.code;
        message = parsed.data.error.message || ERROR_MESSAGES[code];
      }
    } catch {
      /* non-JSON body */
    }
    if (!code) {
      const found = (Object.entries(ERROR_HTTP_STATUS) as [ErrorCode, number][]).find(([, s]) => s === res.status);
      if (found && res.status !== 400) code = found[0];
    }
    const ra = Number(res.headers.get("Retry-After"));
    return new ApiError(res.status, code, message, Number.isFinite(ra) && ra > 0 ? ra : null);
  }

  /** True for a 401 whose code is UNAUTHENTICATED (or unparseable); false for INVALID_CREDENTIALS etc. */
  async function isUnauthenticated(res: Response): Promise<boolean> {
    try {
      const parsed = ErrorResponseSchema.safeParse(await res.clone().json());
      return !parsed.success || parsed.data.error.code === "UNAUTHENTICATED";
    } catch {
      return true;
    }
  }

  async function doRefresh(): Promise<RefreshOutcome> {
    let res: Response;
    try {
      res = await fetchFn("/api/auth/refresh", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
    } catch {
      return "unavailable";
    }
    if (res.status === 401) {
      clearSession(true);
      return "unauthenticated";
    }
    if (res.status === 403) {
      setState({ refreshForbidden: true });
      return "unavailable";
    }
    if (!res.ok) return "unavailable";
    try {
      const parsed = AuthTokenResponseSchema.safeParse(await res.json());
      if (!parsed.success) return "unavailable";
      accept(parsed.data);
      return "ok";
    } catch {
      return "unavailable";
    }
  }

  /** One refresh at a time per tab (shared promise) and per browser (navigator.locks). */
  function refresh(): Promise<RefreshOutcome> {
    if (!refreshInflight) {
      refreshInflight = withLock(REFRESH_LOCK, doRefresh, deps.locks).finally(() => {
        refreshInflight = null;
      });
    }
    return refreshInflight;
  }

  async function send(method: string, path: string, opts: RequestOptions<z.ZodType | undefined>, bearer: string | null) {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    try {
      return await fetchFn(path, { method, headers, body, credentials: "same-origin", signal: opts.signal });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      throw new ApiError(0, null, "Sunucuya ulaşılamıyor.");
    }
  }

  /** Synchronous: the current token, but only if it belongs to `expect` (when given). */
  function bearerFor(expect: string | undefined): string {
    if (token === null) throw new ApiError(0, null, "Sunucuya ulaşılamıyor.");
    if (expect !== undefined && tokenUserId !== expect) throw new WrongUserError();
    return token;
  }

  async function ensureToken(expect: string | undefined): Promise<void> {
    if (tokenFresh()) {
      bearerFor(expect);
      return;
    }
    const outcome = await refresh();
    if (outcome === "ok" && token) return;
    if (outcome === "unauthenticated") throw new ApiError(401, "UNAUTHENTICATED", ERROR_MESSAGES.UNAUTHENTICATED);
    throw new ApiError(0, null, "Sunucuya ulaşılamıyor.");
  }

  async function request<S extends z.ZodType | undefined = undefined>(
    method: string,
    path: string,
    opts: RequestOptions<S> = {},
  ): Promise<S extends z.ZodType ? z.infer<S> : unknown> {
    type Out = S extends z.ZodType ? z.infer<S> : unknown;
    let res: Response;
    if (opts.anonymous) {
      res = await send(method, path, opts, null);
    } else {
      await ensureToken(opts.expectUserId);
      // No await between this check and the fetch call inside send(): the token cannot change in between.
      const used = bearerFor(opts.expectUserId);
      res = await send(method, path, opts, used);
      // Only an expired/invalid access token (UNAUTHENTICATED) is worth a refresh. A 401 with any other
      // code (INVALID_CREDENTIALS on password change) is a normal error: no refresh, no retry, no logout.
      if (res.status === 401 && (await isUnauthenticated(res))) {
        // Someone else may have refreshed already; only refresh when the token is still the one that failed.
        if (token === used) {
          const outcome = await refresh();
          if (outcome === "unauthenticated") throw new ApiError(401, "UNAUTHENTICATED", ERROR_MESSAGES.UNAUTHENTICATED);
          if (outcome === "unavailable") throw new ApiError(0, null, "Sunucuya ulaşılamıyor.");
        }
        res = await send(method, path, opts, bearerFor(opts.expectUserId));
      }
    }
    if (!res.ok) throw await parseError(res);
    if (res.status === 204) return undefined as Out;
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return undefined as Out;
    }
    if (opts.schema) {
      const parsed = opts.schema.safeParse(json);
      if (!parsed.success) throw new ApiError(res.status, null, "Sunucudan beklenmeyen bir yanıt geldi.");
      return parsed.data as Out;
    }
    return json as Out;
  }

  return {
    getState: (): AuthState => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    getToken: () => token,

    /** Replace the signed-in profile after the user edited it (e.g. timezone). */
    setUser(user: User) {
      if (state.user?.id !== user.id) return;
      saveUser(user);
      setState({ user });
    },
    isTokenFresh: tokenFresh,
    refresh,

    /** Cold start: show the app from the last known user at once, confirm in the background. */
    async bootstrap(): Promise<void> {
      const last = readLastUser(storage);
      if (last) setState({ status: "authed", user: last });
      const outcome = await refresh();
      if (outcome === "unavailable" && !last) setState({ status: "anon", user: null });
    },

    /** Resume or reconnect: refresh only if we have no usable token. */
    async resume(): Promise<void> {
      if (signedOut) return;
      if (!tokenFresh()) await refresh();
    },

    async login(username: string, password: string): Promise<User> {
      const res = await request("POST", "/api/auth/login", {
        body: { username, password },
        anonymous: true,
        schema: AuthTokenResponseSchema,
      });
      accept(res);
      return res.user;
    },

    async logout(): Promise<void> {
      try {
        await request("POST", "/api/auth/logout", { anonymous: true });
      } catch {
        /* the cookie may survive an offline logout; the local session is gone regardless */
      }
      clearSession(true);
    },

    request,
    get: <S extends z.ZodType | undefined = undefined>(path: string, opts?: RequestOptions<S>) => request("GET", path, opts),
    post: <S extends z.ZodType | undefined = undefined>(path: string, body?: unknown, opts?: RequestOptions<S>) =>
      request("POST", path, { ...opts, body }),
    put: <S extends z.ZodType | undefined = undefined>(path: string, body?: unknown, opts?: RequestOptions<S>) =>
      request("PUT", path, { ...opts, body }),
    patch: <S extends z.ZodType | undefined = undefined>(path: string, body?: unknown, opts?: RequestOptions<S>) =>
      request("PATCH", path, { ...opts, body }),
    delete: <S extends z.ZodType | undefined = undefined>(path: string, opts?: RequestOptions<S>) =>
      request("DELETE", path, opts),
  };
}

/** App-wide singleton. Next packages import `api` from "./lib/api". */
export const auth = createAuthClient();
