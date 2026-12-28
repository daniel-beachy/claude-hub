import { type ReactNode, useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { ChartIcon, ImportIcon, LoopIcon, MoonIcon, SearchIcon, SetupIcon, SunIcon } from "./icons.tsx";

const NAV = [
  { to: "/", label: "Search", icon: SearchIcon },
  { to: "/loops", label: "Loops", icon: LoopIcon },
  { to: "/insights", label: "Insights", icon: ChartIcon },
  { to: "/imports", label: "Imports", icon: ImportIcon },
  { to: "/setup", label: "Setup", icon: SetupIcon },
];

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("ch-theme", theme);
    } catch {
      // Private browsing: the choice just lasts for this visit.
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

export function Shell({ children }: { children: ReactNode }) {
  const [theme, toggleTheme] = useTheme();
  const other = theme === "dark" ? "Light mode" : "Dark mode";
  const ThemeIcon = theme === "dark" ? SunIcon : MoonIcon;
  return (
    <div className="min-h-dvh md:pl-52">
      <a href="#main" className="btn sr-only z-50 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <aside className="fixed inset-y-0 left-0 hidden w-52 flex-col border-r border-line bg-panel md:flex">
        <div className="px-5 pt-6 pb-5">
          <Link to="/" className="font-serif text-[19px] leading-none tracking-tight">
            Claude Hub
          </Link>
          <div className="mt-1.5 text-xs text-faint">Your past chats</div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-2.5" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] ${
                  isActive ? "bg-accent-wash font-medium text-accent" : "text-muted hover:bg-raised hover:text-ink"
                }`
              }
            >
              <Icon />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-2.5">
          <button type="button" onClick={toggleTheme} className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-muted hover:bg-raised hover:text-ink">
            <ThemeIcon />
            {other}
          </button>
        </div>
      </aside>

      <header className="flex items-center justify-between border-b border-line bg-panel py-1 pr-1.5 pl-4 md:hidden">
        <Link to="/" className="font-serif text-[17px] tracking-tight">
          Claude Hub
        </Link>
        <button type="button" onClick={toggleTheme} className="grid h-11 w-11 place-items-center rounded-md text-muted" aria-label={other}>
          <ThemeIcon />
        </button>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto max-w-[860px] px-4 pt-5 pb-28 outline-none md:px-8 md:pt-8 md:pb-16">
        {children}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 pt-2 pb-1.5 text-[11px] ${isActive ? "text-accent" : "text-muted"}`}
          >
            <Icon />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** Name the browser tab after the page. */
export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · Claude Hub` : "Claude Hub";
  }, [title]);
}

export function PageHeader({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="font-serif text-[26px] leading-tight tracking-tight">{title}</h1>
      {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
    </div>
  );
}

export function ErrorNote({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-alert bg-alert-wash px-3 py-2 text-[13px]">
      {error.message}
      {retry && (
        <button type="button" className="btn" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Shown only if loading takes a moment, so quick pages don't flicker. */
export function Loading({ what }: { what: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 250);
    return () => clearTimeout(t);
  }, []);
  return (
    <p role="status" className="py-8 text-center text-[13px] text-muted">
      {show ? `Loading ${what}…` : "\u00a0"}
    </p>
  );
}

export function NotFound() {
  useTitle("Not found");
  return (
    <>
      <PageHeader title="Nothing here" />
      <p className="text-muted">
        That page doesn't exist.{" "}
        <Link to="/" className="link">
          Search your chats
        </Link>
      </p>
    </>
  );
}
