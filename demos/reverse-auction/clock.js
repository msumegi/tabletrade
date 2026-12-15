/**
 * One clock for the whole demo. Everything asks nowMs() instead of Date.now(),
 * so a later "fast-forward" control only has to change one number.
 * The offset is saved in state.lab.clockOffset (milliseconds, 0 = real time).
 */
let offset = 0;

export function setClockOffset(ms) {
  const n = Number(ms);
  offset = Number.isFinite(n) ? n : 0;
}

export function clockOffset() {
  return offset;
}

export function nowMs() {
  return Date.now() + offset;
}
