'use strict';
// Small helpers for safe JSON / JSONL files in the data folder.
const fs = require('fs');
const path = require('path');

function readJSON(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

// Write via temp file + rename so concurrent status lines never see half a file.
// On Windows, replacing a file that another process (antivirus, indexer, another pacr) has open
// fails for a moment with EPERM/EBUSY/EACCES. Retry briefly, then write in place.
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
function pause(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* ignore */ } }

function writeJSON(p, obj) {
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  const body = JSON.stringify(obj);
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(tmp, body);
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    return;
  }
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, p); return; } catch (e) {
      if (!RETRY_CODES.has(e && e.code) || i >= 4) break;
      pause(25 * (i + 1));
    }
  }
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  try { fs.writeFileSync(p, body); } catch { /* ignore */ }
}

function appendJSONL(p, obj) {
  try { fs.appendFileSync(p, JSON.stringify(obj) + '\n'); } catch { /* ignore */ }
}

function readJSONL(p, filter) {
  let txt;
  try { txt = fs.readFileSync(p, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of txt.split('\n')) {
    if (!line) continue;
    try {
      const o = JSON.parse(line);
      if (!filter || filter(o)) out.push(o);
    } catch { /* skip bad line */ }
  }
  return out;
}

// Read only the last `bytes` of a JSONL file (fast path for recent entries).
function readJSONLTail(p, bytes, filter) {
  let fd;
  try {
    const size = fs.statSync(p).size;
    const from = Math.max(0, size - bytes);
    fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    let txt = buf.toString('utf8');
    if (from > 0) txt = txt.slice(txt.indexOf('\n') + 1); // drop the partial first line
    const out = [];
    for (const line of txt.split('\n')) {
      if (!line) continue;
      try { const o = JSON.parse(line); if (!filter || filter(o)) out.push(o); } catch { /* skip */ }
    }
    return out;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

// Timestamp of one JSONL line, or null when it isn't valid JSON.
function lineTs(buf, from, to, tsKey) {
  try { const v = JSON.parse(buf.toString('utf8', from, to))[tsKey]; return typeof v === 'number' ? v : null; } catch { return null; }
}

// Keep a JSONL file from growing forever: drop entries older than maxAgeMs. Lines are appended in
// time order, so the oldest is first: nothing happens until it is a day past the cutoff (checked
// from the first line only), so the file is rewritten about once a day, not on every append.
function pruneJSONL(p, tsKey, maxAgeMs, maxBytes = 4 * 1024 * 1024, now = Date.now()) {
  const SLACK_MS = 86400000;
  let size = 0;
  try { size = fs.statSync(p).size; } catch { return; }
  if (size < maxBytes) return;
  const cutoff = now - maxAgeMs;
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    const head = Buffer.alloc(Math.min(size, 64 * 1024));
    const n = fs.readSync(fd, head, 0, head.length, 0);
    const nl = head.indexOf(10);
    const first = nl === -1 || nl >= n ? null : lineTs(head, 0, nl, tsKey);
    if (first != null && first >= cutoff - SLACK_MS) return;
  } catch { return; } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    const buf = fs.readFileSync(p);
    // Old (and broken) lines up to the first one inside the cutoff go; the rest is copied as is.
    let off = 0;
    while (off < buf.length) {
      const nl = buf.indexOf(10, off);
      const end = nl === -1 ? buf.length : nl;
      const ts = lineTs(buf, off, end, tsKey);
      if (ts != null && ts >= cutoff) break;
      off = end + 1;
    }
    if (off === 0) return;
    fs.writeFileSync(tmp, buf.subarray(Math.min(off, buf.length)));
    // Lines another status line appended meanwhile.
    const grown = fs.statSync(p).size;
    if (grown > buf.length) {
      const extra = Buffer.alloc(grown - buf.length);
      const fd2 = fs.openSync(p, 'r');
      try { fs.readSync(fd2, extra, 0, extra.length, buf.length); } finally { fs.closeSync(fd2); }
      fs.appendFileSync(tmp, extra);
    }
    fs.renameSync(tmp, p);
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

// Temp files from writeJSON / pruneJSONL whose run was stopped before the rename.
function removeStaleTmp(dir, olderThan) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!name.endsWith('.tmp')) continue;
    const p = path.join(dir, name);
    try { if (fs.statSync(p).mtimeMs < olderThan) fs.unlinkSync(p); } catch { /* ignore */ }
  }
}

module.exports = { readJSON, writeJSON, appendJSONL, readJSONL, readJSONLTail, pruneJSONL, removeStaleTmp };
