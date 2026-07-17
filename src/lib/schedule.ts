// Send scheduling: random times inside a window, in a chosen IANA timezone.
// Recipient timezones are inferred from their city (same geocoder that
// powers the map) — no manual timezone entry, ever.
import { fetchAll } from "./fetchAll";
import { supabase } from "./supabase";
import { normalizeCityKey } from "./geocode";
import type { CityLocation, Contact } from "./types";

/** Offset of `timeZone` from UTC at the given instant, in ms. */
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

/** UTC instant for wall-clock time (y, m 1-12, d, minutes-from-midnight) in tz. */
export function zonedTimeToUtc(
  y: number,
  m: number,
  d: number,
  minutes: number,
  timeZone: string,
): Date {
  const utcGuess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const offset1 = tzOffset(new Date(utcGuess), timeZone);
  let ts = utcGuess - offset1;
  const offset2 = tzOffset(new Date(ts), timeZone);
  if (offset2 !== offset1) ts = utcGuess - offset2; // DST boundary second pass
  return new Date(ts);
}

export function randomMinuteIn(windowStart: number, windowEnd: number): number {
  const span = Math.max(1, windowEnd - windowStart + 1);
  return windowStart + Math.floor(Math.random() * span);
}

/**
 * The UTC instant for "day `dayOffset` after startDate, at a random time in
 * the window, in `timeZone`". Null/invalid timezone → the browser's local tz.
 */
export function scheduleInstant(
  startDate: Date,
  dayOffset: number,
  windowStart: number,
  windowEnd: number,
  timeZone: string | null,
): string {
  const minutes = randomMinuteIn(windowStart, windowEnd);
  const day = new Date(startDate.getTime() + dayOffset * 86400000);
  const y = day.getFullYear();
  const m = day.getMonth() + 1;
  const d = day.getDate();
  if (timeZone) {
    try {
      return zonedTimeToUtc(y, m, d, minutes, timeZone).toISOString();
    } catch {
      // unknown IANA name — fall through to local time
    }
  }
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).toISOString();
}

export function myTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function minutesToLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const ampm = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

/**
 * contact_id → IANA timezone (or null = use the sender's).
 * Uses cached city timezones; for cities geocoded before timezones were
 * captured, fills the gap via a lat/lon lookup and caches it back.
 */
export async function resolveContactTimezones(
  contacts: Contact[],
): Promise<Map<string, string | null>> {
  const data = await fetchAll<CityLocation>("city_locations", "*", { order: "city" });
  const locations = new Map(data.map((l) => [l.city, l] as [string, CityLocation]));

  const tzByCity = new Map<string, string | null>();
  const result = new Map<string, string | null>();

  for (const c of contacts) {
    if (!c.city) {
      result.set(c.id, null);
      continue;
    }
    const key = normalizeCityKey(c.city);
    if (!tzByCity.has(key)) {
      const loc = locations.get(key);
      let tz: string | null = loc?.timezone ?? null;
      if (!tz && loc && loc.latitude != null && loc.longitude != null) {
        // backfill: lat/lon → timezone, then cache on the row
        try {
          const res = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&timezone=auto&forecast_days=1`,
          );
          if (res.ok) {
            const json = await res.json();
            tz = (json.timezone as string) ?? null;
            if (tz) {
              await supabase
                .from("city_locations")
                .update({ timezone: tz })
                .eq("id", loc.id);
            }
          }
        } catch {
          // offline / rate-limited — sender's timezone is a fine fallback
        }
      }
      tzByCity.set(key, tz);
    }
    result.set(c.id, tzByCity.get(key) ?? null);
  }
  return result;
}
