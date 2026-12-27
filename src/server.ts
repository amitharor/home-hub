import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import { Auth, AuthError, same, SESSION_DAYS } from "./auth.js";
import type { Hub } from "./hub.js";

const library = fileURLToPath(new URL("index.umd.min.js", import.meta.resolve("@simplewebauthn/browser").replace(/esm\/index\.js$/, "dist/bundle/")));

async function read(request: IncomingMessage) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 64_000) throw new AuthError("Too large", 413);
  }
  return text;
}

async function body(request: IncomingMessage): Promise<any> {
  const text = await read(request);
  try { return text ? JSON.parse(text) : {}; } catch { throw new AuthError("Bad request"); }
}

const cookie = (request: IncomingMessage, name: string) =>
  (request.headers.cookie ?? "").split(";").map(c => c.trim().split("=")).find(([key]) => key === name)?.[1] ?? "";

export function serve(hub: Hub, auth: Auth, publicDir: URL, apiKey: string) {
  const secure = auth.origin.startsWith("https:") ? "; Secure" : "";
  const setCookie = (name: string, value: string, seconds: number) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure}`;
  const page = (name: string) => readFileSync(new URL(name, publicDir), "utf8");

  const server = createServer(async (request, response) => {
    const send = (status: number, type: string, content: string, cookies: string[] = []) => {
      response.writeHead(status, {
        "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff",
        "x-frame-options": "DENY", "referrer-policy": "no-referrer",
        ...(cookies.length ? { "set-cookie": cookies } : {}),
      });
      response.end(content);
    };
    const json = (value: unknown, cookies?: string[]) => send(200, "application/json", JSON.stringify(value), cookies);
    try {
      // Only answer to our own host name (blocks DNS rebinding).
      if (request.headers.host !== new URL(auth.origin).host) return send(403, "text/plain", "Forbidden");
      const session = cookie(request, "session");
      const signedIn = auth.signedIn(session);
      const { method, url } = request;

      if (method === "GET" && url === "/") return send(200, "text/html; charset=utf-8", page(signedIn ? "index.html" : "login.html"));
      if (method === "GET" && url === "/webauthn.js") return send(200, "text/javascript", readFileSync(library, "utf8"));
      if (method === "GET" && url === "/api/snapshot") {
        const [scheme, key = ""] = (request.headers.authorization ?? "").split(" ");
        const byKey = apiKey.length >= 32 && scheme === "Bearer" && same(key, apiKey);
        return signedIn || byKey ? json(hub.snapshot()) : send(401, "text/plain", "Sign in first");
      }
      if (method !== "POST") return send(404, "text/plain", "Not found");
      // Called by a shortcut, which sends no Origin. Its key can only add battery readings.
      if (url === "/api/batteries") {
        const [scheme, key = ""] = (request.headers.authorization ?? "").split(" ");
        if (scheme !== "Bearer" || !hub.hasPhoneKey(expected => same(key, expected))) return send(401, "text/plain", "Wrong phone key.");
        return send(200, "text/plain; charset=utf-8", await hub.receive(await read(request)));
      }
      if (request.headers.origin !== auth.origin) return send(403, "text/plain", "Forbidden");

      const input = await body(request);
      const flow = cookie(request, "flow");
      const startFlow = (result: { options: unknown; flow: string }) => json(result.options, [setCookie("flow", result.flow, 300)]);
      const startSession = (token: string) => json({ ok: true }, [setCookie("session", token, SESSION_DAYS * 86_400), setCookie("flow", "", 0)]);

      if (url === "/auth/register/options") return startFlow(await auth.registerOptions(signedIn, String(input.code ?? "")));
      if (url === "/auth/register/verify") return startSession(await auth.register(signedIn, String(input.code ?? ""), flow, input.response));
      if (url === "/auth/login/options") return startFlow(await auth.loginOptions());
      if (url === "/auth/login/verify") return startSession(await auth.login(flow, input.response));
      if (url === "/auth/logout") { auth.signOut(session); return json({ ok: true }, [setCookie("session", "", 0)]); }
      if (url === "/api/phone-key") {
        if (!signedIn) return send(401, "text/plain", "Sign in first");
        return json({ key: hub.phoneKey(() => randomBytes(32).toString("base64url")) });
      }
      if (url === "/api/refresh") {
        if (!signedIn) return send(401, "text/plain", "Sign in first");
        await hub.poll();
        return json(hub.snapshot());
      }
      send(404, "text/plain", "Not found");
    } catch (error) {
      if (error instanceof AuthError) return send(error.status, "text/plain", error.message);
      console.error(error);
      send(url(request).startsWith("/auth/") ? 400 : 500, "text/plain", "That didn't work. Try again.");
    }
  });
  // The tunnel keeps idle connections for 90 seconds. Node's default of 5 closes them first, which shows as a 502.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  return server;
}

const url = (request: IncomingMessage) => request.url ?? "";
