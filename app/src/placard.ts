import { createPublicClient, defineChain, fallback, getAddress, http, parseAbi, type Address } from "viem";

import proofs from "../../contracts/proofs/diana.json";

export const COSMOS_CHAIN_ID = "qorechain-diana";
export const REST_URL = "https://api-testnet.qore.host";
export const EVM_RPC_URLS = ["https://evm-testnet.qore.host", "https://evm-testnet-2.qore.host"];
/** The official explorer; `?network=testnet` makes a clean browser open diana, not mainnet. */
export const explorerTx = (hash: string) => `https://explore.qore.network/tx/${hash}?network=testnet`;
/** The demo attacker's account (derived from a public phrase, never funded). */
export const ATTACKER_QOR = "qor1zf45y2l7hvzlc8css9xa4x7jn4kej7qtlfglfr";

/** The one registry this app trusts. A code naming any other registry is refused before any lookup. */
export const PINNED_REGISTRY: Address = getAddress(proofs.registry);
/** The authority whose ML-DSA-87 key the pinned registry checks. */
export const PINNED_AUTHORITY = proofs.authority;

export const diana = defineChain({
  id: 9800,
  name: "QoreChain diana",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: EVM_RPC_URLS } },
});

/** Both public diana nodes, so one node having a bad minute does not blank the page. */
export const evm = createPublicClient({ chain: diana, transport: fallback(EVM_RPC_URLS.map((u) => http(u)), { retryCount: 2 }) });

export const registryAbi = parseAbi([
  "function lookup(string) view returns (uint8 status, address payee, string payeeQor, string label, uint64 expiry)",
  "function authority() view returns (address)",
  "function authorityKeyHash() view returns (bytes32)",
  "function toQor(address) pure returns (string)",
]);

const STATUS = [
  "Ok",
  "BadMerchantId",
  "BadLabel",
  "ZeroPayee",
  "EndorsementExpired",
  "ExpiryTooFar",
  "NotEndorsed",
  "EndorsementRevoked",
  "PrecompileUnavailable",
  "KeyNotRegistered",
  "KeyNotProven",
  "KeyChanged",
  "BadPqcSignature",
] as const;
export type Status = (typeof STATUS)[number];

const CODE = /^placard:v1:(0x[0-9a-fA-F]{40}):([a-z0-9._-]{1,64})$/;

export type Scan =
  | { kind: "placard"; registry: Address; merchantId: string }
  | { kind: "raw-address"; text: string }
  | { kind: "unknown"; text: string };

/** What a scanned code claims to be, before anything is trusted. */
export function parseScan(raw: string): Scan {
  const text = raw.trim();
  const m = CODE.exec(text);
  if (m) return { kind: "placard", registry: getAddress(m[1]), merchantId: m[2] };
  if (/^(qor1[02-9ac-hj-np-z]{38}|0x[0-9a-fA-F]{40})$/.test(text)) return { kind: "raw-address", text };
  return { kind: "unknown", text };
}

export function placardCode(merchantId: string, registry: Address = PINNED_REGISTRY): string {
  return `placard:v1:${registry.toLowerCase()}:${merchantId}`;
}

export type Verdict =
  | { ok: true; merchantId: string; payee: Address; payeeQor: string; label: string; expiry: Date }
  | { ok: false; reason: string; detail?: string };

/** The whole trust decision a payer's phone makes after a scan. */
export async function verify(scan: Scan): Promise<Verdict> {
  if (scan.kind === "raw-address") {
    return {
      ok: false,
      reason: "This is a bare address, not a Placard code.",
      detail: "Anyone can print an address. Nothing says the city stands behind it, so Placard will not pay it.",
    };
  }
  if (scan.kind === "unknown") {
    return { ok: false, reason: "Not a Placard code.", detail: "Placard codes start with placard:v1:" };
  }
  if (scan.registry !== PINNED_REGISTRY) {
    return {
      ok: false,
      reason: "This code points to a registry the city does not run.",
      detail: `It names ${scan.registry}. Anyone can deploy a registry and endorse themselves in it; this app trusts only ${PINNED_REGISTRY}.`,
    };
  }
  const [status, payee, payeeQor, label, expiry] = await evm.readContract({
    address: PINNED_REGISTRY,
    abi: registryAbi,
    functionName: "lookup",
    args: [scan.merchantId],
  });
  const name = STATUS[status] ?? "Unknown";
  if (name === "NotEndorsed") return { ok: false, reason: "The city has not endorsed this terminal.", detail: scan.merchantId };
  if (name === "EndorsementRevoked") return { ok: false, reason: "The city has revoked this terminal.", detail: `It last paid ${payeeQor}.` };
  if (name === "EndorsementExpired") return { ok: false, reason: "This terminal's endorsement has expired.", detail: scan.merchantId };
  if (name !== "Ok") return { ok: false, reason: `Registry answered ${name}.` };
  return { ok: true, merchantId: scan.merchantId, payee, payeeQor, label, expiry: new Date(Number(expiry) * 1000) };
}
