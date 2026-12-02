/**
 * Re-checks every proof in proofs/diana.json against diana, with no wallet and no keys:
 * each transaction's mined status, the custom error a refusal reverted with (replayed with
 * eth_call at the block before), and that the authority's registered ML-DSA-87 key still
 * matches the hash the registry pinned. Exits non-zero on any mismatch.
 */
import { readFileSync } from "node:fs";
import { BaseError, createPublicClient, decodeErrorResult, fallback, http, keccak256, parseAbi, type Hex } from "viem";

const file = JSON.parse(readFileSync(new URL("../proofs/diana.json", import.meta.url), "utf8")) as {
  registry: Hex;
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
  registered && algorithm === 1 && proven && keccak256(key) === pinned,
  `authority ${authority}: ML-DSA-87 key registered, possession proven, matches pinned ${pinned.slice(0, 10)}…`,
);

for (const p of file.proofs) {
  const receipt = await client.getTransactionReceipt({ hash: p.hash });
  if (p.expect === "success") {
    report(receipt.status === "success", `${p.name}: ${receipt.status} ${p.hash}`);
    continue;
  }
  const tx = await client.getTransaction({ hash: p.hash });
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
  const res = await fetch(`https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/${p.hash}`);
  const tx = res.ok ? ((await res.json()) as { tx_response: { code: number; events: { type: string; attributes: { key: string; value: string }[] }[] } }).tx_response : null;
  const has = (type: string, pairs: Record<string, string>) =>
    tx?.events.some((e) => e.type === type && Object.entries(pairs).every(([k, v]) => e.attributes.some((a) => a.key === k && a.value === v))) ?? false;
  const ok = tx?.code === 0 && has("transfer", { sender: p.from, recipient: p.to, amount: p.amount }) && has("pqc_hybrid_verify", { status: "verified" });
  report(ok, `${p.name}: ${ok ? "transfer matches, ML-DSA-87 verified by the chain" : "mismatch"} ${p.hash}`);
}

const total = file.proofs.length + (file.payments?.length ?? 0) + 1;
console.log(failures ? `\n${failures} check(s) failed.` : `\nAll ${total} checks passed against diana.`);
process.exit(failures ? 1 : 0);
