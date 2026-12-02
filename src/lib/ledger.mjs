// src/lib/ledger.mjs
// Append-only, hash-chained ledger.
//
// Each published record carries `prevFileSha256`, the hash of the record
// published before it. Because that field is part of the hashed payload, you
// cannot edit, insert, delete or reorder a record without breaking every record
// after it. Anyone who clones the repo can verify the whole history offline.
//
// Hashing rule (important, and stated in docs/METHOD.md):
//   digest = sha256( canonicalJson(payload) )
// where canonicalJson sorts object keys recursively and emits no whitespace.
// The file on disk is pretty-printed for human reading; the digest is taken
// over the canonical form, so reformatting is harmless but editing a value is not.

import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex, canonicalJson } from './util.mjs';

export const GENESIS = '0'.repeat(64);

export function paths(root) {
  return {
    indexFile: path.join(root, 'index', 'LEDGER.jsonl'),
    predictionsDir: path.join(root, 'predictions'),
    settlementsDir: path.join(root, 'settlements'),
  };
}

export function readIndex(root) {
  const { indexFile } = paths(root);
  if (!fs.existsSync(indexFile)) return [];
  const text = fs.readFileSync(indexFile, 'utf8').replace(/^\uFEFF/, '');
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
}

export function lastHash(root) {
  const idx = readIndex(root);
  return idx.length ? idx[idx.length - 1].sha256 : GENESIS;
}

export function digestOf(payload) {
  return sha256Hex(canonicalJson(payload));
}

/**
 * Write one record and append it to the index.
 * type: 'prediction' | 'settlement'
 */
export function publish(root, { type, id, payload }) {
  const p = paths(root);
  const dir = type === 'prediction' ? p.predictionsDir : p.settlementsDir;
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.dirname(p.indexFile), { recursive: true });

  const prevSha256 = lastHash(root);
  const body = { ...payload, prevFileSha256: prevSha256 };
  const digest = digestOf(body);

  const fileName = `${id}.json`;
  const filePath = path.join(dir, fileName);
  if (fs.existsSync(filePath)) {
    throw new Error(`refusing to overwrite existing record: ${filePath}`);
  }
  fs.writeFileSync(filePath, JSON.stringify(body, null, 2) + '\n', 'utf8');

  const entry = {
    seq: readIndex(root).length + 1,
    type,
    id,
    file: `${type === 'prediction' ? 'predictions' : 'settlements'}/${fileName}`,
    sha256: digest,
    prevSha256,
    recordedAtIso: new Date().toISOString(),
  };
  fs.appendFileSync(p.indexFile, JSON.stringify(entry) + '\n', 'utf8');
  return { entry, body, filePath };
}

/**
 * Recompute the entire chain from disk. Returns a report; `ok === false` means
 * the repository has been tampered with.
 */
export function verifyChain(root) {
  const idx = readIndex(root);
  const problems = [];
  let expectedPrev = GENESIS;

  if (!idx.length) {
    return { ok: false, problems: ['empty ledger'], entries: 0 };
  }

  for (let k = 0; k < idx.length; k++) {
    const e = idx[k];
    if (e.seq !== k + 1) problems.push(`seq mismatch at line ${k + 1}: ${e.seq}`);
    if (e.prevSha256 !== expectedPrev) {
      problems.push(`prev link broken at seq ${e.seq}: expected ${expectedPrev.slice(0, 12)}… got ${e.prevSha256.slice(0, 12)}…`);
    }
    const fp = path.join(root, e.file);
    if (!fs.existsSync(fp)) {
      problems.push(`missing file at seq ${e.seq}: ${e.file}`);
    } else {
      const body = JSON.parse(fs.readFileSync(fp, 'utf8').replace(/^\uFEFF/, ''));
      const d = digestOf(body);
      if (d !== e.sha256) problems.push(`hash mismatch at seq ${e.seq} (${e.file})`);
      if (body.prevFileSha256 !== e.prevSha256) problems.push(`in-file prev mismatch at seq ${e.seq}`);
    }
    expectedPrev = e.sha256;
  }

  return { ok: problems.length === 0, problems, entries: idx.length, head: expectedPrev };
}
