import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";

import { Judges } from "./Judges";
import { ATTACKER_QOR, PINNED_AUTHORITY, PINNED_REGISTRY, explorerTx, parseScan, placardCode, verify, type Verdict } from "./placard";
import { confirm, connect, formatQor, pay, parseUqor, type Confirmation } from "./qorex";

const VIEWS = ["pay", "print", "judges"] as const;
type View = (typeof VIEWS)[number];
const viewFromHash = (): View => {
  const v = location.hash.slice(1).toLowerCase();
  return (VIEWS as readonly string[]).includes(v) ? (v as View) : "pay";
};

const SAMPLES = [
  { label: "City sticker", code: placardCode("lot-b.meter-7") },
  { label: "Scammer's sticker: bare address", code: ATTACKER_QOR },
  { label: "Scammer's own registry", code: "placard:v1:0x000000000000000000000000000000000000dead:lot-b.meter-7" },
  { label: "Revoked terminal", code: placardCode("lot-a.meter-12") },
];

export function App(): JSX.Element {
  const [view, setView] = useState<View>(viewFromHash);
  useEffect(() => {
    history.replaceState(null, "", `#${view}`);
  }, [view]);
  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <main>
      <header>
        <h1>Placard</h1>
        <p className="lede">Scan a payment code and know the city stands behind who it pays.</p>
        <nav>
          {VIEWS.map((v) => (
            <button key={v} className={view === v ? "tab on" : "tab"} onClick={() => setView(v)}>
              {v === "pay" ? "Pay" : v === "print" ? "Print a code" : "Judges"}
            </button>
          ))}
        </nav>
      </header>
      {view === "pay" && <Pay />}
      {view === "print" && <Print />}
      {view === "judges" && <Judges />}
      <footer>
        Registry <code>{PINNED_REGISTRY}</code> on QoreChain testnet (diana). Authority <code>{PINNED_AUTHORITY}</code>.
      </footer>
    </main>
  );
}

function Pay(): JSX.Element {
  const [code, setCode] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const request = useRef(0);
  const onScan = useCallback((scanned: string) => {
    setScanning(false);
    void check(scanned);
  }, []);

  async function check(raw: string): Promise<void> {
    const id = ++request.current;
    setCode(raw);
    setVerdict(null);
    setBusy(true);
    try {
      const result = await verify(parseScan(raw));
      if (id === request.current) setVerdict(result);
    } catch (e) {
      if (id === request.current) setVerdict({ ok: false, reason: "Could not reach the registry.", detail: String(e) });
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  return (
    <section>
      <label htmlFor="code">Scanned code</label>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) void check(code);
        }}
      >
        <input id="code" value={code} placeholder="placard:v1:0x…:lot-b.meter-7" onChange={(e) => setCode(e.target.value)} />
        <button type="submit" disabled={busy || !code.trim()}>
          Check
        </button>
        {"BarcodeDetector" in window && (
          <button type="button" className="ghost" onClick={() => setScanning(!scanning)}>
            {scanning ? "Close camera" : "Scan"}
          </button>
        )}
      </form>
      {scanning && <Scanner onCode={onScan} />}
      <div className="samples">
        {SAMPLES.map((s) => (
          <button key={s.label} className="sample" onClick={() => check(s.code)}>
            {s.label}
          </button>
        ))}
      </div>
      {busy && <p className="muted">Reading the city's registry on chain…</p>}
      {verdict && (verdict.ok ? <Endorsed key={code} verdict={verdict} code={code} /> : <Refused verdict={verdict} />)}
    </section>
  );
}

function Refused({ verdict }: { verdict: Extract<Verdict, { ok: false }> }): JSX.Element {
  return (
    <div className="card red" role="alert">
      <strong>Do not pay.</strong> {verdict.reason}
      {verdict.detail && <p className="detail">{verdict.detail}</p>}
      <p className="muted">Nothing was sent.</p>
    </div>
  );
}

function Endorsed({ verdict, code }: { verdict: Extract<Verdict, { ok: true }>; code: string }): JSX.Element {
  const [amount, setAmount] = useState("0.5");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Confirmation | null>(null);
  const uqor = parseUqor(amount);

  async function send(): Promise<void> {
    if (sending || uqor === null) return;
    setSending(true);
    setReceipt(null);
    setTxHash(null);
    try {
      setStatus("Re-checking the registry…");
      const fresh = await verify(parseScan(code));
      if (!fresh.ok || fresh.payeeQor !== verdict.payeeQor) {
        throw new Error("The city's registry changed since you scanned. Scan again; nothing was sent.");
      }
      setStatus("Waiting for QoreX…");
      const from = await connect();
      const res = await pay(from, verdict.payeeQor, uqor, `placard:${verdict.merchantId}`);
      setTxHash(res.txHash);
      if (res.code !== 0) throw new Error(`The chain refused the transfer (code ${res.code}).`);
      setStatus("Sent. Reading it back from the chain…");
      for (let i = 0; i < 20; i++) {
        const seen = await confirm(res.txHash, from, verdict.payeeQor, uqor);
        if (seen) {
          setReceipt(seen);
          setStatus(null);
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      setStatus("Not visible on chain yet. Use the explorer link to check.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="card green">
      <strong>Endorsed by the city.</strong> Checked on chain just now.
      <dl>
        <dt>Terminal</dt>
        <dd>{verdict.label}</dd>
        <dt>Pays</dt>
        <dd>
          <code>{verdict.payeeQor}</code>
        </dd>
        <dt>Endorsed until</dt>
        <dd>{verdict.expiry.toISOString().slice(0, 10)} (UTC)</dd>
      </dl>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input aria-label="Amount in QOR" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        <span className="unit">QOR</span>
        <button type="submit" disabled={sending || uqor === null}>
          {sending ? "Paying…" : "Pay with QoreX"}
        </button>
      </form>
      {uqor === null && <p className="bad">Enter an amount like 0.5 (up to 6 decimals).</p>}
      {status && <p className="muted">{status}</p>}
      {txHash && (
        <p className="muted">
          Transaction{" "}
          <a href={explorerTx(txHash)} target="_blank" rel="noreferrer">
            <code>{txHash.slice(0, 12)}…</code>
          </a>
        </p>
      )}
      {receipt && (
        <p className={receipt.hybrid ? "ok" : "bad"}>
          {formatQor(uqor ?? 0n)} received by the endorsed payee at block {receipt.height}.{" "}
          {receipt.hybrid
            ? "The chain verified its secp256k1 and ML-DSA-87 signatures."
            : "Warning: the chain did not verify an ML-DSA-87 signature on this transfer."}
        </p>
      )}
    </div>
  );
}

type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };

function Scanner({ onCode }: { onCode: (code: string) => void }): JSX.Element {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const Ctor = (window as unknown as { BarcodeDetector: new (o: object) => Detector }).BarcodeDetector;
    const detector = new Ctor({ formats: ["qr_code"] });
    let stream: MediaStream | undefined;
    let stopped = false;
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (stopped || !video.current) return;
      video.current.srcObject = stream;
      await video.current.play();
      while (!stopped) {
        const [hit] = await detector.detect(video.current);
        if (hit) return onCode(hit.rawValue);
        await new Promise((r) => setTimeout(r, 250));
      }
    })().catch(() => setError("Camera unavailable. Paste the code instead."));
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return error ? <p className="bad">{error}</p> : <video ref={video} className="camera" muted playsInline />;
}

function Print(): JSX.Element {
  const [merchantId, setMerchantId] = useState("lot-b.meter-7");
  const [svg, setSvg] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const code = placardCode(merchantId);

  useEffect(() => {
    let current = true;
    QRCode.toString(code, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then((s) => current && setSvg(s));
    verify(parseScan(code)).then(
      (v) => current && setVerdict(v),
      () => current && setVerdict(null),
    );
    return () => {
      current = false;
    };
  }, [code]);

  return (
    <section>
      <label htmlFor="mid">Terminal id</label>
      <input id="mid" value={merchantId} onChange={(e) => setMerchantId(e.target.value.trim())} />
      <div className="sticker">
        <div dangerouslySetInnerHTML={{ __html: svg }} />
        <p>
          <strong>Pay with Placard</strong>
          <br />
          <code>{merchantId}</code>
        </p>
      </div>
      <p className="muted">
        The code carries only the registry and the terminal id. Who it pays lives on chain, signed by the city's
        ML-DSA-87 key, so a sticker printed over this one cannot change it.
      </p>
      {verdict && (verdict.ok ? <p className="ok">Endorsed: pays {verdict.payeeQor}</p> : <p className="bad">{verdict.reason}</p>)}
    </section>
  );
}
