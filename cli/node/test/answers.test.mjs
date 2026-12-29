// Signed answers: every shared example, then the client that asks, checks and gives back. Nothing reaches tickerz.com.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ANSWER_KEYS_URL, AnswerCheckError, Tickerz, checkAnswer } from "../dist/index.js";

const file = JSON.parse(readFileSync(new URL("../../fixtures/signed-answers.json", import.meta.url), "utf8"));
let passed = 0;

for (const c of file.cases) {
  const r = await checkAnswer(c.saved, [file.key]);
  assert.equal(r.ok ? undefined : r.reason, c.reason, c.name);
  assert.equal(r.ok, c.ok === true, c.name);
  if (r.ok) assert.equal(r.signedAt, file.signedAt);
  passed++;
}

const good = file.cases[0].saved;
function client(answer, keySets, opts = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const a = url === ANSWER_KEYS_URL ? { body: JSON.stringify({ keys: keySets.length > 1 ? keySets.shift() : keySets[0] }), headers: {} } : answer;
    return new Response(a.body, { status: a.status ?? 200, headers: a.headers });
  };
  return { tz: new Tickerz({ fetch, maxRetries: 0, ...opts }), calls };
}
const query = { q: "initial jobless claims", period: "2026-12" };
const json = { body: good.body, headers: { ...good.headers, "content-type": "application/json" } };

{
  const { tz, calls } = client(json, [[file.key]], { apiKey: "k", headers: { "PAYMENT-SIGNATURE": "p" } });
  const a = await tz.requestSigned("getNumber", { query });
  assert.deepEqual(a.data, JSON.parse(good.body));
  assert.equal(a.address, file.address);
  assert.equal(a.signedAt, file.signedAt);
  // The copy survives a trip through a file, and checks with the key kept apart from it.
  assert.equal((await checkAnswer(JSON.parse(JSON.stringify(a.saved)), [a.key])).ok, true);
  await tz.requestSigned("getNumber", { query });
  const keyCalls = calls.filter((c) => c.url === ANSWER_KEYS_URL);
  assert.equal(keyCalls.length, 1, "the key is read once");
  assert.deepEqual(Object.keys(keyCalls[0].init.headers), ["User-Agent"], "no key and no payment go with it");
  passed++;
}
{
  // The key changed after this client read it: read again, once.
  const old = { kid: "old", x: file.key.x };
  const { tz, calls } = client(json, [[old], [file.key]]);
  await tz.answerKeys();
  assert.equal((await tz.requestSigned("getNumber", { query })).address, file.address);
  assert.equal(calls.filter((c) => c.url === ANSWER_KEYS_URL).length, 2);
  passed++;
}
for (const [answer, args, reason] of [
  [{ body: good.body, headers: { "content-type": "application/json" } }, { query }, "unsigned"],
  [{ ...json, body: good.body.replace(":1}", ":2}") }, { query }, "altered"],
  [json, { query: { ...query, period: "2026-11" } }, "other_address"],
]) {
  await assert.rejects(client(answer, [[file.key]]).tz.requestSigned("getNumber", args), (e) => e instanceof AnswerCheckError && e.reason === reason);
  passed++;
}
await assert.rejects(client(json, [[]]).tz.requestSigned("getNumber", { query }), (e) => e.reason === "unknown_key");
await assert.rejects(client(json, [[file.key]]).tz.requestSigned("checkDraft", {}), TypeError);
passed += 2;

{
  // A browser's fetch throws "Illegal invocation" when it runs as another object's method.
  const strict = async function () { if (this !== undefined) throw new TypeError("Illegal invocation"); return new Response("{}"); };
  assert.deepEqual(await new Tickerz({ fetch: strict, maxRetries: 0 }).getStatus(), {});
  passed++;
}

console.log(`${passed} passed`);
