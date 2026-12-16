import path from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { AppConfig } from "./config.js";

/**
 * Content-Security-Policy for the PWA: everything from the same origin, no inline or remote scripts, no framing.
 * `style-src-attr 'unsafe-inline'` only permits style="" attributes (chart and layout libraries set them); style
 * elements and stylesheets still have to be same-origin files.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const HSTS = "max-age=15552000";

const IMMUTABLE = "public, max-age=31536000, immutable";
/** index.html, the service worker, the manifest and every other unhashed file: always revalidate. */
const REVALIDATE = "no-cache";

const isApiPath = (url: string) => url === "/api" || url.startsWith("/api/") || url.startsWith("/api?");

/** Security headers on every response, plus the web app (static files and SPA fallback) when `staticDir` is set. */
export async function registerWebApp(app: FastifyInstance, config: Pick<AppConfig, "env" | "staticDir">): Promise<void> {
  app.addHook("onSend", async (_request, reply) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    if (config.env === "production") reply.header("Strict-Transport-Security", HSTS);
  });

  const root = config.staticDir;
  if (!root) return;

  await app.register(fastifyStatic, {
    root,
    wildcard: false,
    index: false,
    dotfiles: "ignore",
    cacheControl: false,
    etag: true,
    lastModified: true,
    setHeaders(reply, filePath) {
      const rel = path.relative(root, filePath).split(path.sep);
      reply.header("Cache-Control", rel[0] === "assets" ? IMMUTABLE : REVALIDATE);
    },
  });

  // Single-page-app fallback. `/api/*` keeps the JSON 404; a missing file (anything with an extension) is a real 404
  // so a stale hashed asset never turns into index.html.
  const fallback = async (request: { url: string }, reply: FastifyReply) => {
    const pathname = request.url.split("?")[0] ?? "/";
    if (isApiPath(request.url) || path.posix.extname(pathname) !== "") return reply.callNotFound();
    reply.header("Cache-Control", REVALIDATE);
    return reply.type("text/html; charset=utf-8").sendFile("index.html");
  };
  app.get("/", fallback);
  app.get("/*", fallback);
}
