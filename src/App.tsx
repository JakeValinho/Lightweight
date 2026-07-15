import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { isSupabaseConfigured } from "./lib/supabase";
import Layout from "./components/Layout";
import Landing from "./pages/Landing";
import Dashboard from "./pages/Dashboard";
import Contacts from "./pages/Contacts";
import ContactDetail from "./pages/ContactDetail";
import BinsGroups from "./pages/BinsGroups";
import Campaigns from "./pages/Campaigns";
import CampaignDetail from "./pages/CampaignDetail";
import ProfilePage from "./pages/ProfilePage";
import SettingsPage from "./pages/SettingsPage";
import { Spinner } from "./components/ui";

// Leaflet is only needed on the map — keep it out of the main bundle.
const MapPage = lazy(() => import("./pages/MapPage"));

function Routed() {
  const { session, loading } = useAuth();

  if (loading) return <Spinner label="Loading…" />;
  if (!session) return <Landing />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="/contacts" element={<Contacts />} />
        <Route path="/contacts/:id" element={<ContactDetail />} />
        <Route
          path="/map"
          element={
            <Suspense fallback={<Spinner label="Loading map…" />}>
              <MapPage />
            </Suspense>
          }
        />
        <Route path="/bins" element={<BinsGroups />} />
        <Route path="/campaigns" element={<Campaigns />} />
        <Route path="/campaigns/:id" element={<CampaignDetail />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** Shown instead of a blank screen when .env hasn't been filled in yet. */
function SetupNotice() {
  return (
    <div className="flex h-full items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-lg rounded-xl bg-white p-8 shadow-2xl">
        <h1 className="text-lg font-bold text-slate-900">Almost there — connect Supabase</h1>
        <p className="mt-2 text-sm text-slate-500">
          The app doesn't know which Supabase project to talk to yet. Three steps:
        </p>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm text-slate-700">
          <li>
            Copy <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.env.example</code>{" "}
            to <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.env</code> in the
            project root.
          </li>
          <li>
            Fill in both values from your Supabase dashboard (
            <span className="font-medium">Project Settings → API</span>):
            <pre className="mt-2 overflow-x-auto rounded-md bg-slate-900 p-3 text-xs text-slate-100">
              {`VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOi...`}
            </pre>
          </li>
          <li>
            Restart the dev server (
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">npm run dev</code>) —
            Vite only reads .env on startup.
          </li>
        </ol>
        <p className="mt-4 text-xs text-slate-400">
          Full setup (database, Google sign-in, edge functions) is in the README.
        </p>
      </div>
    </div>
  );
}

export default function App() {
  if (!isSupabaseConfigured) return <SetupNotice />;

  return (
    <AuthProvider>
      <BrowserRouter>
        <Routed />
      </BrowserRouter>
    </AuthProvider>
  );
}
