import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { keccak256, parseAbi, type Hex } from "viem";

import proofs from "../../contracts/proofs/diana.json";
import {
  EXPLORER_TX,
  PINNED_AUTHORITY,
  PINNED_REGISTRY,
  evm,
  parseScan,
  placardCode,
  registryAbi,
  verify,
  type Verdict,
} from "./placard";
import { confirm, connect, pay, type Confirmation } from "./qorex";

type View = "pay" | "print" | "judges";

const SAMPLES = [
  { label: "City sticker", code: placardCode("lot-b.meter-7") },
  { label: "Scammer's sticker: bare address", code: "qor1ma9er53g9l78kgpdvjay3fk5ug7vmyumvxe92k" },
  { label: "Scammer's own registry", code: "placard:v1:0x000000000000000000000000000000000000dead:lot-b.meter-7" },
  { label: "Revoked terminal", code: placardCode("lot-a.meter-12") },
];

export function App(): JSX.Element {
  const [view, setView] = useState<View>(() => (location.hash.slice(1) as View) || "pay");
  useEffect(() => {
    location.hash = view;
  }, [view]);

  return (
    <main>
      <header>
        <h1>Placard</h1>
        <p className="lede">Scan a payment code and know the city stands behind who it pays.</p>
        <nav>
          {(["pay", "print", "judges"] as const).map((v) => (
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

  async function check(raw: string): Promise<void> {
    setCode(raw);
    setVerdict(null);
    setBusy(true);
    try {
      setVerdict(await verify(parseScan(raw)));
    } catch (e) {
      setVerdict({ ok: false, reason: "Could not reach the registry.", detail: String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <label htmlFor="code">Scanned code</label>
      <div className="row">
        <input id="code" value={code} placeholder="placard:v1:0x…:lot-b.meter-7" onChange={(e) => setCode(e.target.value)} />
        <button onClick={() => check(code)} disabled={busy || !code.trim()}>
          Check
        </button>
        <Scanner onCode={check} />
      </div>
      <div className="samples">
        {SAMPLES.map((s) => (
          <button key={s.label} className="sample" onClick={() => check(s.code)}>
            {s.label}
          </button>
        ))}
      </div>
      {busy && <p className="muted">Reading the city's registry on chain…</p>}
      {verdict && (verdict.ok ? <Endorsed verdict={verdict} /> : <Refused verdict={verdict} />)}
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

function Endorsed({ verdict }: { verdict: Extract<Verdict, { ok: true }> }): JSX.Element {
  const [amount, setAmount] = useState("0.5");
  const [status, setStatus] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Confirmation | null>(null);

  async function send(): Promise<void> {
    setStatus("Waiting for QoreX…");
    setReceipt(null);
    try {
      const from = await connect();
      const uqor = BigInt(Math.round(Number(amount) * 1e6));
      const res = await pay(from, verdict.payeeQor, uqor, `placard:${verdict.merchantId}`);
      setTxHash(res.txHash);
      if (res.code !== 0) throw new Error(`Chain refused the transfer (code ${res.code}).`);
      setStatus("Sent. Reading it back from the chain…");
      for (let i = 0; i < 15; i++) {
        const seen = await confirm(res.txHash, verdict.payeeQor);
        if (seen) {
          setReceipt(seen);
          setStatus(null);
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      setStatus("Not on chain yet. Check the explorer link.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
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
        <dd>{verdict.expiry.toDateString()}</dd>
      </dl>
      <div className="row">
        <input aria-label="Amount in QOR" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        <span className="unit">QOR</span>
        <button onClick={send}>Pay with QoreX</button>
      </div>
      {status && <p className="muted">{status}</p>}
      {txHash && (
        <p className="muted">
          Transaction{" "}
          <a href={`${EXPLORER_TX}${txHash}`} target="_blank" rel="noreferrer">
            {txHash.slice(0, 12)}…
          </a>
        </p>
      )}
      {receipt && (
        <p className="ok">
          Received by the endorsed payee at block {receipt.height}: {receipt.amount}.{" "}
          {receipt.hybrid ? "Hybrid-signed (secp256k1 + ML-DSA-87), verified by the chain." : "Not hybrid-signed."}
        </p>
      )}
    </div>
  );
}

function Scanner({ onCode }: { onCode: (code: string) => void }): JSX.Element | null {
  const video = useRef<HTMLVideoElement>(null);
  const [open, setOpen] = useState(false);
  const Detector = (window as unknown as { BarcodeDetector?: new (o: object) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } })
    .BarcodeDetector;

  useEffect(() => {
    if (!open || !Detector) return;
    let stream: MediaStream | undefined;
    let stopped = false;
    const detector = new Detector({ formats: ["qr_code"] });
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (!video.current) return;
      video.current.srcObject = stream;
      await video.current.play();
      while (!stopped) {
        const [hit] = await detector.detect(video.current);
        if (hit) {
          setOpen(false);
          onCode(hit.rawValue);
          return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })().catch(() => setOpen(false));
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, Detector, onCode]);

  if (!Detector) return null;
  return (
    <>
      <button className="ghost" onClick={() => setOpen(!open)}>
        {open ? "Close camera" : "Scan"}
      </button>
      {open && <video ref={video} className="camera" muted playsInline />}
    </>
  );
}

function Print(): JSX.Element {
  const [merchantId, setMerchantId] = useState("lot-b.meter-7");
  const [svg, setSvg] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const code = placardCode(merchantId);

  useEffect(() => {
    QRCode.toString(code, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then(setSvg);
    verify(parseScan(code)).then(setVerdict, () => setVerdict(null));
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

type Proof = { name: string; expect: string; hash: Hex; status: string; error?: string };
const mined = proofs.proofs as Proof[];

const keyStatusAbi = parseAbi(["function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)"]);

function Judges(): JSX.Element {
  const [live, setLive] = useState<Record<string, string>>({});
  const [key, setKey] = useState<string>("reading…");

  useEffect(() => {
    for (const p of mined) {
      evm
        .getTransactionReceipt({ hash: p.hash })
        .then((r) => setLive((s) => ({ ...s, [p.hash]: r.status })))
        .catch(() => setLive((s) => ({ ...s, [p.hash]: "unknown" })));
    }
    (async () => {
      const [authority, pinned] = await Promise.all([
        evm.readContract({ address: PINNED_REGISTRY, abi: registryAbi, functionName: "authority" }),
        evm.readContract({ address: PINNED_REGISTRY, abi: registryAbi, functionName: "authorityKeyHash" }),
      ]);
      const [registered, algorithm, publicKey, proven] = await evm.readContract({
        address: "0x0000000000000000000000000000000000000a02",
        abi: keyStatusAbi,
        functionName: "pqcKeyStatus",
        args: [authority],
      });
      const matches = keccak256(publicKey) === pinned;
      setKey(
        `registered ${registered}, algorithm ${algorithm === 1 ? "ML-DSA-87" : algorithm}, ${(publicKey.length - 2) / 2} bytes, possession proven ${proven}, matches the pinned hash ${matches}`,
      );
    })().catch(() => setKey("unknown (read failed)"));
  }, []);

  return (
    <section>
      <p>
        Every row is a transaction mined on diana. The status column is read from the chain now, not from this page's
        build. A failed read shows as unknown, never as proven.
      </p>
      <p>
        <strong>City's key, via precompile 0x0a02:</strong> {key}
      </p>
      <table>
        <thead>
          <tr>
            <th>What was tried</th>
            <th>Expected</th>
            <th>On chain now</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {mined.map((p) => {
            const now = live[p.hash];
            const matches = now && (p.expect === "success" ? now === "success" : now === "reverted");
            return (
              <tr key={p.hash}>
                <td>{p.name}</td>
                <td>{p.expect === "success" ? "accepted" : `refused: ${p.expect}`}</td>
                <td className={now ? (matches ? "ok" : "bad") : "muted"}>{now ?? "reading…"}</td>
                <td>
                  <a href={`${EXPLORER_TX}${p.hash}`} target="_blank" rel="noreferrer">
                    <code>{p.hash.slice(0, 10)}…</code>
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {mined.length === 0 && <p className="muted">No proofs mined yet.</p>}
    </section>
  );
}
