import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

import { Judges } from "./Judges";
import { Home, PayPage, PrintPage, RegistryPage } from "./pages";
import { PINNED_AUTHORITY, PINNED_REGISTRY } from "./placard";
import { Seal, useBlockHeight } from "./visuals";

export const ROUTES = [
  { path: "/", label: "Overview" },
  { path: "/pay", label: "Verify & pay" },
  { path: "/registry", label: "Registry" },
  { path: "/print", label: "Print a code" },
  { path: "/proof", label: "Proof" },
] as const;
export type Path = (typeof ROUTES)[number]["path"];

const LEGACY: Record<string, Path> = { "#pay": "/pay", "#print": "/print", "#judges": "/proof" };

/** Routes live in the hash; a bare path such as /proof (typed by hand) maps to the same page. */
function currentPath(): Path {
  const hash = location.hash.split("?")[0].toLowerCase();
  const legacy = LEGACY[hash] ?? (hash ? undefined : LEGACY[`#${location.pathname.replace(/^\//, "").toLowerCase()}`]);
  if (legacy) return legacy;
  const p = hash.replace(/^#/, "") || location.pathname.toLowerCase().replace(/\/$/, "") || "/";
  return (ROUTES.find((r) => r.path === p)?.path ?? "/") as Path;
}

export function App(): JSX.Element {
  const [path, setPath] = useState<Path>(currentPath);
  const height = useBlockHeight();

  useEffect(() => {
    const onHash = () => setPath(currentPath());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="shell">
      <header className="topbar">
        <a className="wordmark" href="#/">
          <Seal size={30} />
          Placard
        </a>
        <nav className="tabs" aria-label="Pages">
          {ROUTES.map((r) => (
            <a key={r.path} href={`#${r.path}`} className={path === r.path ? "on" : undefined} aria-current={path === r.path ? "page" : undefined}>
              {r.label}
            </a>
          ))}
        </nav>
        <a className="live-pill" href="https://explore.qore.network/blocks?network=testnet" target="_blank" rel="noreferrer">
          <span className="live-dot" />
          diana {height === null ? "connecting…" : `#${height.toLocaleString("en-US")}`}
        </a>
      </header>

      <AnimatePresence mode="wait" onExitComplete={() => window.scrollTo({ top: 0, behavior: "instant" })}>
        <motion.main
          key={path}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.35, ease: [0.2, 0.7, 0.2, 1] }}
        >
          {path === "/" && <Home height={height} />}
          {path === "/pay" && <PayPage />}
          {path === "/registry" && <RegistryPage />}
          {path === "/print" && <PrintPage />}
          {path === "/proof" && <Judges />}
        </motion.main>
      </AnimatePresence>

      <footer>
        <span>
          Placard runs on QoreChain testnet (diana). Registry <code>{PINNED_REGISTRY}</code>
        </span>
        <span>
          City <code>{PINNED_AUTHORITY}</code>
        </span>
        <div className="builder">
          <span>
            Built by <b>cassxbt</b>
          </span>
          <a href="https://x.com/cassxbt" target="_blank" rel="noopener noreferrer" aria-label="cassxbt on X">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
            @cassxbt
          </a>
          <a href="https://github.com/Cassxbt" target="_blank" rel="noopener noreferrer" aria-label="Cassxbt on GitHub">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
            </svg>
            Cassxbt
          </a>
        </div>
      </footer>
    </div>
  );
}
