'use strict';
// Snapshots of the official limit percentages that Claude Code passes to the status line.
// Claude Code doesn't keep a history of these, so pacr logs one roughly every minute.
const { file, dataDir } = require('./paths');
const { readJSON, writeJSON, appendJSONL, readJSONL, readJSONLTail, pruneJSONL, removeStaleTmp } = require('./store');

const MIN_GAP_MS = 60000;
const HIT_PCT = 98;
const DAY = 86400000;
const KEEP_MS = 120 * DAY;

function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

function fromInput(input, now = Date.now()) {
  const rl = input.rate_limits || {};
  const fh = rl.five_hour || {};
  const sd = rl.seven_day || {};
  const cw = input.context_window || {};
  const ws = input.workspace || {};
  return {
    t: now,
    sid: input.session_id || null,
    m: (input.model && (input.model.display_name || input.model.id)) || null,
    mid: (input.model && input.model.id) || null,
    f: num(fh.used_percentage),
    fr: num(fh.resets_at) != null ? fh.resets_at * 1000 : null,
    w: num(sd.used_percentage),
    wr: num(sd.resets_at) != null ? sd.resets_at * 1000 : null,
    c: num(cw.used_percentage),
    usd: input.cost ? num(input.cost.total_cost_usd) : null,
    p: ws.project_dir || ws.current_dir || input.cwd || null
  };
}

// Several Claude Code sessions report the same limits, but an idle session keeps showing the
// numbers from its own last reply. Within one window (same resets_at) a limit % only goes up,
// so keep the highest value any session reported; a newer window replaces it.
// That only holds for one account. After a switch (/login) the new account's % can be lower and its
// window can reset earlier, so a reply minutes newer than the one behind the saved number always
// wins, and a reply minutes older (an idle session, maybe on the old account) never does.
// `lr` = time of the newest Claude Code reply behind the numbers (when they were fresh).
// `fl` / `wl` = time of the reply behind the 5-hour / weekly number that was kept.
const FRESH_MS = 5 * 60000; // longer than one API response, whose limits are read when it starts
const LIMITS = [['f', 'fr', 'fl'], ['w', 'wr', 'wl']];

// Which reading of one limit to keep: 'prev', 'snap', or 'same' (equal numbers, same window).
function pick(prev, snap, key, rkey, pl, sl, now) {
  if (prev[key] == null || prev[rkey] == null || prev[rkey] <= now) return 'snap';
  if (snap[key] == null || snap[rkey] == null) return 'snap';
  if (pl != null && sl != null) {
    if (sl - pl > FRESH_MS) return 'snap';
    if (pl - sl > FRESH_MS) return 'prev';
  }
  if (winId(prev[rkey]) === winId(snap[rkey])) {
    if (prev[key] > snap[key]) return 'prev';
    return snap[key] === prev[key] ? 'same' : 'snap';
  }
  // A session still showing an older window: keep the newer one.
  return snap[rkey] < prev[rkey] ? 'prev' : 'snap';
}

function merge(prev, snap, now = Date.now()) {
  if (!snap) return prev || null;
  const out = { ...snap };
  let kept = false;
  for (const [key, rkey, lkey] of LIMITS) {
    const sl = snap[lkey] != null ? snap[lkey] : snap.lr;
    if (!prev) { if (sl != null) out[lkey] = sl; continue; }
    // Saved by pacr < 0.3.3 without a time per limit: the newest reply that saw it.
    const pl = prev[lkey] != null ? prev[lkey] : prev.lr;
    const which = pick(prev, snap, key, rkey, pl, sl, now);
    let l = sl;
    if (which === 'prev') { out[key] = prev[key]; out[rkey] = prev[rkey]; l = pl; }
    if (which === 'same') l = Math.max(pl || 0, sl || 0) || null;
    if (which !== 'snap') kept = true;
    if (l != null) out[lkey] = l; else delete out[lkey];
  }
  // Same numbers seen in another session: they're as fresh as the newest reply of either.
  if (kept && prev.lr != null) out.lr = Math.max(prev.lr, snap.lr || 0);
  return out;
}

// Save the snapshot: always as "latest" (merged with what other sessions reported), and into
// the history log at most once a minute: sooner when a percentage moves by a full point, or for a
// session whose own cost / context changed and that wasn't logged in the last minute (session
// reports use these). Idle sessions refresh their status line every few seconds and add nothing.
function record(snap) {
  snap = merge(latest(), snap, snap.t);
  writeJSON(file('latest.json'), snap);
  const st = readJSON(file('snap-state.json'), {});
  const last = st.last;
  const sids = st.sids || {}; // sid → [t, usd, c] of its last logged line
  const mine = snap.sid ? sids[snap.sid] : null;
  const moved = last && ((snap.f != null && last.f != null && Math.abs(snap.f - last.f) >= 1)
    || (snap.w != null && last.w != null && Math.abs(snap.w - last.w) >= 1));
  const own = snap.sid && (!mine || (snap.t - mine[0] >= MIN_GAP_MS && (mine[1] !== snap.usd || mine[2] !== snap.c)));
  const append = !last || snap.t - last.t >= MIN_GAP_MS || moved || own;
  if (append) {
    appendJSONL(file('snapshots.jsonl'), snap);
    if (snap.sid) sids[snap.sid] = [snap.t, snap.usd, snap.c];
    for (const k of Object.keys(sids)) if (sids[k][0] < snap.t - DAY) delete sids[k];
    st.last = snap;
    st.sids = sids;
  }
  // Once a day: temp files left by runs that were stopped mid-write.
  const clean = !(st.cleaned > snap.t - DAY);
  if (clean) { removeStaleTmp(dataDir(), snap.t - 3600000); st.cleaned = snap.t; }
  if (append || clean) writeJSON(file('snap-state.json'), st);
  if (append) pruneJSONL(file('snapshots.jsonl'), 't', KEEP_MS);
}

function latest() { return readJSON(file('latest.json'), null); }

function read({ since = 0, until = Infinity } = {}) {
  return readJSONL(file('snapshots.jsonl'), (o) => o.t >= since && o.t < until).sort((a, b) => a.t - b.t);
}

// Recent snapshots only (reads the end of the file) — used on the status line's hot path.
function readRecent(since) {
  return readJSONLTail(file('snapshots.jsonl'), 256 * 1024, (o) => o.t >= since).sort((a, b) => a.t - b.t);
}

const winId = (r) => (r == null ? null : Math.round(r / 300000));

// Positive increases of a limit % between snapshots, kept inside the same window.
// key 'f' (5-hour) or 'w' (weekly). Returns [{t, inc}].
function increments(snaps, key = 'f') {
  const rkey = key === 'f' ? 'fr' : 'wr';
  const maxByWin = new Map();
  const out = [];
  for (const s of snaps) {
    const v = s[key];
    const id = winId(s[rkey]);
    if (v == null || id == null) continue;
    const prev = maxByWin.get(id);
    if (prev == null) { maxByWin.set(id, v); continue; }
    if (v > prev) { out.push({ t: s.t, inc: v - prev }); maxByWin.set(id, v); }
  }
  return out;
}

// Windows where you reached the limit. key 'f' or 'w'.
function hits(snaps, key = 'f', pct = HIT_PCT) {
  const rkey = key === 'f' ? 'fr' : 'wr';
  const wins = new Map();
  for (const s of snaps) {
    const id = winId(s[rkey]);
    if (id == null || s[key] == null) continue;
    let w = wins.get(id);
    if (!w) { w = { resetAt: s[rkey], max: 0, hitAt: null }; wins.set(id, w); }
    w.max = Math.max(w.max, s[key]);
    if (s[key] >= pct && w.hitAt == null) w.hitAt = s.t;
  }
  return [...wins.values()].filter((w) => w.hitAt != null).sort((a, b) => a.hitAt - b.hitAt);
}

// Peak % per window.
function windows(snaps, key = 'w') {
  const rkey = key === 'f' ? 'fr' : 'wr';
  const wins = new Map();
  for (const s of snaps) {
    const id = winId(s[rkey]);
    if (id == null || s[key] == null) continue;
    const w = wins.get(id) || { resetAt: s[rkey], max: 0, first: s.t, last: s.t };
    w.max = Math.max(w.max, s[key]);
    w.last = s.t;
    wins.set(id, w);
  }
  return [...wins.values()].sort((a, b) => a.resetAt - b.resetAt);
}

module.exports = { fromInput, merge, record, latest, read, readRecent, increments, hits, windows, winId, HIT_PCT };
