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
      </footer>
    </div>
  );
}
