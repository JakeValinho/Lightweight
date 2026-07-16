// Server-side twin of src/lib/schedule.ts — schedules follow-up sends at a
// random time inside the campaign's window, in the recipient's timezone.

function tzOffset(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    parts.hour === "24" ? 0 : Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - date.getTime();
}

function zonedTimeToUtc(y: number, m: number, d: number, minutes: number, timeZone: string): Date {
  const utcGuess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const offset1 = tzOffset(new Date(utcGuess), timeZone);
  let ts = utcGuess - offset1;
  const offset2 = tzOffset(new Date(ts), timeZone);
  if (offset2 !== offset1) ts = utcGuess - offset2;
  return new Date(ts);
}

/**
 * ISO instant for "`daysFromNow` days from now, at a random minute inside
 * the window, wall-clock in `timeZone`". Bad timezone → UTC fallback.
 */
export function scheduleFollowUp(
  daysFromNow: number,
  windowStart: number,
  windowEnd: number,
  timeZone: string | null,
): string {
  const minutes =
    windowStart + Math.floor(Math.random() * Math.max(1, windowEnd - windowStart + 1));
  const target = new Date(Date.now() + Math.max(1, daysFromNow) * 86400000);
  const tz = timeZone || "UTC";
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = Object.fromEntries(dtf.formatToParts(target).map((p) => [p.type, p.value]));
    return zonedTimeToUtc(
      Number(parts.year),
      Number(parts.month),
      Number(parts.day),
      minutes,
      tz,
    ).toISOString();
  } catch {
    const fallback = new Date(target);
    fallback.setUTCHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return fallback.toISOString();
  }
}
