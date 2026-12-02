import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { decodeEventLog, parseAbi, type Hex } from "viem";

import proofs from "../../contracts/proofs/diana.json";
import { Flow, Reveal } from "./Flow";
import { ATTACKER_QOR, PINNED_REGISTRY, evm, explorerTx, parseScan, placardCode, registryAbi, verify, type Verdict } from "./placard";
import { confirm, connect, formatQor, pay, parseUqor, type Confirmation } from "./qorex";
import { Check, Cross, MeterScene, Seal, useQr } from "./visuals";

const REFUSALS = proofs.proofs.filter((p) => p.expect !== "success").length;

/* ------------------------------------------------------------------ Home */

export function Home({ height }: { height: bigint | null }): JSX.Element {
  return (
    <>
      <section className="hero">
        <div>
          <span className="eyebrow reveal d1">QoreChain · Quantum Pass</span>
          <h1 className="reveal d2">
            Pay the city.
            <br />
            Not the <span className="strike">sticker</span>.
          </h1>
          <p className="lede reveal d3">
            Scammers print their own QR codes and paste them over parking meters and shop counters. A Placard code holds
            only a terminal id. <strong>Who it pays lives on chain, endorsed with the city's ML-DSA-87 key</strong>, and
            your phone checks it before a single coin moves.
          </p>
          <div className="cta reveal d4">
            <a className="btn" href="#/pay">
              Scan a code
            </a>
            <a className="btn ghost" href="#/proof">
              See the evidence, no wallet
            </a>
          </div>
        </div>
        <div className="reveal d3">
          <MeterScene />
        </div>
      </section>

      <dl className="strip reveal d5">
        <div>
          <dt>Chain</dt>
          <dd>
            {height === null ? "…" : `#${height.toLocaleString("en-US")}`}
            <small>diana, live</small>
          </dd>
        </div>
        <div>
          <dt>City key</dt>
          <dd>
            ML-DSA-87<small>2,592 B, pinned</small>
          </dd>
        </div>
        <div>
          <dt>Refusals mined</dt>
          <dd>
            {REFUSALS}
            <small>each one re-checkable</small>
          </dd>
        </div>
        <div>
          <dt>Tests</dt>
          <dd>
            31<small>Foundry, all passing</small>
          </dd>
        </div>
      </dl>

      <section className="problem">
        <Reveal className="problem-head">
          <span className="eyebrow">The failure</span>
          <h2>A sticker costs a scammer pennies. The code underneath can't argue back.</h2>
        </Reveal>
        <div className="facts">
          {[
            { n: "2,743", t: "QR-code fraud reports in the UK in the 12 months to August 2026.", s: "Report Fraud, via BBC, 23 Aug 2026" },
            { n: "123 / 373", t: "UK councils that had car parks targeted by fake payment QR codes.", s: "TBIJ freedom-of-information survey, Jun 2025" },
            { n: "0", t: "Ways a printed QR code can tell you who put it there. Placard makes the city say it, on chain.", s: "The gap Placard closes" },
          ].map((f, i) => (
            <Reveal key={f.n} delay={i * 0.08} className="fact">
              <b>{f.n}</b>
              <p>{f.t}</p>
              <small>{f.s}</small>
            </Reveal>
          ))}
        </div>
      </section>

      <Flow />

      <section className="qday">
        <Reveal className="qday-card">
          <div className="qday-seal">
            <Seal size={120} />
          </div>
          <div>
            <span className="eyebrow">Why post-quantum, honestly</span>
            <h2>The sticker is today's attack. The city's key is tomorrow's.</h2>
            <p>
              Fake stickers need no quantum computer; the pinned registry stops them now. But one city key vouches for
              every meter for years. Once a quantum computer can recover a secp256k1 key from its public half, whoever
              holds the city's classical key could quietly redirect every terminal at once, without printing a thing.
              Placard's registry accepts only the city's ML-DSA-87 signature, from the exact key it pinned. A valid
              classical signature from the city is refused, and the evidence page shows it refused on chain.
            </p>
          </div>
        </Reveal>
      </section>

      <section className="limits">
        <Reveal>
          <span className="eyebrow">What Placard does not do</span>
        </Reveal>
        <div className="limit-grid">
          {[
            ["Scans outside the app", "A phone camera that opens a link directly skips Placard's check. Placard protects payers who scan with it."],
            ["Testnet only", "pqcVerify and pqcKeyStatus are active on diana, not on mainnet; there every check fails closed."],
            ["One key per registry", "The city's key is pinned for the registry's life. A rotated key means deploying a new registry."],
            ["The payment gate", "QoreX pays on the native lane, so the endorsement is checked by the app and re-checked just before paying. payEndorsed() enforces it on chain for EVM payers."],
          ].map(([t, d], i) => (
            <Reveal key={t} delay={i * 0.06} className="limit">
              <b>{t}</b>
              <p>{d}</p>
            </Reveal>
          ))}
        </div>
      </section>

      <Reveal className="band">
        <div>
          <h2>Don't take our word for it.</h2>
          <p>Every claim on this page is a transaction on diana. Re-check all of them in your browser, or try to forge the city's signature yourself.</p>
        </div>
        <a className="btn" href="#/proof">
          Open the evidence
        </a>
      </Reveal>
    </>
  );
}

/* ------------------------------------------------------------------ Verify & pay */

const TESTS = [
  { label: "City sticker", note: "Endorsed terminal, live on chain", code: placardCode("lot-b.meter-7"), tone: "var(--sign-green-hi)" },
  { label: "Scammer's sticker", note: "A bare address printed over the meter", code: ATTACKER_QOR, tone: "var(--sign-red-hi)" },
  { label: "Scammer's own registry", note: "Self-endorsed in a registry they deployed", code: "placard:v1:0x000000000000000000000000000000000000dead:lot-b.meter-7", tone: "var(--sign-red-hi)" },
  { label: "Revoked terminal", note: "The city withdrew its endorsement", code: placardCode("lot-a.meter-12"), tone: "var(--signal)" },
];

export function PayPage(): JSX.Element {
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const request = useRef(0);

  const check = useCallback(async (raw: string) => {
    const id = ++request.current;
    setCode(raw);
    setChecked(raw);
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
  }, []);

  // A verdict belongs to the code that was checked: editing the code withdraws it, so a green
  // plate can never sit beside a different code.
  const edit = (next: string) => {
    request.current++;
    setCode(next);
    setVerdict(null);
    setBusy(false);
  };

  // #/pay?code=… arrives from the Print and Registry pages, already filled in and checked.
  useEffect(() => {
    const preset = new URLSearchParams(location.hash.split("?")[1] ?? "").get("code");
    if (preset) void check(preset);
  }, [check]);

  const onScan = useCallback(
    (scanned: string) => {
      setScanning(false);
      void check(scanned);
    },
    [check],
  );

  return (
    <section className="page">
      <div className="page-head">
        <span className="eyebrow reveal d1">Verify &amp; pay</span>
        <h1 className="reveal d2">Scan first. Pay only who the city endorsed.</h1>
        <p className="reveal d3">
          Paste or scan any payment code, or try one of the test stickers. Placard refuses anything the city did not
          sign for, before QoreX ever opens.
        </p>
      </div>
      <div className="console reveal d4">
        <div className="console-in">
          <label className="field-label" htmlFor="code">
            Scanned code
          </label>
          <form
            className="input-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) void check(code);
            }}
          >
            <input id="code" className="input" value={code} placeholder="placard:v1:0x…:lot-b.meter-7" onChange={(e) => edit(e.target.value)} />
            <button className="btn" type="submit" disabled={busy || !code.trim()}>
              Check
            </button>
            {"BarcodeDetector" in window && (
              <button className="btn ghost" type="button" onClick={() => setScanning(!scanning)}>
                {scanning ? "Close" : "Scan"}
              </button>
            )}
          </form>
          {scanning && <Scanner onCode={onScan} />}
          <span className="field-label" style={{ marginTop: 26 }}>
            Test stickers
          </span>
          <div className="tests">
            {TESTS.map((t) => (
              <button key={t.label} className="test" onClick={() => check(t.code)}>
                <i style={{ background: t.tone }} />
                <span>
                  <b>{t.label}</b>
                  <span>{t.note}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="console-out" aria-live="polite">
          {busy && <Pending />}
          {!busy && !verdict && <Idle />}
          {!busy && verdict && (verdict.ok ? <Endorsed key={checked} verdict={verdict} code={checked} /> : <Refused verdict={verdict} />)}
        </div>
      </div>
    </section>
  );
}

function Idle(): JSX.Element {
  return (
    <div className="idle">
      <Seal size={64} />
      <p>The verdict appears here: a green sign if the city endorsed the payee, a red one if it did not.</p>
    </div>
  );
}

function Pending(): JSX.Element {
  return (
    <div className="idle">
      <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 2.4, ease: "linear" }} style={{ display: "inline-block" }}>
        <Seal size={64} />
      </motion.div>
      <p>Reading the city's registry on diana…</p>
    </div>
  );
}

function Refused({ verdict }: { verdict: Extract<Verdict, { ok: false }> }): JSX.Element {
  return (
    <div className="plate red" role="alert">
      <div className="plate-inner">
        <h3>
          <Cross /> Do not pay
        </h3>
        <p className="why">{verdict.reason}</p>
        {verdict.detail && <p className="detail">{verdict.detail}</p>}
        <p className="detail">Nothing was sent. QoreX was never opened.</p>
      </div>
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
      setStatus("Approve the transfer in QoreX…");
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
    <div>
      <div className="plate green">
        <div className="plate-inner">
          <h3>
            <Check /> Endorsed by the city
          </h3>
          <p className="why">Checked on chain just now, against the city's ML-DSA-87 endorsement.</p>
          <dl>
            <dt>Terminal</dt>
            <dd>{verdict.label}</dd>
            <dt>Pays</dt>
            <dd>
              <code>{verdict.payeeQor}</code>
            </dd>
            <dt>Until</dt>
            <dd>{verdict.expiry.toISOString().slice(0, 10)} UTC</dd>
          </dl>
        </div>
      </div>
      <form
        className="paybox"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="input-row">
          <label className="amount">
            <input aria-label="Amount in QOR" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            <span>QOR</span>
          </label>
          <button className="btn go" type="submit" disabled={sending || uqor === null}>
            {sending ? "Paying…" : "Pay with QoreX"}
          </button>
        </div>
        {uqor === null && <p className="note bad">Enter an amount like 0.5 (up to 6 decimals).</p>}
        {status && <p className="note">{status}</p>}
        {txHash && (
          <p className="note">
            Transaction{" "}
            <a href={explorerTx(txHash)} target="_blank" rel="noreferrer">
              <code>{txHash.slice(0, 16)}…</code>
            </a>
          </p>
        )}
        {receipt && (
          <div className={receipt.hybrid ? "receipt" : "receipt bad"}>
            <b>
              {formatQor(uqor ?? 0n)} received by the endorsed payee, block {receipt.height}.
            </b>
            {receipt.hybrid
              ? "The chain verified both signatures on the transfer: secp256k1 and ML-DSA-87."
              : "Warning: the chain did not verify an ML-DSA-87 signature on this transfer."}
          </div>
        )}
      </form>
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

  return error ? <p className="note bad">{error}</p> : <video ref={video} className="camera" muted playsInline />;
}

/* ------------------------------------------------------------------ Registry */

const eventsAbi = parseAbi([
  "event Endorsed(bytes32 indexed merchantKey, string merchantId, address indexed payee, string label, uint64 expiry, uint256 revision)",
  "event Revoked(bytes32 indexed merchantKey, string merchantId, address indexed payee, uint256 revision)",
]);

type Event = { kind: "Endorsed" | "Revoked"; merchantId: string; label?: string; revision: bigint; block: bigint; hash: Hex };
type Terminal = { merchantId: string; label: string; payeeQor: string; status: string; expiry: Date | null; revision: bigint };

/**
 * Every transaction that emitted a registry event up to block 11,164,937, read from their receipts:
 * diana's RPC nodes refuse eth_getLogs over more than 10,000 blocks, so scanning from deployment
 * stops working a few hours after it. Newer events come from a scan of the latest blocks.
 */
const EVENT_TXS: Hex[] = [
  "0xbac3005068708ba7975b84e5af197a101e524b424895089e09a6a157c3bb0414",
  "0x32eab56a846ec1de348e1d6c4094228b8fc167ce77b5bb2ed6b4080e99764d7a",
  "0x01217391d2090d2b803b5694c0ba39e32eed08a5891ee2390fe6fd64ed96942f",
  "0xaa241409d280f5454436652e5c9c622f031185b7058ee9296250556c1f5b7b94",
  "0xa8465d0fd40ba5df47813f975ff2b3355e580da9846b3e883ff8e67fea52d572",
  "0x7bda4e1c3cf92319f28f5c26bf1d0fec15c35ab67806e5be0b30d47184dca937",
  "0x55371c34f316d233cb24050378002fdf689091510df9c7707ef0360daa3a0ec4",
  "0xa2bd2931eb0b251b98660ef5f8134682d309edf643c02005f0a693c7a867cca9",
];
const RECENT_BLOCKS = 9_500n;

type RawLog = { address: string; data: Hex; topics: [Hex, ...Hex[]] | []; blockNumber: bigint | null; transactionHash: Hex | null; logIndex: number | null };

async function registryEvents(): Promise<Event[]> {
  const pinned = await Promise.all(EVENT_TXS.map((hash) => evm.getTransactionReceipt({ hash }).then((r) => r.logs as RawLog[])));
  const head = await evm.getBlockNumber();
  const recent = (await evm
    .getLogs({ address: PINNED_REGISTRY, events: eventsAbi, fromBlock: head > RECENT_BLOCKS ? head - RECENT_BLOCKS : 0n, toBlock: head })
    .catch(() => [])) as RawLog[];
  const seen = new Set<string>();
  const evs: Event[] = [];
  for (const l of [...pinned.flat(), ...recent]) {
    const id = `${l.transactionHash}-${l.logIndex}`;
    if (l.address.toLowerCase() !== PINNED_REGISTRY.toLowerCase() || seen.has(id)) continue;
    seen.add(id);
    let d;
    try {
      d = decodeEventLog({ abi: eventsAbi, data: l.data, topics: l.topics });
    } catch {
      continue; // a payment event from the same registry: not part of the endorsement history
    }
    const a = d.args as { merchantId: string; label?: string; revision: bigint };
    evs.push({ kind: d.eventName, merchantId: a.merchantId, label: a.label, revision: a.revision, block: l.blockNumber!, hash: l.transactionHash! });
  }
  return evs.sort((x, y) => (x.block === y.block ? 0 : x.block > y.block ? -1 : 1));
}

export function RegistryPage(): JSX.Element {
  const [events, setEvents] = useState<Event[] | null>(null);
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    (async () => {
      const evs = await registryEvents();
      setEvents(evs);
      const ids = [...new Set(evs.map((e) => e.merchantId))];
      const rows = await Promise.all(
        ids.map(async (id) => {
          const [status, , payeeQor, label, expiry] = await evm.readContract({ address: PINNED_REGISTRY, abi: registryAbi, functionName: "lookup", args: [id] });
          const revision = evs.find((e) => e.merchantId === id)?.revision ?? 0n;
          return {
            merchantId: id,
            label,
            payeeQor,
            status: ["Live", "", "", "", "Expired", "", "Unknown", "Revoked"][status] || "Unknown",
            expiry: expiry ? new Date(Number(expiry) * 1000) : null,
            revision,
          };
        }),
      );
      setTerminals(rows);
    })().catch(() => setError(true));
  }, []);

  return (
    <section className="page">
      <div className="page-head">
        <span className="eyebrow reveal d1">Registry</span>
        <h1 className="reveal d2">Every terminal the city stands behind.</h1>
        <p className="reveal d3">
          Read straight from <code>PayeeRegistry</code> on diana: the Endorsed and Revoked events since deployment, and
          each terminal's standing right now. Every change here carried the city's ML-DSA-87 signature.
        </p>
      </div>
      {error && <p className="note bad">Could not read the registry's events. Reload to try again.</p>}
      <div className="terminals">
        {terminals.map((t, i) => (
          <Reveal key={t.merchantId} delay={i * 0.06} className={`terminal ${t.status.toLowerCase()}`}>
            <div className="terminal-top">
              <code>{t.merchantId}</code>
              <span className={`state ${t.status.toLowerCase()}`}>{t.status}</span>
            </div>
            <b>{t.label}</b>
            <dl>
              <dt>{t.status === "Revoked" ? "Paid" : "Pays"}</dt>
              <dd>
                <code>{t.payeeQor}</code>
              </dd>
              <dt>{t.status === "Revoked" ? "Was until" : "Until"}</dt>
              <dd>{t.expiry ? `${t.expiry.toISOString().slice(0, 10)} UTC` : "—"}</dd>
              <dt>Revision</dt>
              <dd>{t.revision.toString()}</dd>
            </dl>
          </Reveal>
        ))}
      </div>
      <h2 className="sub">Activity</h2>
      <div className="feed">
        {events === null && !error && <p className="note">Reading events…</p>}
        {events?.map((e) => (
          <motion.a
            key={`${e.hash}-${e.revision}`}
            className="feed-row"
            href={explorerTx(e.hash)}
            target="_blank"
            rel="noreferrer"
            initial={{ opacity: 0, x: -8 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
          >
            <span className={`dot ${e.kind === "Endorsed" ? "ok" : "bad"}`} />
            <span>
              <b>{e.kind === "Endorsed" ? "Endorsed" : "Revoked"}</b> <code>{e.merchantId}</code>
              {e.label ? ` · ${e.label}` : ""}
            </span>
            <span className="mono muted">rev {e.revision.toString()}</span>
            <span className="mono muted">#{e.block.toLocaleString("en-US")}</span>
          </motion.a>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Print */

/** The registry's own rule for terminal ids: 1 to 64 of a-z, 0-9, dot, underscore, hyphen. */
const VALID_ID = /^[a-z0-9._-]{1,64}$/;

export function PrintPage(): JSX.Element {
  const [merchantId, setMerchantId] = useState("lot-b.meter-7");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [copied, setCopied] = useState(false);
  const valid = VALID_ID.test(merchantId);
  const code = placardCode(merchantId);
  const svg = useQr(code);
  const endorsed = valid && verdict?.ok === true;

  useEffect(() => {
    setVerdict(null);
    setCopied(false);
    if (!valid) return;
    let current = true;
    verify(parseScan(code)).then(
      (v) => current && setVerdict(v),
      () => current && setVerdict(null),
    );
    return () => {
      current = false;
    };
  }, [code, valid]);

  return (
    <section className="print-wrap">
      <div className="print-sticker reveal d2">
        <div className="crest">
          <Seal size={34} />
          <span>
            City Parking
            <small>{endorsed ? "Endorsed payment point" : "Unendorsed preview"}</small>
          </span>
        </div>
        <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="foot">
          <b>Pay with Placard</b>
          <code>{merchantId}</code>
        </div>
      </div>
      <div className="print-side">
        <span className="eyebrow reveal d1">Print a code</span>
        <h1 className="reveal d2">A sticker that can't be quietly swapped.</h1>
        <p className="reveal d3">
          The code carries only the registry and the terminal id, nothing worth faking. Who it pays lives on chain,
          signed by the city's ML-DSA-87 key. A scammer can print over this sticker, but their code will not name a
          terminal the city endorsed for them.
        </p>
        <label className="field-label" htmlFor="mid" style={{ marginTop: 24 }}>
          Terminal id
        </label>
        <input id="mid" className="input" value={merchantId} onChange={(e) => setMerchantId(e.target.value.trim())} spellCheck={false} />
        {!valid && (
          <div className="status-line">
            <i style={{ background: "var(--sign-red-hi)" }} />
            Terminal ids are 1 to 64 characters: a-z, 0-9, dot, underscore or hyphen.
          </div>
        )}
        {valid && verdict && (
          <div className="status-line">
            <i style={{ background: verdict.ok ? "var(--sign-green-hi)" : "var(--sign-red-hi)" }} />
            {verdict.ok ? `Endorsed · pays ${verdict.payeeQor}` : verdict.reason}
          </div>
        )}
        <div className="cta">
          <button className="btn" onClick={() => window.print()} disabled={!endorsed}>
            Print sticker
          </button>
          <button
            className="btn ghost"
            disabled={!valid}
            onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(true), () => undefined)}
          >
            {copied ? "Copied" : "Copy code"}
          </button>
          <a className="btn ghost" href={`#/pay?code=${encodeURIComponent(code)}`}>
            Test it on Verify &amp; pay
          </a>
        </div>
      </div>
    </section>
  );
}
