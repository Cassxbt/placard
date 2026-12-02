/**
 * Re-checks every proof in proofs/diana.json against diana, with no wallet and no keys:
 * that each transaction went to the pinned registry, its mined status, the custom error a refusal
 * reverted with (replayed with eth_call at the block before), that the authority's ML-DSA-87 key
 * (2,592 bytes, possession proven) still matches the hash the registry pinned, that the payee's
 * key is registered and proven, and that each QoreX payment is the transfer claimed and was
 * verified hybrid by the chain. Exits non-zero on any mismatch.
 */
import { readFileSync } from "node:fs";
import { BaseError, createPublicClient, decodeErrorResult, fallback, http, keccak256, parseAbi, type Hex } from "viem";

const file = JSON.parse(readFileSync(new URL("../proofs/diana.json", import.meta.url), "utf8")) as {
  registry: Hex;
  payee: Hex;
  proofs: { name: string; expect: string; hash: Hex }[];
  payments?: { name: string; hash: string; from: string; to: string; amount: string }[];
};
const client = createPublicClient({
  transport: fallback([http("https://evm-testnet.qore.host"), http("https://evm-testnet-2.qore.host")], { retryCount: 2 }),
});
const abi = parseAbi([
  "function authority() view returns (address)",
  "function authorityKeyHash() view returns (bytes32)",
  "function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)",
  "error BadMerchantId()", "error BadLabel()", "error ZeroPayee()", "error EndorsementExpired()",
  "error ExpiryTooFar()", "error NotEndorsed()", "error EndorsementRevoked()", "error PrecompileUnavailable()",
  "error KeyNotRegistered()", "error KeyNotProven()", "error KeyChanged()", "error BadPqcSignature()",
  "error PayeeChanged()", "error ZeroAmount()", "error PaymentFailed()",
]);

const size = (hex: Hex) => (hex.length - 2) / 2;

/** diana's two REST nodes, tried in turn: either one going down should not fail the check. */
async function txOverRest(hash: string): Promise<Response> {
  let last: Response | undefined;
  for (const base of ["https://api-testnet.qore.host", "https://api-testnet-2.qore.host"]) {
    last = await fetch(`${base}/cosmos/tx/v1beta1/txs/${hash}`).catch(() => undefined);
    if (last?.ok) return last;
  }
  return last ?? new Response(null, { status: 503 });
}

let failures = 0;
const report = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
};

const authority = await client.readContract({ address: file.registry, abi, functionName: "authority" });
const pinned = await client.readContract({ address: file.registry, abi, functionName: "authorityKeyHash" });
const [registered, algorithm, key, proven] = await client.readContract({
  address: "0x0000000000000000000000000000000000000a02",
  abi,
  functionName: "pqcKeyStatus",
  args: [authority],
});
report(
  registered && algorithm === 1 && size(key) === 2592 && proven && keccak256(key) === pinned,
  `authority ${authority}: ML-DSA-87 key (${size(key)} bytes) registered, possession proven, matches pinned ${pinned.slice(0, 10)}…`,
);

const [payeeRegistered, payeeAlgorithm, payeeKey, payeeProven] = await client.readContract({
  address: "0x0000000000000000000000000000000000000a02",
  abi,
  functionName: "pqcKeyStatus",
  args: [file.payee],
});
report(
  payeeRegistered && payeeAlgorithm === 1 && size(payeeKey) === 2592 && payeeProven,
  `payee ${file.payee}: ML-DSA-87 key (${size(payeeKey)} bytes) registered, possession proven`,
);

for (const p of file.proofs) {
  const [receipt, tx] = await Promise.all([client.getTransactionReceipt({ hash: p.hash }), client.getTransaction({ hash: p.hash })]);
  if (tx.to?.toLowerCase() !== file.registry.toLowerCase()) {
    report(false, `${p.name}: sent to ${tx.to}, not the registry ${p.hash}`);
    continue;
  }
  if (p.expect === "success") {
    report(receipt.status === "success", `${p.name}: ${receipt.status} ${p.hash}`);
    continue;
  }
  let reason = "none";
  try {
    await client.call({ to: tx.to!, data: tx.input, account: tx.from, value: tx.value, gas: tx.gas, blockNumber: receipt.blockNumber - 1n });
  } catch (e) {
    const data = (e as BaseError).walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: Hex } | null;
    if (data?.data) reason = decodeErrorResult({ abi, data: data.data }).errorName;
  }
  report(receipt.status === "reverted" && reason === p.expect, `${p.name}: ${receipt.status} (${reason}) ${p.hash}`);
}

for (const p of file.payments ?? []) {
  const res = await txOverRest(p.hash);
  const tx = res.ok ? ((await res.json()) as { tx_response: { code: number; events: { type: string; attributes: { key: string; value: string }[] }[] } }).tx_response : null;
  const has = (type: string, pairs: Record<string, string>) =>
    tx?.events.some((e) => e.type === type && Object.entries(pairs).every(([k, v]) => e.attributes.some((a) => a.key === k && a.value === v))) ?? false;
  const ok = tx?.code === 0 && has("transfer", { sender: p.from, recipient: p.to, amount: p.amount }) && has("pqc_hybrid_verify", { status: "verified" });
  report(ok, `${p.name}: ${ok ? "transfer matches, ML-DSA-87 verified by the chain" : "mismatch"} ${p.hash}`);
}

const total = file.proofs.length + (file.payments?.length ?? 0) + 2;
console.log(failures ? `\n${failures} check(s) failed.` : `\nAll ${total} checks passed against diana.`);
process.exit(failures ? 1 : 0);
