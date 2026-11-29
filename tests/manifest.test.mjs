import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { LifecycleError, loadManifest, parseStrictJson, validateManifest } from "../install/manifest.mjs";
import { baseManifest, labKeys, signText } from "./lab-fixtures.mjs";

const rejects = (code, run) => assert.throws(run, (error) => error instanceof LifecycleError && error.code === code, code);

test("el parser estricto rechaza claves duplicadas, BOM, fracciones y texto sobrante", () => {
  assert.deepEqual({ ...parseStrictJson('{"a":[1,"x",true,null]}') }, { a: [1, "x", true, null] });
  for (const text of ['{"a":1,"a":2}', '\ufeff{"a":1}', '{"a":1.5}', '{"a":01}', '{"a":1} x', "{'a':1}", '{"a":1,}', '', '{"a":"\u0001"}']) {
    rejects("ERR_MANIFEST_SYNTAX", () => parseStrictJson(text));
  }
  assert.equal(Object.keys(parseStrictJson('{"__proto__":1}')).join(), "__proto__");
});

test("el esquema exige campos exactos y rechaza perfiles Android antes de la evidencia", () => {
  assert.doesNotThrow(() => validateManifest(parseStrictJson(JSON.stringify(baseManifest()))));
  const bad = [
    { extra: 1 }, { channel: "stable" }, { profiles: ["android-34-arm64"] }, { sequence: 0 }, { pageSizes: [16384] },
    { upstream: { repository: "a/b", tag: "v2.4.2" } },
    { guest: { arch: "x86_64", libc: "glibc" } },
    { artifact: { ...baseManifest().artifact, url: "http://example.invalid/g.tar" } },
    { artifact: { ...baseManifest().artifact, url: "https://u:p@example.invalid/g.tar" } },
    { artifact: { ...baseManifest().artifact, url: "https://example.invalid/g.tar?x=1" } },
    { artifact: { ...baseManifest().artifact, bytes: 513 * 1024 * 1024 } },
    { artifact: { ...baseManifest().artifact, sha256: "ABC" } },
    { artifact: { ...baseManifest().artifact, name: "../x" } },
    { dependencies: [] },
  ];
  for (const override of bad) {
    assert.throws(() => validateManifest(parseStrictJson(JSON.stringify(baseManifest(override)))), LifecycleError, JSON.stringify(override));
  }
  const withoutField = baseManifest();
  delete withoutField.license;
  assert.throws(() => validateManifest(parseStrictJson(JSON.stringify(withoutField))), LifecycleError);
});

test("la firma se comprueba sobre los bytes exactos con claves fijadas", () => {
  const lab = labKeys();
  const other = labKeys();
  const bytes = Buffer.from(JSON.stringify(baseManifest()));
  const signature = signText(bytes, lab.privateKey);
  const trust = { keys: [lab.publicKey], revoked: [] };
  const loaded = loadManifest(bytes, signature, trust);
  assert.equal(loaded.sha256, createHash("sha256").update(bytes).digest("hex"));

  rejects("ERR_SIGNATURE", () => loadManifest(bytes, signature, { keys: [other.publicKey], revoked: [] }));
  rejects("ERR_SIGNATURE", () => loadManifest(bytes, signature, { keys: [lab.privateKey], revoked: [] }));
  rejects("ERR_SIGNATURE", () => loadManifest(Buffer.from(`${bytes} `), signature, trust));
  rejects("ERR_SIGNATURE", () => loadManifest(bytes, "AAAA\n", trust));
  rejects("ERR_SIGNATURE", () => loadManifest(bytes, signature, { keys: [], revoked: [] }));
  rejects("ERR_SIGNATURE", () => loadManifest(bytes, signature, null));
  rejects("ERR_REVOKED", () => loadManifest(bytes, signature, { keys: [lab.publicKey], revoked: [loaded.sha256] }));
  // Rotation: any pinned key may verify.
  assert.ok(loadManifest(bytes, signature, { keys: [other.publicKey, lab.publicKey], revoked: [] }));
  // Signed but invalid content is still rejected after the signature passes.
  const unknownField = Buffer.from(JSON.stringify(baseManifest({ extra: true })));
  rejects("ERR_MANIFEST_SCHEMA", () => loadManifest(unknownField, signText(unknownField, lab.privateKey), trust));
  const duplicate = Buffer.from(JSON.stringify(baseManifest()).replace('"channel":"lab"', '"channel":"lab","channel":"lab"'));
  rejects("ERR_MANIFEST_SYNTAX", () => loadManifest(duplicate, signText(duplicate, lab.privateKey), trust));
  rejects("ERR_MANIFEST_SYNTAX", () => loadManifest(Buffer.alloc(65537, 0x20), signature, trust));
});
