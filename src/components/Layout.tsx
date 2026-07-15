import { NavLink, Outlet } from "react-router-dom";
import {
  Boxes,
  LayoutDashboard,
  Mail,
  MapPin,
  Network,
  Settings,
  UserCircle,
  Users,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";

const nav = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/contacts", label: "Contacts", icon: Users },
  { to: "/map", label: "Map", icon: MapPin },
  { to: "/bins", label: "Bins & Groups", icon: Boxes },
  { to: "/campaigns", label: "Campaigns", icon: Mail },
  { to: "/profile", label: "My Profile", icon: UserCircle },
  { to: "/settings", label: "Settings", icon: Settings },
];

export default function Layout() {
  const { session, signOut } = useAuth();
  const user = session?.user;
  const displayName =
    (user?.user_metadata?.full_name as string | undefined) ?? user?.email ?? "";

  return (
    <div className="flex h-full">
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-slate-900">
        <div className="flex items-center gap-2 px-4 py-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-600">
            <Network className="h-4.5 w-4.5 text-white" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold text-white">Lightweight</div>
            <div className="text-[11px] text-slate-400">Relationship Manager</div>
          </div>
        </div>

        <nav className="flex-1 space-y-0.5 px-2">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-blue-600 text-white"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`
              }
            >
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-slate-800 px-4 py-3">
          <div className="truncate text-xs font-medium text-slate-300">{displayName}</div>
          <button
            onClick={() => void signOut()}
            className="mt-1 text-xs text-slate-500 hover:text-slate-300"
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-6 py-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
