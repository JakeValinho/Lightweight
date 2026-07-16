// City-name geocoding via the keyless Open-Meteo geocoder, with
// population-based disambiguation ("Vancouver" → Vancouver BC, not
// Vancouver WA) that hints can override (contact country, or a
// "City, XX" suffix in the city field itself).
import type { CityLocation, GeoCandidate } from "./types";

export type ResolvedCity = Omit<CityLocation, "id" | "user_id" | "city" | "updated_at">;

export function normalizeCityKey(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

/** "Vancouver, WA" → base "Vancouver", regionHint "WA" */
export function splitCity(raw: string): { base: string; regionHint?: string } {
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) return { base: parts[0], regionHint: parts[1] };
  return { base: raw.trim() };
}

export async function fetchCandidates(query: string): Promise<GeoCandidate[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    query,
  )}&count=10&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Geocoding failed (${res.status})`);
  const data = await res.json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data.results ?? []) as any[]).map((r) => ({
    name: r.name as string,
    latitude: r.latitude as number,
    longitude: r.longitude as number,
    country: (r.country as string) ?? null,
    country_code: (r.country_code as string) ?? null,
    admin1: (r.admin1 as string) ?? null,
    population: (r.population as number) ?? null,
    timezone: (r.timezone as string) ?? null,
  }));
}

export function formatCandidate(c: GeoCandidate): string {
  return [c.name, c.admin1, c.country].filter(Boolean).join(", ");
}

/**
 * Biggest population wins, unless a hint (contact country, or the
 * region suffix typed after a comma) points at a specific candidate —
 * then the hint wins regardless of size.
 */
export function pickBest(
  candidates: GeoCandidate[],
  hints: { region?: string; country?: string },
): GeoCandidate | null {
  if (candidates.length === 0) return null;
  const norm = (s?: string | null) => (s ?? "").toLowerCase().trim();
  const region = norm(hints.region);
  const country = norm(hints.country);

  let best: GeoCandidate | null = null;
  let bestScore = -1;
  for (const c of candidates) {
    let score = c.population ?? 0;
    const admin1 = norm(c.admin1);
    const cname = norm(c.country);
    const ccode = norm(c.country_code);
    if (
      region &&
      (admin1 === region || admin1.startsWith(region) || ccode === region || cname === region)
    ) {
      score += 1e12;
    }
    if (
      country &&
      (cname === country || ccode === country || cname.includes(country) || country.includes(cname))
    ) {
      score += 1e12;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export async function resolveCity(rawCity: string, countryHint?: string): Promise<ResolvedCity> {
  const { base, regionHint } = splitCity(rawCity);

  // Try the full string first; if the geocoder finds nothing (common for
  // "City, ST" formats), retry with just the city part.
  let candidates = await fetchCandidates(rawCity.trim());
  if (candidates.length === 0 && base.toLowerCase() !== rawCity.trim().toLowerCase()) {
    candidates = await fetchCandidates(base);
  }

  const best = pickBest(candidates, { region: regionHint, country: countryHint });
  if (!best) {
    return {
      resolved_name: null,
      latitude: null,
      longitude: null,
      country: null,
      admin1: null,
      population: null,
      timezone: null,
      status: "not_found",
      candidates: [],
    };
  }
  return {
    resolved_name: formatCandidate(best),
    latitude: best.latitude,
    longitude: best.longitude,
    country: best.country,
    admin1: best.admin1,
    population: best.population,
    timezone: best.timezone,
    status: "resolved",
    candidates: candidates.slice(0, 6),
  };
}
