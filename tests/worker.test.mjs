import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

const ORIGIN = "https://viewer.example";
const id = "a".repeat(64), token = "b".repeat(64);
function memoryEnv({ failPuts = false } = {}) {
  const kv = new Map();
  return {
    kv,
    SYNC: {
      async get(key) { return kv.get(key)?.value ?? null; },
      async put(key, value, opts) {
        if (failPuts) throw new Error("KV put() limit exceeded for the day.");
        kv.set(key, { value, metadata: opts?.metadata });
      },
      async delete(key) { kv.delete(key); },
    },
    ASSETS: { fetch: () => new Response("asset") },
  };
}
const call = (env, method, body, headers = { "x-sync-token": token }) =>
  worker.fetch(new Request(`${ORIGIN}/api/sync/${id}`, { method, headers, body }), env);
const box = JSON.stringify({ v: 1, gz: false, iv: "aXY=", data: "ZGF0YQ==", at: 1 });

test("sync API stores ciphertext and protects it with the first token", async () => {
  const env = memoryEnv();
  assert.equal((await call(env, "GET")).status, 404);
  assert.equal((await call(env, "PUT", box)).status, 204);
  assert.equal(await (await call(env, "GET")).text(), box);
  assert.equal((await call(env, "GET", undefined, {})).status, 401);
  assert.equal((await call(env, "PUT", box, { "x-sync-token": "c".repeat(64) })).status, 403);
  assert.equal((await call(env, "PUT", "{}")).status, 400);
  assert.equal((await call(env, "DELETE")).status, 204);
  assert.equal(env.kv.size, 0);
});

test("a used-up daily write limit is reported as 503, not a crash", async () => {
  const env = memoryEnv({ failPuts: true });
  const res = await call(env, "PUT", box);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
});
