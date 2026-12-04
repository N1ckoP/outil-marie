import test from "node:test";
import assert from "node:assert/strict";
import { encodeKeySegment, decodeKeySegment, CLOUD_FILES_ENABLED } from "../src/state/cloud-files.ts";

// Mirrors Supabase Storage's object-key whitelist.
const SUPABASE_KEY_CHARS = /^(\w|\/|!|-|\.|\*|'|\(|\)| |&|\$|@|=|;|:|\+|,|\?)*$/;

test("storage key segments are Supabase-safe and round-trip French file names", () => {
  for (const name of ["Contrat signé — été 2026.pdf", "100% ~final!.xlsx", "plain.txt", "Facture n°12 (copie).docx"]) {
    const encoded = encodeKeySegment(name);
    assert.match(encoded, SUPABASE_KEY_CHARS, encoded);
    assert.equal(decodeKeySegment(encoded), name);
  }
});

test("cloud storage stays off without Firebase/Supabase config (local mode)", () => {
  assert.equal(CLOUD_FILES_ENABLED, false);
});
