export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

export const USER = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "ayse",
  timezone: "Europe/Istanbul",
  currency: "TRY" as const,
  createdAt: 1_700_000_000_000,
};

export function tokenResponse(n = 1, user = USER) {
  return { accessToken: `token-${n}`, expiresIn: 600, user };
}

export function apiError(code: string, status: number, headers: Record<string, string> = {}): Response {
  return json({ error: { code, message: code } }, status, headers);
}
