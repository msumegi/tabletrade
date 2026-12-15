/** Plain-language run length: minutes under an hour, hours rounded to 0.1, days from 48 hours. */
export function hoursText(h) {
  const hours = Number(h);
  if (!Number.isFinite(hours) || hours < 0) return "";
  if (hours >= 48) return `${Math.round(hours / 24)} days`;
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return `${minutes} min`;
  const rounded = Math.round(hours * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text} ${rounded === 1 ? "hour" : "hours"}`;
}
