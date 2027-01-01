import assert from "node:assert/strict";
import test from "node:test";
import { BacletClient } from "../dist/index.js";
import { getDatabase, increment, ref, set, update, writeBatch } from "../dist/database/index.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function bank(answer) {
  const sent = [];
  const client = new BacletClient({
    apiUrl: "api.baclet.app", publishableKey: "pb_11111111-1111-1111-1111-111111111111_abcdef1234567890",
    fetch: async (url, init) => {
      sent.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
      return answer(sent.length, sent.at(-1).body);
    },
  });
  return { db: getDatabase(client), sent };
}

test("a batch sends every change in one request, and its rows can point at each other", async () => {
  const { db, sent } = bank((_, body) => json({ keys: body.writes.map((w) => w.key), repeated: false }));
  const batch = writeBatch(db, { requestId: "send-1" });
  const transfer = batch.push(ref(db, "transfers"), { amount: 500 });
  batch.update(ref(db, "accounts/ada"), { balance: increment(-500, { min: 0 }) }, { ifVersion: "7" }).remove(ref(db, "drafts/1"));
  batch.push(ref(db, "entries"), { transfer });
  const done = await batch.commit();
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/database\/batch$/);
  assert.equal(sent[0].body.requestId, "send-1");
  assert.deepEqual(sent[0].body.writes.map((w) => [w.op, w.path]), [["add", "transfers"], ["update", "accounts"], ["remove", "drafts"], ["add", "entries"]]);
  assert.deepEqual(sent[0].body.writes[1], { op: "update", path: "accounts", key: "ada", value: { balance: { ".sv": { increment: -500, min: 0 } } }, ifVersion: "7" });
  assert.equal(sent[0].body.writes[3].value.transfer, transfer);
  assert.equal(done.keys[0], transfer);
});

test("a batch without an answer is asked again under the same request ID, and a refusal is not", async () => {
  const lost = bank((n) => { if (n === 1) throw new TypeError("network"); return n === 2 ? json({ detail: "waking" }, 503) : json({ keys: ["a"], repeated: true }); });
  const done = await writeBatch(lost.db).update(ref(lost.db, "a/a"), { n: 1 }).commit();
  assert.equal(done.repeated, true);
  assert.equal(lost.sent.length, 3);
  assert.equal(new Set(lost.sent.map((s) => JSON.stringify(s.body))).size, 1);

  const poor = bank(() => json({ detail: "not enough" }, 412));
  await assert.rejects(writeBatch(poor.db).update(ref(poor.db, "a/a"), { n: increment(-1, { min: 0 }) }).commit(), (error) => error.status === 412);
  assert.equal(poor.sent.length, 1);
  assert.throws(() => writeBatch(poor.db).update(ref(poor.db, "a"), {}), /keyed/);
  assert.deepEqual(await writeBatch(poor.db).commit(), { keys: [], repeated: false });
});

test("update() with increment() cannot add twice, and set() refuses it", async () => {
  const { db, sent } = bank(() => json({ keys: ["p1"], repeated: false }));
  assert.deepEqual(await update(ref(db, "posts/p1"), { likes: increment(1) }), { key: "p1" });
  assert.match(sent[0].url, /\/batch$/);
  assert.ok(sent[0].body.requestId);
  await assert.rejects(set(ref(db, "posts/p1"), { likes: increment(1) }), /update/);
});
