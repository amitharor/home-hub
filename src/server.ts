import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Hub } from "./hub.js";

const digest = (text: string) => createHash("sha256").update(text).digest();

export function serve(hub: Hub, page: URL, host: string, password: string) {
  const local = host === "127.0.0.1" || host === "localhost";
  if (!local && password.length < 12) throw new Error("Set DASHBOARD_PASSWORD (12+ characters) before opening the dashboard to your network.");
  const failures = new Map<string, { count: number; until: number }>();
  return createServer(async (request, response) => {
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      response.end(body);
    };
    // On a local-only server, refuse other host names (blocks DNS rebinding).
    if (local && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host ?? "")) return send(403, "text/plain", "Forbidden");
    if (password) {
      // Behind the Cloudflare tunnel every visitor arrives from one address, so use Cloudflare's header.
      const who = String(request.headers["cf-connecting-ip"] ?? request.socket.remoteAddress);
      const record = failures.get(who);
      if (record && record.count >= 10 && record.until > Date.now()) return send(429, "text/plain", "Too many wrong passwords. Try again in 15 minutes.");
      const [, encoded = ""] = (request.headers.authorization ?? "").split(" ");
      const given = Buffer.from(encoded, "base64").toString().split(":").slice(1).join(":");
      if (!timingSafeEqual(digest(given), digest(password))) {
        if (request.headers.authorization) {
          if (failures.size > 10_000) failures.clear();
          const count = record && record.until > Date.now() ? record.count + 1 : 1;
          failures.set(who, { count, until: Date.now() + 15 * 60_000 });
        }
        response.writeHead(401, { "www-authenticate": 'Basic realm="Home hub"' });
        return response.end();
      }
    }
    failures.delete(String(request.headers["cf-connecting-ip"] ?? request.socket.remoteAddress));
    try {
      if (request.url === "/" && request.method === "GET") return send(200, "text/html; charset=utf-8", readFileSync(page, "utf8"));
      if (request.url === "/api/snapshot" && request.method === "GET") return send(200, "application/json", JSON.stringify(hub.snapshot()));
      if (request.url === "/api/refresh" && request.method === "POST") {
        await hub.poll();
        return send(200, "application/json", JSON.stringify(hub.snapshot()));
      }
      send(404, "text/plain", "Not found");
    } catch (error) {
      console.error(error);
      send(500, "text/plain", "Something went wrong. See the terminal.");
    }
  });
}
