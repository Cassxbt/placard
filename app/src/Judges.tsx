import { useEffect, useState } from "react";
import { mldsa87 } from "@qorechain/pqc";
import { BaseError, decodeErrorResult, decodeFunctionData, keccak256, parseAbi, toBytes, toHex, type Address, type Hex } from "viem";

import proofs from "../../contracts/proofs/diana.json";
import { COSMOS_CHAIN_ID, PINNED_REGISTRY, REST_URL, evm, explorerTx } from "./placard";

type Proof = { name: string; expect: string; hash: Hex };
type Payment = { name: string; hash: string };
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

async function recheckPayment(hash: string): Promise<Live> {
  const res = await fetch(`${REST_URL}/cosmos/tx/v1beta1/txs/${hash.replace(/^0x/i, "").toUpperCase()}`);
  if (!res.ok) return { status: "unknown", ok: false };
  const { tx_response: tx } = (await res.json()) as { tx_response: { code: number; events: { type: string; attributes: { key: string; value: string }[] }[] } };
  const hybrid = tx.events.some((e) => e.type === "pqc_hybrid_verify" && e.attributes.some((a) => a.key === "status" && a.value === "verified"));
  return { status: tx.code === 0 ? (hybrid ? "success, ML-DSA-87 verified" : "success, no ML-DSA-87") : `code ${tx.code}`, ok: tx.code === 0 && hybrid };
}

async function keyLine(account: Address, pinned?: Hex): Promise<string> {
  const [registered, algorithm, publicKey, proven] = await evm.readContract({ address: KEY_STATUS, abi, functionName: "pqcKeyStatus", args: [account] });
  const parts = [
    registered ? "registered" : "NOT registered",
    algorithm === 1 ? "ML-DSA-87" : `algorithm ${algorithm}`,
    `${toBytes(publicKey).length} bytes`,
    proven ? "possession proven" : "possession NOT proven",
  ];
  if (pinned) parts.push(keccak256(publicKey) === pinned ? "matches the hash the registry pinned" : "DOES NOT match the pinned hash");
  return parts.join(", ");
}

export function Judges(): JSX.Element {
  const [live, setLive] = useState<Record<string, Live>>({});
  const [keys, setKeys] = useState<{ authority: string; payee: string }>({ authority: "reading…", payee: "reading…" });

  useEffect(() => {
    for (const p of mined) {
      recheck(p).then(
        (r) => setLive((s) => ({ ...s, [p.hash]: r })),
        () => setLive((s) => ({ ...s, [p.hash]: { status: "unknown", ok: false } })),
      );
    }
    for (const p of payments) {
      recheckPayment(p.hash).then(
        (r) => setLive((s) => ({ ...s, [p.hash]: r })),
        () => setLive((s) => ({ ...s, [p.hash]: { status: "unknown", ok: false } })),
      );
    }
    (async () => {
      const [authority, pinned] = await Promise.all([
        evm.readContract({ address: PINNED_REGISTRY, abi, functionName: "authority" }),
        evm.readContract({ address: PINNED_REGISTRY, abi, functionName: "authorityKeyHash" }),
      ]);
      setKeys({ authority: await keyLine(authority, pinned), payee: await keyLine(proofs.payee as Address) });
    })().catch(() => setKeys({ authority: "unknown (read failed)", payee: "unknown (read failed)" }));
  }, []);

  const passed = Object.values(live).filter((l) => l.ok).length;
  const total = mined.length + payments.length;

  return (
    <section>
      <p>
        Every row is a transaction on diana. Status and revert reason are read from the chain when this page loads, not
        from its build. A failed read shows as unknown, never as proven.
      </p>
      <p className="summary">
        {passed} of {total} transactions behave as claimed, checked live.
      </p>
      <dl>
        <dt>City's key (0x0a02)</dt>
        <dd>{keys.authority}</dd>
        <dt>Payee's key (0x0a02)</dt>
        <dd>{keys.payee}</dd>
      </dl>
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
          {[...mined.map((p) => ({ ...p, kind: "evm" })), ...payments.map((p) => ({ ...p, expect: "success", kind: "native" }))].map((p) => {
            const now = live[p.hash];
            return (
              <tr key={p.hash}>
                <td>{p.name}</td>
                <td>{p.expect === "success" ? "accepted" : `refused: ${p.expect}`}</td>
                <td className={now ? (now.ok ? "ok" : "bad") : "muted"}>
                  {now ? `${now.status}${now.reason && now.reason !== "none" ? ` (${now.reason})` : ""}` : "reading…"}
                </td>
                <td>
                  <a href={explorerTx(p.hash)} target="_blank" rel="noreferrer">
                    <code>{p.hash.slice(0, 10)}…</code>
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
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

/** No wallet needed: the same ML-DSA-87 check, run by this browser (@qorechain/pqc) and by the chain (0x0a01). */
function ForgeryLab(): JSX.Element {
  const [sample, setSample] = useState<Sample | null>(null);
  const [rows, setRows] = useState<{ what: string; browser: boolean; chain: boolean | string }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadGenuine().then(setSample, () => setSample(null));
  }, []);

  async function run(what: string, signature: Uint8Array, browser: boolean): Promise<void> {
    if (!sample) return;
    setBusy(true);
    const chain = await chainVerify(sample, signature).catch(() => "unknown");
    setRows((r) => [...r, { what, browser, chain }]);
    setBusy(false);
  }

  return (
    <div className="lab">
      <h2>Try a forgery yourself</h2>
      <p className="muted">
        This takes the city's real ML-DSA-87 signature from the mined endorsement above and checks it twice: in your
        browser with <code>@qorechain/pqc</code>, and on chain with the <code>pqcVerify</code> precompile, against the
        city's key from <code>pqcKeyStatus</code>.
      </p>
      {sample ? <pre className="signed">{sample.text}</pre> : <p className="muted">Loading the signed text from chain…</p>}
      <div className="row wrap">
        <button disabled={!sample || busy} onClick={() => sample && run("The city's real signature", sample.signature, mldsa87.verify(sample.publicKey, sample.message, sample.signature))}>
          Check the real signature
        </button>
        <button
          disabled={!sample || busy}
          onClick={() => {
            if (!sample) return;
            const flipped = sample.signature.slice();
            flipped[Math.floor(Math.random() * flipped.length)] ^= 1;
            void run("The real signature with one bit flipped", flipped, mldsa87.verify(sample.publicKey, sample.message, flipped));
          }}
        >
          Flip one bit
        </button>
        <button
          disabled={!sample || busy}
          onClick={() => {
            if (!sample) return;
            const mine = mldsa87.keygen();
            const forged = mldsa87.sign(mine.secretKey, sample.message);
            void run("Same text, signed with a fresh ML-DSA-87 key of your own", forged, mldsa87.verify(mine.publicKey, sample.message, forged));
          }}
        >
          Sign it with my own key
        </button>
      </div>
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Signature</th>
              <th>Valid for its own key (browser)</th>
              <th>Accepted as the city (chain)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{r.what}</td>
                <td>{r.browser ? "yes" : "no"}</td>
                <td className={r.chain === true ? "ok" : "bad"}>{r.chain === true ? "yes" : r.chain === false ? "no" : r.chain}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
