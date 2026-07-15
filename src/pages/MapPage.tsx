import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MapPin } from "lucide-react";
import { supabase } from "../lib/supabase";
import { normalizeCityKey, resolveCity } from "../lib/geocode";
import {
  contactName,
  type Bin,
  type CityLocation,
  type Contact,
  type ContactGroup,
  type Group,
} from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Button, PageHeader, Select, Spinner } from "../components/ui";
import ManageLocationsModal from "../components/ManageLocationsModal";

interface CityPoint {
  key: string;
  name: string;
  lat: number;
  lng: number;
  count: number;
  contacts: Contact[];
}

interface Cluster {
  lat: number;
  lng: number;
  count: number;
  cities: CityPoint[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function MapPage() {
  const { session } = useAuth();

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [bins, setBins] = useState<Bin[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [memberships, setMemberships] = useState<ContactGroup[]>([]);
  const [locations, setLocations] = useState<Map<string, CityLocation>>(new Map());
  const [loading, setLoading] = useState(true);
  const [geocoding, setGeocoding] = useState<{ done: number; total: number } | null>(null);

  const [company, setCompany] = useState("");
  const [binId, setBinId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [showManage, setShowManage] = useState(false);

  async function loadLocations() {
    const { data } = await supabase.from("city_locations").select("*");
    setLocations(new Map(((data as CityLocation[]) ?? []).map((l) => [l.city, l])));
  }

  useEffect(() => {
    Promise.all([
      supabase.from("contacts").select("*"),
      supabase.from("bins").select("*").order("created_at"),
      supabase.from("groups").select("*").order("created_at"),
      supabase.from("contact_groups").select("*"),
      supabase.from("city_locations").select("*"),
    ]).then(([c, b, g, m, l]) => {
      setContacts((c.data as Contact[]) ?? []);
      setBins((b.data as Bin[]) ?? []);
      setGroups((g.data as Group[]) ?? []);
      setMemberships((m.data as ContactGroup[]) ?? []);
      setLocations(new Map(((l.data as CityLocation[]) ?? []).map((r) => [r.city, r])));
      setLoading(false);
    });
  }, []);

  // Geocode any cities we haven't seen before. Runs once per new city,
  // results are cached in city_locations — so this is usually a no-op.
  useEffect(() => {
    if (loading || !session) return;
    const missing = new Map<string, { display: string; countryHint?: string }>();
    for (const c of contacts) {
      if (!c.city) continue;
      const key = normalizeCityKey(c.city);
      if (!key || locations.has(key) || missing.has(key)) continue;
      missing.set(key, { display: c.city.trim(), countryHint: c.country ?? undefined });
    }
    if (missing.size === 0) return;

    let cancelled = false;
    (async () => {
      setGeocoding({ done: 0, total: missing.size });
      const rows: Record<string, unknown>[] = [];
      let done = 0;
      for (const [key, info] of missing) {
        if (cancelled) return;
        try {
          const resolved = await resolveCity(info.display, info.countryHint);
          rows.push({ user_id: session.user.id, city: key, ...resolved });
        } catch {
          // transient network/geocoder error — this city retries next visit
        }
        done++;
        setGeocoding({ done, total: missing.size });
        await sleep(250); // stay polite to the free geocoder
      }
      if (rows.length > 0 && !cancelled) {
        await supabase.from("city_locations").upsert(rows, { onConflict: "user_id,city" });
        await loadLocations();
      }
      if (!cancelled) setGeocoding(null);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, contacts, locations, session]);

  const groupMembers = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const m of memberships) {
      if (!map.has(m.group_id)) map.set(m.group_id, new Set());
      map.get(m.group_id)!.add(m.contact_id);
    }
    return map;
  }, [memberships]);

  const companies = useMemo(
    () => [...new Set(contacts.map((c) => c.company).filter(Boolean))].sort() as string[],
    [contacts],
  );

  const filtered = useMemo(
    () =>
      contacts.filter((c) => {
        if (company && c.company !== company) return false;
        if (binId && c.bin_id !== binId) return false;
        if (groupId && !groupMembers.get(groupId)?.has(c.id)) return false;
        return true;
      }),
    [contacts, company, binId, groupId, groupMembers],
  );

  const cityPoints = useMemo(() => {
    const byKey = new Map<string, CityPoint>();
    for (const c of filtered) {
      if (!c.city) continue;
      const key = normalizeCityKey(c.city);
      const loc = locations.get(key);
      if (!loc || loc.status === "not_found" || loc.latitude == null || loc.longitude == null)
        continue;
      let p = byKey.get(key);
      if (!p) {
        p = {
          key,
          name: loc.resolved_name ?? c.city.trim(),
          lat: loc.latitude,
          lng: loc.longitude,
          count: 0,
          contacts: [],
        };
        byKey.set(key, p);
      }
      p.count++;
      p.contacts.push(c);
    }
    return [...byKey.values()];
  }, [filtered, locations]);

  const noCity = filtered.filter((c) => !c.city).length;
  const unmatched = useMemo(
    () =>
      filtered.filter((c) => {
        if (!c.city) return false;
        const loc = locations.get(normalizeCityKey(c.city));
        return !loc || loc.status === "not_found" || loc.latitude == null;
      }).length,
    [filtered, locations],
  );

  if (loading) return <Spinner label="Loading map…" />;

  return (
    <div>
      <PageHeader
        title="Map"
        subtitle="Where your network is — city bubbles split apart as you zoom in."
        actions={
          <Button variant="secondary" onClick={() => setShowManage(true)}>
            <MapPin className="h-4 w-4" /> Manage locations
          </Button>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select className="w-44" value={company} onChange={(e) => setCompany(e.target.value)}>
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Select className="w-40" value={binId} onChange={(e) => setBinId(e.target.value)}>
          <option value="">All bins</option>
          {bins.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select className="w-40" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">All groups</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </Select>

        {geocoding && (
          <span className="text-sm text-blue-700">
            Matching cities… {geocoding.done}/{geocoding.total}
          </span>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 shadow-sm">
        <MapContainer
          center={[30, 10]}
          zoom={2}
          minZoom={2}
          scrollWheelZoom
          className="z-0 h-[560px] w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
            url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
          />
          <FitToCities cities={cityPoints} />
          <Bubbles cities={cityPoints} />
        </MapContainer>
      </div>

      <p className="mt-2 text-sm text-slate-500">
        {cityPoints.reduce((s, p) => s + p.count, 0)} of {filtered.length} contacts on the map
        {noCity > 0 && <> · {noCity} have no city</>}
        {unmatched > 0 && (
          <>
            {" "}
            · {unmatched} in cities that couldn't be matched —{" "}
            <button
              className="font-medium text-blue-700 hover:underline"
              onClick={() => setShowManage(true)}
            >
              fix locations
            </button>
          </>
        )}
      </p>

      {showManage && session && (
        <ManageLocationsModal
          userId={session.user.id}
          contacts={contacts}
          locations={locations}
          onClose={() => setShowManage(false)}
          onUpdated={() => void loadLocations()}
        />
      )}
    </div>
  );
}

/* ── Map internals ─────────────────────────────────────────────── */

function FitToCities({ cities }: { cities: CityPoint[] }) {
  const map = useMap();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || cities.length === 0) return;
    fitted.current = true;
    if (cities.length === 1) {
      map.setView([cities[0].lat, cities[0].lng], 6);
    } else {
      map.fitBounds(L.latLngBounds(cities.map((c) => [c.lat, c.lng] as [number, number])), {
        padding: [40, 40],
        maxZoom: 8,
      });
    }
  }, [cities, map]);
  return null;
}

/** Web Mercator pixel projection — used to grid-cluster nearby cities per zoom. */
function project(lat: number, lng: number, zoom: number) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function clusterize(cities: CityPoint[], zoom: number, cellPx = 90): Cluster[] {
  const buckets = new Map<string, CityPoint[]>();
  for (const c of cities) {
    const { x, y } = project(c.lat, c.lng, zoom);
    const k = `${Math.floor(x / cellPx)}:${Math.floor(y / cellPx)}`;
    const bucket = buckets.get(k);
    if (bucket) bucket.push(c);
    else buckets.set(k, [c]);
  }
  return [...buckets.values()].map((group) => {
    const count = group.reduce((s, c) => s + c.count, 0);
    return {
      count,
      cities: group,
      lat: group.reduce((s, c) => s + c.lat * c.count, 0) / count,
      lng: group.reduce((s, c) => s + c.lng * c.count, 0) / count,
    };
  });
}

function bubbleIcon(count: number, multiCity: boolean) {
  const d = Math.min(54, 26 + Math.round(Math.sqrt(count) * 5));
  return L.divIcon({
    className: "",
    iconSize: [d, d],
    iconAnchor: [d / 2, d / 2],
    html: `<div style="width:${d}px;height:${d}px" class="flex items-center justify-center rounded-full ${
      multiCity ? "bg-blue-800" : "bg-blue-600"
    } border-2 border-white text-xs font-semibold text-white shadow-md">${count}</div>`,
  });
}

function Bubbles({ cities }: { cities: CityPoint[] }) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });

  const clusters = useMemo(() => clusterize(cities, zoom), [cities, zoom]);

  return (
    <>
      {clusters.map((cl) =>
        cl.cities.length === 1 ? (
          <CityMarker key={cl.cities[0].key} city={cl.cities[0]} />
        ) : (
          <Marker
            key={`cluster-${cl.cities.map((c) => c.key).join("|")}`}
            position={[cl.lat, cl.lng]}
            icon={bubbleIcon(cl.count, true)}
            eventHandlers={{
              click: () => map.flyTo([cl.lat, cl.lng], Math.min(zoom + 2, 11)),
            }}
          />
        ),
      )}
    </>
  );
}

function CityMarker({ city }: { city: CityPoint }) {
  const shown = city.contacts.slice(0, 10);
  return (
    <Marker position={[city.lat, city.lng]} icon={bubbleIcon(city.count, false)}>
      <Popup maxWidth={280}>
        <div className="min-w-52">
          <div className="text-sm font-semibold text-slate-800">{city.name}</div>
          <div className="mb-1.5 text-xs text-slate-500">
            {city.count} contact{city.count === 1 ? "" : "s"}
          </div>
          <ul className="max-h-44 space-y-1 overflow-y-auto">
            {shown.map((c) => (
              <li key={c.id} className="text-sm leading-tight">
                <Link to={`/contacts/${c.id}`} className="font-medium text-blue-700 hover:underline">
                  {contactName(c)}
                </Link>
                {(c.title || c.company) && (
                  <span className="text-xs text-slate-500">
                    {" "}
                    — {[c.title, c.company].filter(Boolean).join(", ")}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {city.count > shown.length && (
            <div className="mt-1 text-xs text-slate-400">+{city.count - shown.length} more</div>
          )}
        </div>
      </Popup>
    </Marker>
  );
}
