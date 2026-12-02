import { useEffect, useRef, useState } from "react";
import { mldsa87 } from "@qorechain/pqc";
import { BaseError, decodeErrorResult, decodeFunctionData, keccak256, parseAbi, toBytes, toHex, type Address, type Hex } from "viem";

import proofs from "../../contracts/proofs/diana.json";
import { COSMOS_CHAIN_ID, PINNED_REGISTRY, REST_URL, evm, explorerTx } from "./placard";

type Proof = { name: string; expect: string; hash: Hex };
type Payment = { name: string; hash: string; from: string; to: string; amount: string };
const mined = proofs.proofs as Proof[];
const payments = ((proofs as { payments?: Payment[] }).payments ?? []) as Payment[];

const abi = parseAbi([
  "function endorse(string merchantId, address payee, string label, uint64 expiry, bytes signature)",
  "function endorsementText(string,address,string,uint64) view returns (string)",
  "function authority() view returns (address)",
  "function authorityKeyHash() view returns (bytes32)",
  "function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)",
  "function pqcVerify(bytes publicKey, bytes signature, bytes message) view returns (bool)",
  "error BadMerchantId()", "error BadLabel()", "error ZeroPayee()", "error EndorsementExpired()", "error ExpiryTooFar()",
  "error NotEndorsed()", "error EndorsementRevoked()", "error PrecompileUnavailable()", "error KeyNotRegistered()",
  "error KeyNotProven()", "error KeyChanged()", "error BadPqcSignature()", "error PayeeChanged()", "error ZeroAmount()",
  "error PaymentFailed()",
]);
/** The endorsed payee in qor1 form, matching how the city card shows its account. */
const PAYEE_QOR = "qor143pnyr2p7fytsf2svz8axeexw39hs0lkzadcvt";
const KEY_STATUS: Address = "0x0000000000000000000000000000000000000a02";
const PQC_VERIFY: Address = "0x0000000000000000000000000000000000000a01";

type Live = { status: string; reason?: string; ok: boolean };

/** Re-reads one proof from diana: mined status, that it hit the pinned registry, and the error it reverted with. */
async function recheck(p: Proof): Promise<Live> {
  const [receipt, tx] = await Promise.all([evm.getTransactionReceipt({ hash: p.hash }), evm.getTransaction({ hash: p.hash })]);
  if (tx.to?.toLowerCase() !== PINNED_REGISTRY.toLowerCase()) return { status: "wrong contract", ok: false };
  if (p.expect === "success") return { status: receipt.status, ok: receipt.status === "success" };
  let reason = "none";
  try {
    await evm.call({ to: tx.to, data: tx.input, account: tx.from, value: tx.value, gas: tx.gas, blockNumber: receipt.blockNumber - 1n });
  } catch (e) {
    const hit = (e as BaseError).walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: Hex } | null;
    if (hit?.data) reason = decodeErrorResult({ abi, data: hit.data }).errorName;
  }
  return { status: receipt.status, reason, ok: receipt.status === "reverted" && reason === p.expect };
}

/** Re-reads a QoreX payment: the exact transfer claimed, and the chain's ML-DSA-87 verdict on it. */
async function recheckPayment(payment: Payment): Promise<Live> {
  const res = await fetch(`${REST_URL}/cosmos/tx/v1beta1/txs/${payment.hash.replace(/^0x/i, "").toUpperCase()}`);
  if (!res.ok) return { status: "unknown", ok: false };
  const { tx_response: tx } = (await res.json()) as { tx_response: { code: number; events: { type: string; attributes: { key: string; value: string }[] }[] } };
  const has = (type: string, pairs: Record<string, string>) =>
    tx.events.some((e) => e.type === type && Object.entries(pairs).every(([k, v]) => e.attributes.some((a) => a.key === k && a.value === v)));
  const transfer = has("transfer", { sender: payment.from, recipient: payment.to, amount: payment.amount });
  const hybrid = has("pqc_hybrid_verify", { status: "verified" });
  const status = tx.code !== 0 ? `code ${tx.code}` : !transfer ? "transfer does not match" : hybrid ? "success, ML-DSA-87 verified" : "success, no ML-DSA-87";
  return { status, ok: tx.code === 0 && transfer && hybrid };
}

type KeyFacts = { registered: boolean; mldsa: boolean; bytes: number; proven: boolean; pinned?: boolean };

async function keyFacts(account: Address, pinned?: Hex): Promise<KeyFacts> {
  const [registered, algorithm, publicKey, proven] = await evm.readContract({ address: KEY_STATUS, abi, functionName: "pqcKeyStatus", args: [account] });
  return { registered, mldsa: algorithm === 1, bytes: toBytes(publicKey).length, proven, pinned: pinned ? keccak256(publicKey) === pinned : undefined };
}

function KeyCard({ who, account, facts }: { who: string; account: string; facts: KeyFacts | null | "error" }): JSX.Element {
  const chip = (ok: boolean, yes: string, no: string) => <span className={ok ? "chip ok" : "chip bad"}>{ok ? yes : no}</span>;
  return (
    <div className="key">
      <span className="who">{who} · pqcKeyStatus (0x0a02)</span>
      <div className="mono muted" style={{ marginTop: 8, overflowWrap: "anywhere" }}>{account}</div>
      <div className="chips">
        {facts === null && <span className="chip">reading…</span>}
        {facts === "error" && <span className="chip bad">unknown (read failed)</span>}
        {facts && facts !== "error" && (
          <>
            {chip(facts.registered, "registered", "not registered")}
            {chip(facts.mldsa, "ML-DSA-87", "other algorithm")}
            {chip(facts.bytes === 2592, `${facts.bytes.toLocaleString("en-US")} B key`, `${facts.bytes} B key`)}
            {chip(facts.proven, "possession proven", "possession not proven")}
            {facts.pinned !== undefined && chip(facts.pinned, "matches pinned hash", "hash mismatch")}
          </>
        )}
      </div>
    </div>
  );
}

export function Judges(): JSX.Element {
  const [live, setLive] = useState<Record<string, Live>>({});
  const [city, setCity] = useState<{ account: string; facts: KeyFacts | null | "error" }>({ account: "", facts: null });
  const [payee, setPayee] = useState<KeyFacts | null | "error">(null);

  useEffect(() => {
    for (const p of mined) {
      recheck(p).then(
        (r) => setLive((s) => ({ ...s, [p.hash]: r })),
        () => setLive((s) => ({ ...s, [p.hash]: { status: "unknown", ok: false } })),
      );
    }
    for (const p of payments) {
      recheckPayment(p).then(
        (r) => setLive((s) => ({ ...s, [p.hash]: r })),
        () => setLive((s) => ({ ...s, [p.hash]: { status: "unknown", ok: false } })),
      );
    }
    (async () => {
      const [authority, pinned] = await Promise.all([
        evm.readContract({ address: PINNED_REGISTRY, abi, functionName: "authority" }),
        evm.readContract({ address: PINNED_REGISTRY, abi, functionName: "authorityKeyHash" }),
      ]);
      setCity({ account: proofs.authority, facts: await keyFacts(authority, pinned) });
    })().catch(() => setCity({ account: proofs.authority, facts: "error" }));
    keyFacts(proofs.payee as Address).then(setPayee, () => setPayee("error"));
  }, []);

  const rows = [...mined.map((p) => ({ ...p, kind: "EVM · PayeeRegistry" })), ...payments.map((p) => ({ ...p, expect: "success", kind: "Native · QoreX hybrid MsgSend" }))];
  const passed = rows.filter((r) => live[r.hash]?.ok).length;
  const read = rows.filter((r) => live[r.hash]).length;

  return (
    <section className="page">
      <div className="judges-hero">
        <div>
          <span className="eyebrow reveal d1">Proof · no wallet needed</span>
          <h1 className="reveal d2">Every claim is a transaction. Re-checked as you watch.</h1>
          <p className="reveal d3">
            Each row below was mined on diana. This page re-reads its status, confirms it hit the pinned registry and
            replays it to decode the exact error it reverted with. A failed read shows as unknown, never as proven.
            Prefer a terminal? <code>npm run reverify</code> does the same.
          </p>
        </div>
        <div className="scoreboard reveal d3">
          <div className="big">
            {passed}
            <span>/{rows.length}</span>
          </div>
          <small>{read < rows.length ? `reading chain… ${read}/${rows.length}` : "behave as claimed, live"}</small>
          <a className="jump" href="#lab" onClick={(e) => { e.preventDefault(); document.getElementById("lab")?.scrollIntoView({ behavior: "smooth" }); }}>
            Try the forgery lab ↓
          </a>
        </div>
      </div>

      <div className="keys reveal d4">
        <KeyCard who="The city" account={city.account || proofs.authority} facts={city.facts} />
        <KeyCard who="The endorsed payee" account={PAYEE_QOR} facts={payee} />
      </div>

      <div className="ledger reveal d5">
        <div className="ledger-row head">
          <span>#</span>
          <span>What was tried</span>
          <span>Expected</span>
          <span>On chain now</span>
          <span>Tx</span>
        </div>
        {rows.map((p, i) => {
          const now = live[p.hash];
          return (
            <div className="ledger-row" key={p.hash} style={{ animationDelay: `${0.3 + i * 0.04}s` }}>
              <span className="idx">{String(i + 1).padStart(2, "0")}</span>
              <span>
                {p.name}
                <span className="kind">{p.kind}</span>
              </span>
              <span>
                <span className={p.expect === "success" ? "stamp-badge accept" : "stamp-badge refuse"}>
                  {p.expect === "success" ? "accepted" : p.expect}
                </span>
              </span>
              <span className={`verdict-cell ${now ? (now.ok ? "ok" : "bad") : "wait"}`}>
                {now ? `${now.ok ? "✓ " : "✗ "}${now.status}${now.reason && now.reason !== "none" ? ` · ${now.reason}` : ""}` : "reading…"}
              </span>
              <a href={explorerTx(p.hash)} target="_blank" rel="noreferrer">
                <code>{p.hash.replace(/^0x/, "").slice(0, 8)}…</code>
              </a>
            </div>
          );
        })}
      </div>
      <ForgeryLab />
    </section>
  );
}

type Sample = { text: string; message: Uint8Array; signature: Uint8Array; publicKey: Uint8Array };

/** Loads the city's real signature from the mined endorsement and the exact text it signed. */
async function loadGenuine(): Promise<Sample> {
  const proof = mined.find((p) => p.expect === "success");
  if (!proof) throw new Error("no mined endorsement");
  const [tx, receipt] = await Promise.all([evm.getTransaction({ hash: proof.hash }), evm.getTransactionReceipt({ hash: proof.hash })]);
  const { args } = decodeFunctionData({ abi, data: tx.input });
  const [merchantId, payee, label, expiry, signature] = args as [string, Address, string, bigint, Hex];
  const text = await evm.readContract({
    address: PINNED_REGISTRY,
    abi,
    functionName: "endorsementText",
    args: [merchantId, payee, label, expiry],
    blockNumber: receipt.blockNumber - 1n,
  });
  const authority = await evm.readContract({ address: PINNED_REGISTRY, abi, functionName: "authority" });
  const [, , publicKey] = await evm.readContract({ address: KEY_STATUS, abi, functionName: "pqcKeyStatus", args: [authority] });
  return {
    text,
    message: new TextEncoder().encode(`qorechain-msg-v1|${COSMOS_CHAIN_ID}|${text}`),
    signature: toBytes(signature),
    publicKey: toBytes(publicKey),
  };
}

const chainVerify = (s: Sample, signature: Uint8Array) =>
  evm.readContract({ address: PQC_VERIFY, abi, functionName: "pqcVerify", args: [toHex(s.publicKey), toHex(signature), toHex(s.message)] });

/** Draws the 4,627 signature bytes as a field; a highlighted cell marks the byte a test changed. */
function SignatureField({ bytes, mark, tone }: { bytes: Uint8Array | null; mark: number | null; tone: "city" | "stranger" }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !bytes) return;
    const cols = 104;
    const rows = Math.ceil(bytes.length / cols);
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(cols, rows);
    for (let i = 0; i < cols * rows; i++) {
      const v = i < bytes.length ? bytes[i] : 0;
      const t = 0.18 + (v / 255) * 0.82;
      const [r, g, b] = tone === "city" ? [16 * t, 148 * t, 95 * t] : [244 * t, 194 * t, 26 * t];
      img.data.set(i === mark ? [255, 72, 62, 255] : i < bytes.length ? [r, g, b, 255] : [0, 0, 0, 0], i * 4);
    }
    ctx.putImageData(img, 0, 0);
  }, [bytes, mark, tone]);
  return <canvas ref={ref} aria-label="ML-DSA-87 signature bytes" />;
}

/** No wallet needed: the same ML-DSA-87 check, run by this browser (@qorechain/pqc) and by the chain (0x0a01). */
function ForgeryLab(): JSX.Element {
  const [sample, setSample] = useState<Sample | null>(null);
  const [shown, setShown] = useState<{ bytes: Uint8Array; mark: number | null; tone: "city" | "stranger" } | null>(null);
  const [rows, setRows] = useState<{ what: string; browser: boolean; chain: boolean | string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    loadGenuine().then(
      (s) => {
        setSample(s);
        setShown({ bytes: s.signature, mark: null, tone: "city" });
      },
      () => setFailed(true),
    );
  }, []);

  async function run(what: string, signature: Uint8Array, browser: boolean): Promise<void> {
    if (!sample) return;
    setBusy(true);
    const chain = await chainVerify(sample, signature).catch(() => "unknown");
    setRows((r) => [{ what, browser, chain }, ...r].slice(0, 6));
    setBusy(false);
  }

  return (
    <div className="lab" id="lab">
      <div className="lab-copy">
        <span className="eyebrow">Forgery lab</span>
        <h2>Try to sign as the city.</h2>
        <p>
          This is the city's real ML-DSA-87 signature, taken from the mined endorsement above, over the exact text it
          signed. Each test checks it twice: in your browser with <code>@qorechain/pqc</code>, and on chain with the{" "}
          <code>pqcVerify</code> precompile against the key <code>pqcKeyStatus</code> returns for the city.
        </p>
        {sample ? <pre className="signed">{sample.text}</pre> : <p className={failed ? "note bad" : "note"}>{failed ? "Could not read the endorsement from diana. Reload to try again." : "Loading the signed text from diana…"}</p>}
      </div>
      <div className="sigcard">
        <span className="field-label">{shown?.tone === "stranger" ? "Your fresh key's signature · 4,627 bytes" : "The city's signature · 4,627 bytes"}</span>
        <SignatureField bytes={shown?.bytes ?? null} mark={shown?.mark ?? null} tone={shown?.tone ?? "city"} />
        <div className="legend">
          <span>one pixel = one byte</span>
          <span>{shown?.mark != null ? `byte ${shown.mark.toLocaleString("en-US")} flipped` : "\u00a0"}</span>
        </div>
        <div className="lab-actions">
          <button
            className="btn"
            disabled={!sample || busy}
            onClick={() => {
              if (!sample) return;
              setShown({ bytes: sample.signature, mark: null, tone: "city" });
              void run("The city's real signature", sample.signature, mldsa87.verify(sample.publicKey, sample.message, sample.signature));
            }}
          >
            Verify the real one
          </button>
          <button
            className="btn ghost"
            disabled={!sample || busy}
            onClick={() => {
              if (!sample) return;
              const flipped = sample.signature.slice();
              const at = Math.floor(Math.random() * flipped.length);
              flipped[at] ^= 1 << Math.floor(Math.random() * 8);
              setShown({ bytes: flipped, mark: at, tone: "city" });
              void run(`One bit flipped at byte ${at.toLocaleString("en-US")}`, flipped, mldsa87.verify(sample.publicKey, sample.message, flipped));
            }}
          >
            Flip one bit
          </button>
          <button
            className="btn ghost"
            disabled={!sample || busy}
            onClick={() => {
              if (!sample) return;
              const mine = mldsa87.keygen();
              const forged = mldsa87.sign(mine.secretKey, sample.message);
              setShown({ bytes: forged, mark: null, tone: "stranger" });
              void run("Same text, signed by a fresh ML-DSA-87 key", forged, mldsa87.verify(mine.publicKey, sample.message, forged));
            }}
          >
            Sign with my own key
          </button>
        </div>
        <div className="lab-results">
          {rows.map((r, i) => (
            <div className="lab-result" key={`${r.what}-${rows.length - i}`}>
              <span>{r.what}</span>
              <span className={`pill ${r.browser ? "yes" : "no"}`}>valid for its key: {r.browser ? "yes" : "no"}</span>
              <span className={`pill ${r.chain === true ? "yes" : "no"}`}>
                chain accepts as city: {r.chain === true ? "yes" : r.chain === false ? "no" : r.chain}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
