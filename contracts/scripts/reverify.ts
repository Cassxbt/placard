/**
 * Re-checks every proof in proofs/diana.json against diana, with no wallet and no keys:
 * each transaction's mined status, the custom error a refusal reverted with (replayed with
 * eth_call at the block before), and that the authority's registered ML-DSA-87 key still
 * matches the hash the registry pinned. Exits non-zero on any mismatch.
 */
import { readFileSync } from "node:fs";
import { BaseError, createPublicClient, decodeErrorResult, http, keccak256, parseAbi, type Hex } from "viem";

const file = JSON.parse(readFileSync(new URL("../proofs/diana.json", import.meta.url), "utf8")) as {
  registry: Hex;
  proofs: { name: string; expect: string; hash: Hex }[];
};
const client = createPublicClient({ transport: http("https://evm-testnet.qore.host") });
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

console.log(failures ? `\n${failures} check(s) failed.` : `\nAll ${file.proofs.length + 1} checks passed against diana.`);
process.exit(failures ? 1 : 0);
