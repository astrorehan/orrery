import { createServer, type IncomingMessage } from "node:http";
import { OwnerAccess } from "./auth.ts";
import { RequestError } from "./database.ts";

const MAX_BODY = 12 * 1024;
const bad = () => new RequestError(400, "Invalid agent request.");

async function read(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json" || req.headers["content-encoding"]) throw bad();
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const part of req) {
    length += part.length;
    if (length > MAX_BODY) throw new RequestError(413, "Request is too large.");
    chunks.push(part);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch { /* invalid JSON */ }
  throw bad();
}

class Budget {
  private readonly requests = new Map<string, { until: number; n: number }>();
  take(key: string, limit: number, now: number) {
    if (this.requests.size >= 2048) {
      for (const [name, item] of this.requests) if (item.until <= now) this.requests.delete(name);
      if (this.requests.size >= 2048 && !this.requests.has(key)) return false;
    }
    const item = this.requests.get(key);
    if (!item || item.until <= now) {
      this.requests.set(key, { until: now + 60_000, n: 1 });
      return true;
    }
    return ++item.n <= limit;
  }
}

export interface HttpOptions {
  origins: string[];
  proxy?: string;
  healthy: () => boolean;
}

export function agentServer(access: OwnerAccess, options: HttpOptions) {
  const budget = new Budget();
  let inflight = 0;
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000, maxHeaderSize: 8192 }, async (req, res) => {
    const url = req.url;
    const origin = req.headers.origin;
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Vary", "Origin");
    function send(status: number, value: unknown) {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(value));
    }
    if (origin && !options.origins.includes(origin)) return send(403, { error: "Origin refused." });
    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
      res.writeHead(204).end();
      return;
    }
    if (req.method === "GET" && url === "/v1/health") {
      const healthy = options.healthy();
      return send(healthy ? 200 : 503, { healthy, network: "testnet", model: access.model });
    }
    if (req.method !== "POST" || !url || !["/v1/challenge", "/v1/commit", "/v1/status"].includes(url)) {
      return send(404, { error: "Unknown endpoint." });
    }
    const peer = req.socket.remoteAddress ?? "unknown";
    const forwarded = req.headers["x-orrery-ip"];
    const ip = options.proxy && peer === options.proxy && typeof forwarded === "string" ? forwarded : peer;
    const now = Date.now();
    if (inflight >= 12 || !budget.take("all", 240, now) || !budget.take(ip + url, url === "/v1/status" ? 60 : 20, now)) {
      res.setHeader("Retry-After", "60");
      return send(429, { error: "Too many requests. Try again in a minute." });
    }
    inflight++;
    try {
      const body = await read(req);
      if (url === "/v1/challenge") return send(200, await access.challenge(body));
      if (url === "/v1/commit") return send(200, await access.commit(body));
      const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? "")?.[1];
      if (!token) throw new RequestError(401, "Verify ownership to view this agent.");
      send(200, await access.status(token));
    } catch (e) {
      if (!res.headersSent && !res.destroyed) {
        if (e instanceof RequestError) send(e.status, { error: e.message });
        else send(503, { error: "Could not verify the treasury on Stellar. Try again shortly." });
      }
    } finally {
      inflight--;
    }
  });
}
