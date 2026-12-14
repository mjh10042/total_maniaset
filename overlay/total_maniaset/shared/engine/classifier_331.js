// classifier_331.js — DanOverlay 3.3.1's classify_family: the fitted softmax model (classifier_model.json)
// answers by default; the hand-tuned rules (fitted=false) now test stream_purity < 0.75 for the
// hybrid/stream → tech switch. Tech subtypes and family profiles come from classifier.js (unchanged).
//
// JavaScript port of the changes in src/07_model/classifier.py (DanOverlay 3.3 by 8doul).
import * as py from './py.js';
import * as vfs from './vfs.js';
import { _CONFIG_DIR, _load_family_profiles, _classify_tech_subtype } from './classifier.js';

/** Python max(a, b) / min(a, b): the first argument wins ties and NaN comparisons. */
const pymax = (a, b) => (b > a ? b : a);
const pymin = (a, b) => (b < a ? b : a);
/** Python `x or d`. */
const orElse = (x, d) => (py.truthy(x) ? x : d);

// 3.3's model file sits beside the 3.1.0 config (resources/config/v331/).
export const _FIT_MODEL_PATH = vfs.path.join(_CONFIG_DIR, 'v331', 'classifier_model.json');
let _FIT_MODEL;

/** Python loads the model at import; the vfs is filled later here, so it is read on first use. */
export function _load_fitted_model() {
  if (_FIT_MODEL !== undefined) return _FIT_MODEL;
  if (!vfs.path.exists(_FIT_MODEL_PATH)) return null;
  try {
    const model = JSON.parse(vfs.readText(_FIT_MODEL_PATH));
    _FIT_MODEL = py.truthy(py.get(model, 'features')) && py.truthy(py.get(model, 'classes')) && py.truthy(py.get(model, 'coef'))
      ? model : null;
  } catch (e) {
    _FIT_MODEL = null;
  }
  return _FIT_MODEL;
}

/** Softmax over the fitted linear model: [best, p(best), {class: p}] or null. */
export function _fitted_family(features) {
  const model = _load_fitted_model();
  if (!py.truthy(model)) return null;
  try {
    const x = model.features.map((k) => py.float(orElse(py.get(features, k, 0.0), 0.0)));
    const n = Math.min(x.length, model.mean.length, model.scale.length);
    const z = [];
    for (let i = 0; i < n; i++) {
      const s = model.scale[i];
      z.push((x[i] - model.mean[i]) / (Math.abs(s) > 1e-09 ? s : 1.0));
    }
    const raw = [];
    const m = Math.min(model.classes.length, model.coef.length, model.intercept.length);
    for (let j = 0; j < m; j++) {
      const coef = model.coef[j];
      const k = Math.min(coef.length, z.length);
      const terms = [];
      for (let i = 0; i < k; i++) terms.push(coef[i] * z[i]);
      raw.push([model.classes[j], py.float(model.intercept[j]) + py.sum(terms)]);
    }
    const top = py.max(raw.map(([, s]) => s));
    const exp = raw.map(([c, s]) => [c, py.math.exp(s - top)]);
    const total = orElse(py.sum(exp.map(([, v]) => v)), 1.0);
    const probs = {};
    for (const [c, v] of exp) probs[c] = v / total;
    const best = py.max(Object.keys(probs), (c) => probs[c]);
    return [best, probs[best], probs];
  } catch (e) {
    if (e instanceof py.KeyError || e instanceof py.ValueError || e instanceof py.TypeError_ || e instanceof TypeError) return null;
    throw e;
  }
}

/**
 * Classifies the chart family based on Sunny internals + features.
 *
 * sunny_result: output from sunny_analyze() — sr, jack_ratio, jbar_max, pbar_max, etc.
 * features: extracted features — chord density, jack_density, stream_purity, density_cv, ...
 * domain_info: output from validate_domain() — bpm, drain_time_s, etc. (optional)
 *
 * fitted: answer with the fitted model when its file is present (3.3's default).
 * Returns { family, confidence, scores, subtype, subtype_confidence, subtype_scores, reason }.
 */
export function classify_family(sunny_result, features, domain_info = null, fitted = true) {
  const profiles_cfg = _load_family_profiles();
  const get_s = (k, d = 0.0) => py.float(orElse(py.get(sunny_result, k, d), d));
  const get_f = (k, d = 0.0) => py.float(orElse(py.get(features, k, d), d));
  const get_d = (k, d = 0.0) => py.float(orElse(py.get(orElse(domain_info, {}), k, d), d));

  const bpm = get_d('bpm', get_f('bpm', 0.0));
  const drain_s = get_d('drain_time_s', get_f('duration_s', 0.0));

  const jack_ratio = get_s('jack_ratio'); // eslint-disable-line no-unused-vars
  const jbar_max = get_s('jbar_max');
  const pbar_max = get_s('pbar_max');
  const xbar_max = get_s('xbar_max');
  const abar_mean = get_s('abar_mean'); // eslint-disable-line no-unused-vars
  const d93 = get_s('d93');
  const d83 = get_s('d83');
  const d_weighted_mean = get_s('d_weighted_mean'); // eslint-disable-line no-unused-vars
  const sr = get_s('sr'); // eslint-disable-line no-unused-vars

  const bar_total = jbar_max + pbar_max + 1.0;
  const jack_dom = py.div(jbar_max, bar_total);
  const stream_dom = py.div(pbar_max, bar_total);
  const tech_dom = (xbar_max + bar_total) > 0 ? xbar_max / (xbar_max + bar_total) : 0.0;
  const peak_ratio = d83 > 0.1 ? d93 / pymax(d83, 0.01) : 1.0;

  const stream_purity = get_f('stream_purity');
  const jack_ratio_broad = get_f('jack_ratio', 0.0);
  const jack_density = get_f('jack_density', jack_ratio_broad);
  const vibro_density = get_f('vibro_density', get_f('vibro_ratio', 0.0));
  const density_cv = pymin(2.0, get_f('density_cv'));
  const transition_var = get_f('transition_var');
  const jump_ratio = get_f('jump_ratio');
  const hand_ratio = get_f('hand_ratio');
  const quad_ratio = get_f('quad_ratio');
  const row_size_entropy = get_f('row_size_entropy', 0.0); // eslint-disable-line no-unused-vars
  const dt_jerk = get_f('dt_jerk', 0.0); // eslint-disable-line no-unused-vars

  const fitted_model = fitted ? _fitted_family(features) : null;
  if (fitted_model !== null) {
    const [family_fit, prob_fit, probs_fit] = fitted_model;
    let sub_info = null;
    if (family_fit === 'tech') {
      sub_info = _classify_tech_subtype(features, sunny_result, profiles_cfg);
    } else if (family_fit === 'stamina' && py.get(probs_fit, 'tech', 0.0) >= 0.25) {
      sub_info = _classify_tech_subtype(features, sunny_result, profiles_cfg);
    }
    const fit_scores = {};
    for (const [k, v] of Object.entries(probs_fit)) fit_scores[k] = py.round(v, 2);
    return {
      family: family_fit,
      confidence: py.round(prob_fit, 3),
      scores: fit_scores,
      subtype: py.truthy(sub_info) ? sub_info.subtype : 'generic',
      subtype_confidence: py.truthy(sub_info) ? sub_info.confidence : 0.0,
      subtype_scores: py.truthy(sub_info) ? sub_info.scores : {},
      reason: `fitted model: ${family_fit} (p=${py.format(prob_fit, '.2f')})`,
    };
  }

  const nps_p90 = get_f('nps_p90'); // eslint-disable-line no-unused-vars
  const nps_sustained = get_f('nps_sustained_top30');
  const nps_active_ratio = get_f('nps_active_ratio');
  const nps_active_cv = get_f('nps_active_cv');

  const chord_fraction = jump_ratio + hand_ratio + quad_ratio;
  const anchor_ratio = get_f('anchor_ratio', 0.0);
  const pattern_irregularity = get_f('pattern_irregularity', 0.0);
  const timing_irregularity = get_f('timing_irregularity', 0.0);

  const rep_margin = pymax(0.0, 0.83 - transition_var);
  const is_repetitive = pymin(1.0, rep_margin * 12.0);

  let jack_baseline;
  if (bpm > 0) {
    const quarter_ms = 60000.0 / bpm;
    jack_baseline = pymin(0.9, pymax(0.0, 1.0 - quarter_ms / 250.0));
  } else {
    jack_baseline = 0.3;
  }
  const jack_excess = pymax(0.0, jack_ratio_broad - jack_baseline);

  const bpm_signal = pymin(1.5, pymax(0.0, bpm - 140.0) / 80.0);

  const jack_score = (
    is_repetitive * 50.0
    + jack_density * 45.0
    + chord_fraction * 20.0
    + jack_excess * 15.0
    + vibro_density * 20.0
    + anchor_ratio * 15.0
    + jack_dom * 10.0
  );

  const stream_score = (
    stream_purity * 45.0
    + pymax(0.0, 1.0 - chord_fraction * 3.0) * 15.0
    - chord_fraction * 12.0
    + stream_dom * 20.0
    + pymax(0.0, 1.0 - density_cv) * 15.0
    + pymax(0.0, 0.5 - jack_density) * 10.0
  );

  const tech_score = (
    density_cv * 55.0
    + pattern_irregularity * 25.0
    + nps_active_cv * 20.0
    + tech_dom * 20.0
    + transition_var * 12.0
    + chord_fraction * 8.0
  );

  const speed_raw = (
    bpm_signal * 42.0
    + stream_purity * 22.0
    + pymax(0.0, 1.0 - density_cv) * 10.0
    + pymax(0.0, peak_ratio - 1.02) * 12.0
  );
  const speed_chord_gate = pymax(0.25, 1.0 - chord_fraction * 1.8);
  const speed_regularity = pymax(0.5, 1.0 - pymax(0.0, density_cv - 0.3) * 2.5);
  const speed_score = speed_raw * speed_chord_gate * speed_regularity;

  const drain_gate = pymax(0.0, drain_s - 60.0) / 120.0;
  const short_penalty = pymax(0.0, 1.0 - drain_s / 90.0);
  const chord_req = pymin(1.0, pymax(0.0, chord_fraction - 0.15) / 0.2);
  const stamina_raw = (
    drain_gate * 28.0
    + chord_fraction * 25.0
    - stream_purity * 20.0
    + nps_active_ratio * 12.0
    + pymax(0.0, 1.0 - density_cv) * 8.0
    + nps_sustained * 0.3
    + pymin(1.0, drain_s / 150.0) * 12.0
  );
  let stamina_score = stamina_raw * chord_req * pymax(0.4, 1.0 - short_penalty * 0.5);

  if (is_repetitive > 0.15) {
    stamina_score *= pymax(0.3, 1.0 - is_repetitive * 0.7);
  }

  const scores = {
    stream: stream_score,
    jack: jack_score,
    tech: tech_score,
    speed: speed_score,
    stamina: stamina_score,
  };

  const ranked = py.sortedBy(Object.entries(scores), (kv) => kv[1], true);
  const top_family = ranked[0][0];
  const top_score = ranked[0][1];
  const second_score = ranked.length > 1 ? ranked[1][1] : 0.0;

  const gap = top_score - second_score;
  const total = py.sum(ranked.map(([, s]) => s));
  let dominance; // eslint-disable-line no-unused-vars
  if (total > 0) dominance = top_score / total;
  else dominance = 0.0;

  let confidence = pymin(1.0, gap / pymax(total * 0.1, 1.0));
  let family;
  if (confidence < 0.15) {
    family = 'hybrid';
    confidence = pymax(0.1, confidence);
  } else {
    family = top_family;
  }

  if ((family === 'hybrid' || family === 'stream') && stream_purity < 0.75) {
    const tech_s = py.get(scores, 'tech', 0);
    const stream_s = py.get(scores, 'stream', 0);
    if (tech_s > 0 && stream_s > 0 && tech_s / stream_s > 0.75) {
      family = 'tech';
      confidence = pymax(confidence, 0.3);
    }
  }

  if (family === 'stream' && bpm >= 155 && stream_purity > 0.7 && chord_fraction < 0.3) {
    const speed_s = py.get(scores, 'speed', 0);
    const stream_s = py.get(scores, 'stream', 0);
    if (speed_s > 0 && stream_s > 0 && speed_s / stream_s > 0.35) {
      family = 'speed';
      confidence = pymax(confidence, 0.25);
    }
  }

  const total_notes_eff = py.float(orElse(py.get(sunny_result, 'total_notes_eff', 0), 0));
  if (family === 'jack' && total_notes_eff > 15000) {
    family = py.get(scores, 'stamina', 0) > py.get(scores, 'tech', 0) ? 'stamina' : 'hybrid';
    confidence = pymin(confidence, 0.5);
  }

  if ((family === 'stream' || family === 'tech') && drain_s > 120 && chord_fraction > 0.25) {
    const stamina_s = py.get(scores, 'stamina', 0);
    const stream_s = py.get(scores, 'stream', 0);
    const tech_s = py.get(scores, 'tech', 0);
    if (stamina_s > 0 && stamina_s > pymax(stream_s, tech_s) * 0.85) {
      family = 'stamina';
      confidence = pymax(confidence, 0.35);
    }
  }

  if (!(family === 'tech' || family === 'jack') && timing_irregularity > 0.4
      && jack_density > 0.08 && chord_fraction > 0.15 && chord_fraction < 0.55
      && stream_purity > 0.4 && stream_purity < 0.85) {
    const tech_s = py.get(scores, 'tech', 0);
    const winner_s = py.get(scores, family, 0);
    if (tech_s > 0 && winner_s > 0 && tech_s > winner_s * 0.75) {
      family = 'tech';
      confidence = pymax(confidence, 0.35);
    }
  }

  let subtype_info = null;
  if (family === 'tech') {
    subtype_info = _classify_tech_subtype(features, sunny_result, profiles_cfg);
  } else if (family === 'hybrid' && tech_score >= top_score * 0.85) {
    subtype_info = _classify_tech_subtype(features, sunny_result, profiles_cfg);
  }

  const subtype_label = subtype_info !== null ? subtype_info.subtype : 'generic';
  const reason = (
    `${family} (score=${py.format(top_score, '.1f')}, gap=${py.format(gap, '.1f')}, `
    + `jack_ratio=${py.format(jack_ratio_broad, '.2f')}, jack_density=${py.format(jack_density, '.2f')}, `
    + `stream_purity=${py.format(stream_purity, '.2f')}, `
    + `density_cv=${py.format(density_cv, '.2f')}, bpm=${py.format(bpm, '.0f')}, `
    + `drain=${py.format(drain_s, '.0f')}s, subtype=${subtype_label})`
  );

  const rounded_scores = {};
  for (const [k, v] of Object.entries(scores)) rounded_scores[k] = py.round(v, 2);
  return {
    family,
    confidence: py.round(confidence, 3),
    scores: rounded_scores,
    subtype: subtype_label,
    subtype_confidence: subtype_info !== null ? subtype_info.confidence : 0.0,
    subtype_scores: subtype_info !== null ? subtype_info.scores : {},
    reason,
  };
}
