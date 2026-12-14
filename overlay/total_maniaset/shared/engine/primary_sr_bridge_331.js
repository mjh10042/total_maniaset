// primary_sr_bridge_331.js — DanOverlay 3.3.1's analyze_primary_sr: at a non-native rate the SR is read
// off a monotone (PAVA) rate→SR curve through the native anchors and a few bracket points; native
// rates (0.75 / 1.0 / 1.5, or none given) are unchanged from 3.1.0 (primary_sr_bridge.js).
//
// JavaScript port of the changes in src/02_runtime_bridge/primary_sr_bridge.py (DanOverlay 3.3 by 8doul).
import * as py from './py.js';
import * as vfs from './vfs.js';
import {
  analyze_primary_sr as analyze_primary_sr_310, _import_sr_core, _scale_osu_timings, _sr_cache_key, _EMPTY_RESULT,
} from './primary_sr_bridge.js';

export const _NATIVE_RATES = [0.75, 1.0, 1.5];
export const _NATIVE_RATE_MOD = { 0.75: 'HT', 1: 'NM', 1.5: 'DT' };
export const _BRACKET_POINTS = { '0.75,1': [0.9], '1,1.5': [1.1, 1.25, 1.4], '1.5,2': [1.75] };

export const _curve_cache = new Map();
export const _raw_sr_cache = new Map();

const _key = (t) => t.map(String).join('\u0000');

export function _pava_monotone(values) {
  const blocks = values.map((v) => [py.float(v)]);
  const mean = (b) => py.sum(b) / b.length;
  let i = 0;
  while (i < blocks.length - 1) {
    if (mean(blocks[i]) > mean(blocks[i + 1])) {
      blocks[i] = blocks[i].concat(blocks[i + 1]);
      blocks.splice(i + 1, 1);
      if (i > 0) i -= 1;
    } else {
      i += 1;
    }
  }
  const out = [];
  for (const b of blocks) {
    const m = mean(b);
    for (let k = 0; k < b.length; k++) out.push(m);
  }
  return out;
}

export function _is_native_rate(rate) {
  let r;
  try {
    r = py.round(py.float(rate), 3);
  } catch (e) {
    return false;
  }
  return _NATIVE_RATES.some((n) => Math.abs(r - n) < 1e-09);
}

export function _raw_sr_at_rate(file_path, rate) {
  const key = _key(_sr_cache_key(file_path, 'NM', py.round(py.float(rate), 3)));
  const hit = _raw_sr_cache.get(key);
  if (hit !== undefined) return hit;
  const alg = _import_sr_core();
  const tmp = _scale_osu_timings(file_path, py.float(rate));
  let sr_val;
  try {
    [sr_val] = alg.calculate(tmp, 'NM');
  } finally {
    try {
      vfs.removeFile(tmp);
    } catch (e) {
      if (!(e instanceof py.OSError_)) throw e;
    }
  }
  const value = py.float(sr_val);
  _raw_sr_cache.set(key, value);
  return value;
}

export function _bracket_for(rate) {
  const r = py.min2(py.max2(py.float(rate), _NATIVE_RATES[0]), 2.0);
  const lower = py.max(_NATIVE_RATES.filter((n) => n <= r + 1e-09), (x) => x, _NATIVE_RATES[0]);
  const upper = py.min(_NATIVE_RATES.filter((n) => n > lower + 1e-09), (x) => x, 2.0);
  return [lower, upper];
}

export function _monotone_curve(file_path, lower, upper) {
  let mtime;
  try {
    mtime = vfs.statMtimeNs(file_path);
  } catch (e) {
    if (!(e instanceof py.OSError_)) throw e;
    mtime = 0;
  }
  const key = _key([vfs.path.abspath(file_path), mtime, lower, upper]);
  const hit = _curve_cache.get(key);
  if (hit !== undefined) return hit;
  const rates = [lower, ...(_BRACKET_POINTS[`${lower},${upper}`] || []), upper];
  const vals = [];
  for (const r of rates) {
    if (_is_native_rate(r)) {
      const anchor_mod = _NATIVE_RATE_MOD[py.round(r, 2)];
      const anchor = analyze_primary_sr_310(file_path, anchor_mod, null);
      vals.push(py.float(py.truthy(py.get(anchor, 'sr', 0.0)) ? anchor.sr : 0.0));
    } else {
      vals.push(_raw_sr_at_rate(file_path, r));
    }
  }
  let fitted = _pava_monotone(vals);
  const lo_val = vals[0];
  const hi_val = py.max2(vals[vals.length - 1], lo_val);
  const interior = fitted.slice(1, -1).map((v) => py.min2(py.max2(v, lo_val), hi_val));
  fitted = [lo_val, ...(interior.length ? _pava_monotone(interior) : []), hi_val];
  const curve = [rates, fitted];
  _curve_cache.set(key, curve);
  return curve;
}

/** SR at a non-native rate, interpolated on the monotone curve (native rates: sr unchanged). */
export function _enforce_monotonic_sr(file_path, mod, rate, sr) {
  if (rate === null || rate === undefined) return sr;
  if (_is_native_rate(rate)) return sr;
  const r = py.float(rate);
  const [lower, upper] = _bracket_for(r);
  const [rates, vals] = _monotone_curve(file_path, lower, upper);
  if (r <= rates[0]) return py.float(vals[0]);
  if (r >= rates[rates.length - 1]) return py.float(vals[vals.length - 1]);
  for (let i = 0; i < rates.length - 1; i++) {
    if (rates[i] <= r && r <= rates[i + 1]) {
      const span = rates[i + 1] - rates[i];
      const t = span <= 0 ? 0.0 : (r - rates[i]) / span;
      return py.float(vals[i] * (1.0 - t) + vals[i + 1] * t);
    }
  }
  return py.float(vals[vals.length - 1]);
}

/** f"{type(exc).__name__}: {exc}" (as primary_sr_bridge.js reports errors). */
function excText(e) {
  let name = e?.name || e?.constructor?.name || 'Exception';
  const msg = e?.message ?? String(e);
  if (e instanceof py.OSError_) name = msg.startsWith('[Errno 2] ') ? 'FileNotFoundError' : 'OSError';
  if (name.endsWith('_')) name = name.slice(0, -1);
  return `${name}: ${msg}`;
}

/**
 * 3.3's analyze_primary_sr: the 3.1.0 result (component strains, graph — computed at the rate itself),
 * with sr = the monotone curve's value when the rate is not native.
 */
export function analyze_primary_sr(file_path, mod = 'NM', rate = null) {
  const res = analyze_primary_sr_310(file_path, mod, rate);
  if (!py.truthy(py.get(res, 'success')) || rate === null || rate === undefined) return res;
  const _r = py.round(py.float(rate), 3);
  if (_r === 1.0 || _r === 0.75 || _r === 1.5) return res;
  try {
    const _core_mod = mod === 'NC' ? 'DT' : mod;
    // the raw SR passed in is ignored at a non-native rate (the curve answers)
    return { ...res, sr: py.round(_enforce_monotonic_sr(file_path, _core_mod, py.float(rate), res.sr), 4) };
  } catch (exc) {
    return { ..._EMPTY_RESULT, error: excText(exc) };
  }
}
