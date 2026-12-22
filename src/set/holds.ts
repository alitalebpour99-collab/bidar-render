// The silent holds give way when a take runs long (22 Dec 2026). A film is its narration, its holds and its close; the
// Gemini narrator reads slower than Shahram and may be sped up less, so «مرز ایران» came out 0.3 s over its 30 s and
// was refused, every time the same. The holds (a breath after a period's name) are shortened by what is over, evenly,
// each keeping HOLD_FLOOR. What still does not fit is refused before drawing, as before: the limits are the gate's.
export const HOLD_FLOOR = 0.5;

type B = { say: string; min?: number };

/** The beats with their inner silent holds shortened by `over` seconds in all, as far as HOLD_FLOOR allows. */
export function shorterHolds<T extends B>(beats: T[], over: number): T[] {
  if (over <= 0) return beats;
  const holds = beats.map((b, i) => (i > 0 && i < beats.length - 1 && !b.say.trim() ? Math.max(0, (b.min ?? 0) - HOLD_FLOOR) : 0));
  const room = holds.reduce((s, r) => s + r, 0);
  if (!room) return beats;
  const part = Math.min(1, over / room);
  return beats.map((b, i) => (holds[i] ? { ...b, min: (b.min ?? 0) - holds[i] * part } : b));
}
