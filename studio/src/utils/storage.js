// Remembers each athlete's best-run reference and trial history in this browser (localStorage).
const key = (name) => `kimbia.training.${(name || 'athlete').trim().toLowerCase()}`;

export function loadTraining(name) {
  try {
    const raw = localStorage.getItem(key(name));
    if (raw) {
      const parsed = JSON.parse(raw);
      return { reference: parsed.reference || null, trials: parsed.trials || [] };
    }
  } catch {
    /* ignore */
  }
  return { reference: null, trials: [] };
}

export function saveTraining(name, data) {
  try {
    localStorage.setItem(key(name), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
