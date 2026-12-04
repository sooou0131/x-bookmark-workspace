// Viewer site + encrypted sync storage. Payloads are ciphertext produced in
// the browser; this Worker cannot read them. Writing requires the token that
// first claimed the ID; only its SHA-256 is stored.
const MAX_BYTES = 20 * 1024 * 1024;
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, x-sync-token",
  "access-control-max-age": "86400",
};
const reply = (status, body, extra = {}) =>
  new Response(body ?? null, { status, headers: { ...cors, "cache-control": "no-store", ...extra } });
async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/sync\/([0-9a-f]{64})$/);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (request.method === "OPTIONS") return reply(204);
    if (!match) return reply(404, "not found");
    const id = match[1];
    const token = request.headers.get("x-sync-token") || "";
    if (!/^[0-9a-f]{64}$/.test(token)) return reply(401, "token required");
    const tokenHash = await sha256(token);
    const owner = await env.SYNC.get(`auth:${id}`);
    if (owner && owner !== tokenHash) return reply(403, "forbidden");

    if (request.method === "GET") {
      if (!owner) return reply(404, "no data");
      const value = await env.SYNC.get(`data:${id}`, { type: "stream" });
      return value ? reply(200, value, { "content-type": "application/json" }) : reply(404, "no data");
    }
    if (request.method === "PUT") {
      const length = Number(request.headers.get("content-length") || 0);
      if (length > MAX_BYTES) return reply(413, "too large");
      const body = await request.text();
      if (body.length > MAX_BYTES) return reply(413, "too large");
      let box;
      try { box = JSON.parse(body); } catch { return reply(400, "invalid"); }
      if (box?.v !== 1 || typeof box.iv !== "string" || typeof box.data !== "string") return reply(400, "invalid");
      // Everyone who uses the shared server shares the KV daily write limit;
      // when it is used up, put() throws until the limit resets.
      try {
        if (!owner) await env.SYNC.put(`auth:${id}`, tokenHash);
        await env.SYNC.put(`data:${id}`, body, { metadata: { at: Number(box.at) || Date.now() } });
      } catch (error) {
        console.error("sync put failed", error?.message);
        return reply(503, "storage unavailable", { "retry-after": "3600" });
      }
      return reply(204);
    }
    if (request.method === "DELETE") {
      if (owner) await Promise.all([env.SYNC.delete(`data:${id}`), env.SYNC.delete(`auth:${id}`)]);
      return reply(204);
    }
    return reply(405, "method not allowed");
  },
};
