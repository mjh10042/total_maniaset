// feature_extractor_331.js — DanOverlay 3.3.1's extract_features: the 3.1.0 features (feature_extractor.js)
// plus the motion / multiscale / peak / per-hand / ergonomics groups 3.3 added.
//
// JavaScript port of the additions in src/07_model/feature_extractor.py (DanOverlay 3.3 by 8doul).
import * as py from './py.js';
import { extract_features as extract_features_310 } from './feature_extractor.js';

/** Python `x or dflt`. */
const or = (v, dflt) => (py.truthy(v) ? v : dflt);

export function extract_features(parsed) {
  return {
    ...extract_features_310(parsed),
    ..._extract_motion_features(parsed),
    ..._extract_multiscale(parsed),
    ..._extract_peak_stats(parsed),
    ..._extract_per_hand(parsed),
    ..._extract_ergonomics(parsed),
  };
}

/** rows sorted by time → (times, cols) with each row's columns as a sorted list. */
export function _row_arrays(parsed) {
  const rows = py.sortedBy(or(py.get(parsed, 'rows'), []), (r) => or(py.get(r, 't'), 0));
  const times = rows.map((r) => py.float(or(py.get(r, 't'), 0.0)));
  const cols = rows.map((r) => py.sorted(or(py.get(r, 'cols'), [])));
  return [times, cols];
}

/** Nearest-rank percentile (index rounded half to even, like Python's round). */
export function _pct(values, q) {
  if (!values.length) return 0.0;
  const s = py.sorted(values);
  const idx = Math.min(s.length - 1, Math.max(0, py.roundInt((q / 100.0) * (s.length - 1))));
  return py.float(s[idx]);
}

const _sumLen = (seg) => {
  let t = 0;
  for (const c of seg) t += c.length;
  return t;
};

const _sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const _intersects = (a, b) => {
  for (const x of a) if (b.includes(x)) return true;
  return false;
};

export function _extract_multiscale(parsed) {
  const out = {};
  const [times, cols] = _row_arrays(parsed);
  const n = cols.length;
  const scales = [8, 16, 32, 64];
  const names = ['chord', 'jack', 'hand', 'anchor', 'dens'];
  if (n < 64) {
    for (const w of scales) {
      for (const name of names) {
        out[`ms${w}_${name}_p95`] = 0.0;
        out[`ms${w}_${name}_p50`] = 0.0;
      }
    }
    return out;
  }
  for (const w of scales) {
    const stride = Math.max(1, Math.floor(w / 2));
    const chord_v = [];
    const jack_v = [];
    const hand_v = [];
    const anc_v = [];
    const dens_v = [];
    const pairs = w - 1;
    for (let s = 0; s < n - w + 1; s += stride) {
      const seg = cols.slice(s, s + w);
      chord_v.push(_sumLen(seg) / w);
      let shared = 0;
      let anchor = 0;
      for (let k = 0; k + 1 < seg.length; k++) {
        const a = seg[k];
        const b = seg[k + 1];
        if (_intersects(a, b)) {
          shared += 1;
          if (!_sameList(a, b)) anchor += 1;
        }
      }
      jack_v.push(shared / pairs);
      anc_v.push(anchor / pairs);
      let hands = 0;
      for (const c of seg) if (c.length >= 3) hands += 1;
      hand_v.push(hands / w);
      const dt = (times[s + w - 1] - times[s]) / 1000.0;
      dens_v.push(dt > 0.02 ? _sumLen(seg) / dt : 0.0);
    }
    for (const [name, vals] of [['chord', chord_v], ['jack', jack_v], ['hand', hand_v], ['anchor', anc_v], ['dens', dens_v]]) {
      out[`ms${w}_${name}_p95`] = py.round(_pct(vals, 95), 4);
      out[`ms${w}_${name}_p50`] = py.round(_pct(vals, 50), 4);
    }
  }
  return out;
}

export function _extract_peak_stats(parsed) {
  const out = {
    peak_p50: 0.0, peak_p90: 0.0, peak_p95: 0.0, peak_p98: 0.0,
    peak_max: 0.0, peak_cv: 0.0, peak_top10: 0.0, peak_p95_over_mean: 0.0,
  };
  const [times, cols] = _row_arrays(parsed);
  if (times.length < 60) return out;
  const first = times[0];
  const last = times[times.length - 1];
  const span = (last - first) / 1000.0;
  if (span < 5.0) return out;
  const buckets = new Array(py.int(span) + 1).fill(0.0);
  for (let i = 0; i < times.length; i++) {
    const idx = py.int((times[i] - first) / 1000.0);
    if (idx >= 0 && idx < buckets.length) buckets[idx] += cols[i].length;
  }
  const active = buckets.filter((b) => b > 0);
  if (active.length < 10) return out;
  const mean = py.sum(active) / active.length;
  const sd = py.math.sqrt(py.sum(active.map((b) => py.pow(b - mean, 2))) / active.length);
  const total = py.sum(active);
  const top = Math.max(1, Math.floor(active.length / 10));
  out.peak_p50 = py.round(_pct(active, 50), 3);
  out.peak_p90 = py.round(_pct(active, 90), 3);
  out.peak_p95 = py.round(_pct(active, 95), 3);
  out.peak_p98 = py.round(_pct(active, 98), 3);
  out.peak_max = py.round(py.max(active), 3);
  out.peak_cv = mean > 0 ? py.round(sd / mean, 4) : 0.0;
  out.peak_top10 = total > 0 ? py.round(py.sum(py.sorted(active).slice(-top)) / total, 4) : 0.0;
  out.peak_p95_over_mean = mean > 0 ? py.round(_pct(active, 95) / mean, 4) : 0.0;
  return out;
}

export function _extract_per_hand(parsed) {
  const keys = [
    'ph_dens_l', 'ph_dens_r', 'ph_chord_l', 'ph_chord_r', 'ph_jack_l', 'ph_jack_r', 'ph_imbalance',
    'ph_weak_dens', 'ph_strong_dens', 'ph_weak_jack', 'ph_weak_chord', 'ph_switch_rate', 'ph_weak_over_strong',
  ];
  const out = Object.fromEntries(keys.map((k) => [k, 0.0]));
  const [times, cols] = _row_arrays(parsed);
  const n = cols.length;
  if (n < 60) return out;
  const span = (times[times.length - 1] - times[0]) / 1000.0;
  if (span < 5.0) return out;
  let notes_l = 0;
  let notes_r = 0;
  let chord_l = 0;
  let chord_r = 0;
  let jack_l = 0;
  let jack_r = 0;
  let switches = 0;
  let prev_l = null;
  let prev_r = null;
  for (const c of cols) {
    const left = c.filter((x) => x < 2);
    const right = c.filter((x) => x >= 2);
    notes_l += left.length;
    notes_r += right.length;
    if (left.length >= 2) chord_l += 1;
    if (right.length >= 2) chord_r += 1;
    if (prev_l !== null && _intersects(left, prev_l)) jack_l += 1;
    if (prev_r !== null && _intersects(right, prev_r)) jack_r += 1;
    prev_l = left;
    prev_r = right;
  }
  for (let i = 0; i + 1 < cols.length; i++) {
    const a = cols[i];
    const b = cols[i + 1];
    if (a.length && b.length && ((a[0] < 2) !== (b[0] < 2))) switches += 1;
  }
  const dens_l = notes_l / span;
  const dens_r = notes_r / span;
  out.ph_dens_l = py.round(dens_l, 3);
  out.ph_dens_r = py.round(dens_r, 3);
  out.ph_chord_l = py.round(chord_l / n, 4);
  out.ph_chord_r = py.round(chord_r / n, 4);
  const denom = Math.max(1, n - 1);
  out.ph_jack_l = py.round(jack_l / denom, 4);
  out.ph_jack_r = py.round(jack_r / denom, 4);
  const tot = notes_l + notes_r;
  out.ph_imbalance = tot ? py.round(Math.abs(notes_l - notes_r) / tot, 4) : 0.0;
  out.ph_weak_dens = py.round(py.min2(dens_l, dens_r), 3);
  out.ph_strong_dens = py.round(py.max2(dens_l, dens_r), 3);
  out.ph_weak_jack = py.round(py.min2(out.ph_jack_l, out.ph_jack_r), 4);
  out.ph_weak_chord = py.round(py.min2(out.ph_chord_l, out.ph_chord_r), 4);
  out.ph_switch_rate = py.round(switches / denom, 4);
  const strong = py.max2(dens_l, dens_r);
  out.ph_weak_over_strong = strong > 0 ? py.round(py.min2(dens_l, dens_r) / strong, 4) : 0.0;
  return out;
}

export function _extract_ergonomics(parsed) {
  const keys = [
    'erg_travel_mean', 'erg_travel_p95', 'erg_travel_max', 'erg_cut_rate',
    'erg_hold_ratio', 'erg_release_density', 'erg_same_col_rate', 'erg_adjacent_rate',
  ];
  const out = Object.fromEntries(keys.map((k) => [k, 0.0]));
  const [times, cols] = _row_arrays(parsed);
  const singles = cols.filter((c) => c.length === 1).map((c) => c[0]);
  if (singles.length < 25) return out;
  const steps = [];
  for (let i = 0; i + 1 < singles.length; i++) steps.push(Math.abs(singles[i + 1] - singles[i]));
  if (!steps.length) return out;
  const count = (pred) => steps.reduce((acc, s) => acc + (pred(s) ? 1 : 0), 0);
  out.erg_travel_mean = py.round(py.sum(steps) / steps.length, 4);
  out.erg_travel_p95 = py.round(_pct(steps, 95), 4);
  out.erg_travel_max = py.round(py.max(steps), 4);
  out.erg_cut_rate = py.round(count((s) => s >= 2) / steps.length, 4);
  out.erg_same_col_rate = py.round(count((s) => s === 0) / steps.length, 4);
  out.erg_adjacent_rate = py.round(count((s) => s === 1) / steps.length, 4);
  const span = (times[times.length - 1] - times[0]) / 1000.0;
  const total = py.len(or(py.get(parsed, 'notes'), []));
  if (span > 1.0 && total > 0) {
    const holds = py.int(or(py.get(parsed, 'ln_count'), 0));
    out.erg_hold_ratio = py.round(holds / total, 4);
    out.erg_release_density = py.round(holds / span, 4);
  }
  return out;
}

export const _MOTION_MIN_GAP_MS = 25.0;
export const _MOTION_MAX_GAP_MS = 400.0;
export const _MOTION_MIN_ROWS = 24;
export const _MOTION_PACE_QUANTILE = 0.25;
export const _MOTION_PACE_SLACK = 1.6;
export const _MOTION_PACE_CONTEXT = 8;
export const _MOTION_MUSICAL_RATIOS = [1.0, 2.0, 0.5, 1.5, 2.0 / 3.0, 3.0, 1.0 / 3.0, 4.0, 0.25];
export const _MOTION_KEYS = [
  'motion_same_hand', 'motion_minijack', 'motion_anchor', 'motion_one_hand_trill', 'motion_cross_trill',
  'motion_roll4', 'motion_rhythm_break', 'motion_chord_swing', 'motion_density_swing',
];

export const _motion_hand = (column) => (column < 2 ? 0 : 1);

export function _motion_ratio_is_musical(ratio) {
  for (const target of _MOTION_MUSICAL_RATIOS) {
    if (Math.abs(ratio - target) <= target * 0.08) return true;
  }
  return false;
}

export function _motion_at_pace(gaps) {
  if (!gaps.length) return [];
  const valid = py.sorted(gaps.filter((g) => g > 0 && g <= _MOTION_MAX_GAP_MS));
  if (!valid.length) return new Array(gaps.length).fill(false);
  const pace = valid[Math.min(valid.length - 1, py.int(valid.length * _MOTION_PACE_QUANTILE))];
  const limit = pace * _MOTION_PACE_SLACK;
  const out = [];
  for (let i = 0; i < gaps.length; i++) {
    const lo = Math.max(0, i - _MOTION_PACE_CONTEXT);
    const hi = Math.min(gaps.length - 1, i + _MOTION_PACE_CONTEXT);
    const around = [];
    for (let j = lo; j <= hi; j++) if (gaps[j] > 0 && gaps[j] <= _MOTION_MAX_GAP_MS) around.push(gaps[j]);
    if (!around.length) {
      out.push(false);
      continue;
    }
    around.sort((x, y) => x - y);
    out.push(around[Math.floor(around.length / 2)] <= limit);
  }
  return out;
}

export function _extract_motion_features(parsed) {
  const out = Object.fromEntries(_MOTION_KEYS.map((k) => [k, 0.0]));
  let kc;
  try {
    kc = py.int(or(py.get(parsed, 'keycount_output'), 0));
  } catch (e) {
    if (e instanceof py.TypeError_ || e instanceof py.ValueError) return out;
    throw e;
  }
  if (kc !== 4) return out;
  const rows = py.sortedBy(or(py.get(parsed, 'rows'), []), (r) => or(py.get(r, 't'), 0));
  if (rows.length < _MOTION_MIN_ROWS) return out;
  const times = rows.map((r) => py.float(or(py.get(r, 't'), 0.0)));
  const cols = rows.map((r) => py.sorted(or(py.get(r, 'cols'), [])));
  const n = rows.length;
  const gaps = [];
  for (let i = 0; i < n - 1; i++) gaps.push(times[i + 1] - times[i]);
  const in_pace = _motion_at_pace(gaps);

  const weight = (gap) => 1.0 / py.max2(gap, _MOTION_MIN_GAP_MS);
  let pair_w = 0.0;
  let same_hand_w = 0.0;
  let minijack_w = 0.0;
  let anchor_w = 0.0;
  let chord_swing_w = 0.0;
  let trip_w = 0.0;
  let trill_w = 0.0;
  let cross_trill_w = 0.0;
  let quad_w = 0.0;
  let roll4_w = 0.0;
  let rhythm_w = 0.0;
  let rhythm_break_w = 0.0;

  for (let i = 0; i < n - 1; i++) {
    const gap = gaps[i];
    if (gap <= 0 || gap > _MOTION_MAX_GAP_MS || !in_pace[i]) continue;
    const w = weight(gap);
    const a = cols[i];
    const b = cols[i + 1];
    pair_w += w;
    if (a.length !== b.length) chord_swing_w += w;
    if (a.length === 1 && b.length === 1) {
      const ca = a[0];
      const cb = b[0];
      if (ca === cb) minijack_w += w;
      else if (_motion_hand(ca) === _motion_hand(cb)) same_hand_w += w;
    } else if (_intersects(a, b)) {
      const identical = a.length === b.length && _sameList(a, b);
      if (!identical) anchor_w += w;
    }
  }

  for (let i = 0; i < n - 2; i++) {
    const g0 = gaps[i];
    const g1 = gaps[i + 1];
    if (g0 <= 0 || g1 <= 0 || g0 > _MOTION_MAX_GAP_MS || g1 > _MOTION_MAX_GAP_MS) continue;
    if (!in_pace[i]) continue;
    const w = weight(py.max2(g0, g1));
    rhythm_w += w;
    if (!_motion_ratio_is_musical(g1 / g0)) rhythm_break_w += w;
    const a = cols[i];
    const b = cols[i + 1];
    const c = cols[i + 2];
    if (a.length !== 1 || b.length !== 1 || c.length !== 1) continue;
    trip_w += w;
    const ca = a[0];
    const cb = b[0];
    const cc = c[0];
    if (ca === cc && ca !== cb) {
      if (_motion_hand(ca) === _motion_hand(cb)) trill_w += w;
      else cross_trill_w += w;
    }
  }

  for (let i = 0; i < n - 3; i++) {
    const gs = [gaps[i], gaps[i + 1], gaps[i + 2]];
    if (gs.some((g) => g <= 0 || g > _MOTION_MAX_GAP_MS) || !in_pace[i]) continue;
    const window = cols.slice(i, i + 4);
    if (window.some((c) => c.length !== 1)) continue;
    const w = weight(py.max(gs));
    quad_w += w;
    const series = window.map((c) => c[0]);
    const steps = [0, 1, 2].map((k) => series[k + 1] - series[k]);
    if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) roll4_w += w;
  }

  const first = times[0];
  const last = times[times.length - 1];
  const seconds = Math.max(1, py.int(py.math.ceil((last - first) / 1000.0)));
  const per_second = new Array(seconds).fill(0);
  for (let i = 0; i < n; i++) {
    const idx = Math.min(seconds - 1, py.int((times[i] - first) / 1000.0));
    per_second[idx] += cols[i].length;
  }
  const active = per_second.filter((v) => v > 0);
  if (active.length) {
    const mean = py.sum(active) / active.length;
    if (mean > 0) {
      const variance = py.sum(active.map((v) => py.pow(v - mean, 2))) / active.length;
      out.motion_density_swing = py.round(py.math.sqrt(variance) / mean, 4);
    }
  }

  const share = (numerator, denominator) => (denominator > 0 ? py.round(numerator / denominator, 4) : 0.0);
  out.motion_same_hand = share(same_hand_w, pair_w);
  out.motion_minijack = share(minijack_w, pair_w);
  out.motion_anchor = share(anchor_w, pair_w);
  out.motion_one_hand_trill = share(trill_w, trip_w);
  out.motion_cross_trill = share(cross_trill_w, trip_w);
  out.motion_roll4 = share(roll4_w, quad_w);
  out.motion_rhythm_break = share(rhythm_break_w, rhythm_w);
  out.motion_chord_swing = share(chord_swing_w, pair_w);
  return out;
}
