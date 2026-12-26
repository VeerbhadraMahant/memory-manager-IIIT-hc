import assert from "node:assert/strict";
import { test } from "node:test";

// @ts-expect-error node's strip-types needs the explicit .ts extension; tsc does not allow it here
import { redact, scanForTurn } from "../lib/pii.ts";

const CARD = "4111 1111 1111 1111";
const none = new Set<never>();

test("redacting the scanned text removes the whole card number, whatever preceded it", () => {
  for (const lead of ["", "   ", "\n".repeat(20)]) {
    const text = `${lead}my card is ${CARD}`.trim();
    const out = redact(text, scanForTurn(text, false, none));
    assert.doesNotMatch(out, /\d/);
    assert.match(out, /^my card is \[/);
  }
});

test("off the record keeps the irreversible tier and stands the sensitive one down", () => {
  const text = `${CARD} and zorvanex@example.com`;
  const tiers = (ephemeral: boolean) =>
    scanForTurn(text, ephemeral, none).map((f) => f.tier).sort();
  assert.deepEqual(tiers(false), ["irreversible", "sensitive"]);
  assert.deepEqual(tiers(true), ["irreversible"]);
});
