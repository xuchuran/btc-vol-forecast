#!/usr/bin/env node
// verify-ledger.mjs — self-contained verifier. Zero dependencies.
//
// Anyone can run this against a clone of the repo:
//
//     node verify-ledger.mjs
//
// It recomputes every digest from the published JSON and checks that each
// record points at the record before it. If anything was edited, inserted,
// deleted or reordered, it says exactly where.
//
// Hashing rule: sha256 over a canonical JSON serialisation (object keys sorted
// recursively, no whitespace). Pretty-printing on disk does not affect the
// digest; changing any value does.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LEAF = path.join(ROOT, 'index', 'LEDGER.jsonl');
const GENESIS = '0'.repeat(64);

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortDeep(v[k]);
    return out;
  }
  return v;
}

const digest = (obj) => crypto.createHash('sha256').update(JSON.stringify(sortDeep(obj))).digest('hex');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

function main() {
  if (!fs.existsSync(LEAF)) {
    console.error('FAIL: index/LEDGER.jsonl not found');
    process.exit(1);
  }
  const lines = fs.readFileSync(LEAF, 'utf8').replace(/^\uFEFF/, '')
    .split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) {
    console.error('FAIL: empty ledger');
    process.exit(1);
  }

  const problems = [];
  let expectedPrev = GENESIS;
  let lastTime = 0;

  for (let k = 0; k < lines.length; k++) {
    let e;
    try {
      e = JSON.parse(lines[k]);
    } catch {
      problems.push(`seq ${k + 1}: index line is not valid JSON`);
      continue;
    }
    if (e.seq !== k + 1) problems.push(`seq ${k + 1}: expected seq ${k + 1}, found ${e.seq}`);
    if (e.prevSha256 !== expectedPrev) {
      problems.push(`seq ${e.seq}: prev link broken (expected ${expectedPrev.slice(0, 12)}…, found ${String(e.prevSha256).slice(0, 12)}…)`);
    }
    const fp = path.join(ROOT, e.file);
    if (!fs.existsSync(fp)) {
      problems.push(`seq ${e.seq}: file missing: ${e.file}`);
    } else {
      let body;
      try {
        body = readJson(fp);
      } catch {
        problems.push(`seq ${e.seq}: ${e.file} is not valid JSON`);
        expectedPrev = e.sha256;
        continue;
      }
      if (digest(body) !== e.sha256) problems.push(`seq ${e.seq}: digest mismatch in ${e.file}`);
      if (body.prevFileSha256 !== e.prevSha256) problems.push(`seq ${e.seq}: in-file prevFileSha256 disagrees with index`);
      if (body.id && e.id && body.id !== e.id) problems.push(`seq ${e.seq}: id mismatch between file and index`);

      const t = Date.parse(body.issuedAtIso || body.window?.startIso || 0);
      if (t && t < lastTime) problems.push(`seq ${e.seq}: timestamp goes backwards`);
      if (t) lastTime = Math.max(lastTime, t);
    }
    expectedPrev = e.sha256;
  }

  // Every prediction file on disk must be indexed, and vice versa.
  for (const dir of ['predictions', 'settlements']) {
    const d = path.join(ROOT, dir);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json'))) {
      const rel = `${dir}/${f}`;
      if (!lines.some((l) => l.includes(`"${rel}"`))) problems.push(`file not indexed: ${rel}`);
    }
  }

  const byType = {};
  for (const l of lines) {
    const e = JSON.parse(l);
    byType[e.type] = (byType[e.type] || 0) + 1;
  }

  if (problems.length) {
    console.log(`FAIL — ${problems.length} problem(s)`);
    problems.forEach((p) => console.log('  ' + p));
    process.exit(1);
  }

  console.log('PASS');
  console.log(`  records      ${lines.length}`);
  console.log(`  predictions  ${byType.prediction || 0}`);
  console.log(`  settlements  ${byType.settlement || 0}`);
  console.log(`  head         ${expectedPrev}`);
}

main();
