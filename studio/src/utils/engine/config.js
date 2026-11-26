// Ported from 1:159 Elite `analysis/config.py` so the desktop app uses the same
// thresholds, wording and traffic-light rules as the coach dashboard.
//
// Wording rule (non-negotiable): we flag "possible risk - coach should check".
// We never say "injury", "diagnosis" or "will get hurt".

export const APP_NAME = '1:159 Elite';
export const SLUG = 'elite159';

// ---------------------------------------------------------------------------
// Metric definitions
// key -> label / unit / which direction is worrying
// worse_high: true  -> values going UP are the concern
// worse_high: false -> values going DOWN are the concern
// worse_high: null  -> both directions are handled explicitly
// ---------------------------------------------------------------------------
export const METRICS = {
  cadence_spm: { label: 'Cadence', unit: 'steps/min', short: 'Cadence', worse_high: null, decimals: 0 },
  knee_angle_deg: { label: 'Knee angle at foot strike', unit: 'deg', short: 'Knee angle', worse_high: false, decimals: 0 },
  trunk_lean_deg: { label: 'Trunk forward lean', unit: 'deg', short: 'Trunk lean', worse_high: true, decimals: 1 },
  overstride_ratio: { label: 'Overstriding (foot ahead of hip / leg length)', unit: 'x leg length', short: 'Overstride', worse_high: true, decimals: 2 },
  asymmetry_pct: { label: 'Left-right step timing asymmetry', unit: '%', short: 'Asymmetry', worse_high: true, decimals: 1 },
  knee_asymmetry_deg: { label: 'Left-right knee angle difference', unit: 'deg', short: 'Knee L/R diff', worse_high: true, decimals: 1 },
  vertical_oscillation_pct: { label: 'Vertical oscillation (of body height)', unit: '%', short: 'Bounce', worse_high: true, decimals: 1 },
};

// Order used in charts and tables.
export const METRIC_ORDER = [
  'cadence_spm',
  'knee_angle_deg',
  'trunk_lean_deg',
  'overstride_ratio',
  'asymmetry_pct',
  'knee_asymmetry_deg',
  'vertical_oscillation_pct',
];

// ---------------------------------------------------------------------------
// Absolute "watch list" thresholds (used before the athlete has a baseline).
// Broad ranges, not targets: runners vary a lot in style.
// ---------------------------------------------------------------------------
export const ABSOLUTE = {
  cadence_low_spm: 160,
  knee_angle_low_deg: 150,
  trunk_lean_high_deg: 14,
  trunk_lean_low_deg: 1,
  overstride_high: 0.25,
  asymmetry_high_pct: 8,
  knee_asymmetry_high_deg: 8,
  vertical_oscillation_high_pct: 9,
};

// ---------------------------------------------------------------------------
// Baseline comparison: how far a metric must move from the athlete's own
// baseline before it is called out. Absolute tolerances win over percentages.
// ---------------------------------------------------------------------------
export const BASELINE = {
  max_sessions: 6,
  amber_pct: 6,
  red_pct: 12,
  min_sessions: 2,
  absolute_deltas: {
    cadence_spm: { amber: 4, red: 8 },
    knee_angle_deg: { amber: 4, red: 8 },
    trunk_lean_deg: { amber: 2, red: 5 },
    overstride_ratio: { amber: 0.04, red: 0.09 },
    asymmetry_pct: { amber: 2.5, red: 5 },
    knee_asymmetry_deg: { amber: 3, red: 6 },
    vertical_oscillation_pct: { amber: 0.8, red: 2 },
  },
};

// ---------------------------------------------------------------------------
// Traffic light weights
// ---------------------------------------------------------------------------
export const STATUS = {
  amber_score: 2,
  red_score: 4,
  weights: {
    overstride_ratio: 1.5,
    asymmetry_pct: 1.5,
    knee_asymmetry_deg: 1.5,
    knee_angle_deg: 1.0,
    trunk_lean_deg: 1.0,
    cadence_spm: 0.5,
    vertical_oscillation_pct: 0.5,
  },
  points: { amber: 1, red: 2 },
  log_points: {
    pain: 3,
    sleep_low_hours: 6,
    sleep_low_points: 1,
    effort_high: 8,
    effort_high_points: 1,
    load_jump_pct: 30,
    load_jump_points: 1,
  },
  pain_with_form_drift_is_red: true,
};

// ---------------------------------------------------------------------------
// Coaching cues: rule based, plain English with a Swahili key tip.
// level: 'info' | 'watch' | 'risk'
// ---------------------------------------------------------------------------
export const CUES = {
  overstride: {
    text: 'Foot is landing ahead of the hip - possible overstriding. Coach should check landing position.',
    sw: 'Mguu unatua mbele ya kiuno - huenda anakanyaga kwa nguvu. Kocha achunguze mahali pa kutua.',
    level: 'risk',
  },
  knee_straight: {
    text: 'Knee is quite straight when the foot lands - higher loading through the leg. Coach should check.',
    sw: 'Goti linakuwa wima mno wakati mguu unatua - mzigo mkubwa kwenye mguu. Kocha achunguze.',
    level: 'watch',
  },
  trunk_high: {
    text: 'Upper body is leaning far forward - may be fatigue or reaching. Coach should check.',
    sw: 'Mwili unainama sana mbele - huenda ni uchovu. Kocha achunguze.',
    level: 'watch',
  },
  trunk_back: {
    text: 'Torso looks upright or slightly back - check posture as the run gets harder.',
    sw: 'Mwili umesimama au umeinama nyuma kidogo - kocha achunguze mkao.',
    level: 'info',
  },
  cadence_low: {
    text: 'Cadence is on the low side - longer, heavier steps. Coach should check.',
    sw: 'Hatua ni chache - hatua ndefu na nzito. Kocha achunguze.',
    level: 'watch',
  },
  asymmetry: {
    text: 'Left and right sides are moving differently - possible compensation. Coach should check.',
    sw: 'Kushoto na kulia zinatofautiana - huenda analia kwa upande mmoja. Kocha achunguze.',
    level: 'risk',
  },
  bounce_high: {
    text: 'Lots of vertical bounce - energy going up instead of forward. Coach should check.',
    sw: 'Anaruka juu sana - nguvu inapotea badala ya kwenda mbele. Kocha achunguze.',
    level: 'watch',
  },
  good: {
    text: "Form looks steady and close to this athlete's own baseline. Keep monitoring.",
    sw: 'Mkao ni mzuri na unafanana na kawaida yake. Endelea kufuatilia.',
    level: 'info',
  },
  no_baseline: {
    text: 'First session recorded - this becomes the starting point for comparison.',
    sw: 'Hii ni kikao cha kwanza - itakuwa kipimo cha kulinganisha.',
    level: 'info',
  },
};

// ---------------------------------------------------------------------------
// Training log options
// ---------------------------------------------------------------------------
export const SESSION_TYPES = ['easy', 'tempo', 'intervals', 'long run', 'rest'];
export const PAIN_AREAS = ['none', 'knee', 'shin', 'achilles', 'calf', 'foot', 'hip', 'hamstring', 'lower back', 'other'];

// ---------------------------------------------------------------------------
// Status colours / wording used everywhere
// ---------------------------------------------------------------------------
export const STATUS_COLORS = {
  GREEN: '#1f9d55',
  AMBER: '#e0a800',
  RED: '#d64545',
  UNKNOWN: '#8a8a8a',
};

// How to re-film when analysis is not usable - shown to the coach on error.
export const REFILM_TIPS = [
  'Film side-on (90 degrees to the runner), not from the front or back.',
  'Keep the whole body in frame - head to feet, for the whole clip.',
  'Hold the phone at hip height, about 3-4 m away, and keep it steady.',
  'Film 5-20 seconds of steady running (about 8-12 strides).',
  'Avoid people walking between the camera and the athlete.',
];
export const REFILM_TIPS_SW = [
  'Piga video kwa pembeni (digrii 90), si mbele wala nyuma.',
  'Hakikisha mwili wote unaonekana - kichwa hadi miguu.',
  'Shika simu kwa urefu wa kiuno, mita 3-4 mbali, na usisitue.',
  'Piga sekunde 5-20 za kukimbia kwa utulivu (hatua 8-12).',
  'Epuka watu wanaopita kati ya kamera na mwanariadha.',
];
