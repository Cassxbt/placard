/**
 * Mines Placard's evidence on diana: one genuine endorsement and every refusal the
 * registry is built to make, each as a real transaction with its hash and outcome.
 * Refusals are sent with an explicit gas limit so they are mined as reverts instead of
 * being dropped at estimation. Results go to proofs/diana.json for /judges and reverify.
 *
 *   npx tsx --env-file=.env scripts/prove.ts <registry>
 *
 * The relay (PRIVATE_KEY) needs a live EVM window; the authority's keys are read from
 * PLACARD_KEYS_DIR (default ../../build/.keys) and never leave this machine.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  defineChain,
  http,
  keccak256,
  parseAbi,
  toHex,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { pqcSign, unifiedAccountFromSeed } from "@qorechain/sdk";

const registry = process.argv[2] as Hex;
if (!/^0x[0-9a-fA-F]{40}$/.test(registry ?? "")) throw new Error("usage: prove.ts <registry address>");

const diana = defineChain({
  id: 9800,
  name: "QoreChain diana",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
});
const CHAIN_ID = "qorechain-diana";
const GAS = 1_500_000n;

const abi = parseAbi([
  "function endorse(string,address,string,uint64,bytes32,bytes)",
  "function revoke(string,bytes32,bytes)",
  "function payEndorsed(string) payable",
  "function endorsementText(string,address,string,uint64,bytes32) view returns (string)",
  "function revocationText(string,bytes32) view returns (string)",
  "error BadMerchantId()",
  "error BadLabel()",
  "error ZeroPayee()",
  "error EndorsementExpired()",
  "error NonceUsed()",
  "error NotEndorsed()",
  "error EndorsementRevoked()",
  "error PrecompileUnavailable()",
  "error KeyNotRegistered()",
  "error KeyNotProven()",
  "error KeyChanged()",
  "error BadPqcSignature()",
  "error PaymentFailed()",
]);

const keysDir = process.env.PLACARD_KEYS_DIR ?? new URL("../../../build/.keys/", import.meta.url).pathname;
const authorityJson = JSON.parse(readFileSync(`${keysDir}/authority.json`, "utf8"))[0];
const authority = unifiedAccountFromSeed(Buffer.from(authorityJson.private_key.slice(2), "hex"), {
  recoveryCode: readFileSync(`${keysDir}/authority.qrc`, "utf8").trim(),
});
const authorityClassical = privateKeyToAccount(authorityJson.private_key as Hex);

const relay = privateKeyToAccount(process.env.PRIVATE_KEY as Hex);
const publicClient = createPublicClient({ chain: diana, transport: http() });
const wallet = createWalletClient({ chain: diana, account: relay, transport: http() });

const encoder = new TextEncoder();
const signAsAuthority = (text: string): Hex =>
  toHex(pqcSign(authority.pqc.secretKey, encoder.encode(`qorechain-msg-v1|${CHAIN_ID}|${text}`)));

type Proof = { name: string; expect: "success" | string; hash: Hex; status: string; error?: string };
const proofs: Proof[] = [];

async function send(name: string, expect: Proof["expect"], functionName: string, args: readonly unknown[], value = 0n) {
  const hash = await wallet.writeContract({ address: registry, abi, functionName, args, value, gas: GAS } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  let error: string | undefined;
  if (receipt.status === "reverted") {
    try {
      await publicClient.call({ to: registry, data: (await publicClient.getTransaction({ hash })).input, account: relay.address, value, blockNumber: receipt.blockNumber - 1n });
    } catch (e) {
      const data = (e as { cause?: { data?: Hex }; data?: Hex }).cause?.data ?? (e as { data?: Hex }).data;
      if (data) error = decodeErrorResult({ abi, data }).errorName;
    }
  }
  const proof = { name, expect, hash, status: receipt.status, error };
  const ok = expect === "success" ? receipt.status === "success" : receipt.status === "reverted" && error === expect;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${receipt.status}${error ? ` (${error})` : ""} ${hash}`);
  proofs.push(proof);
  return ok;
}

const nonce = (label: string): Hex => keccak256(toHex(`placard:${registry}:${label}`));
const year = BigInt(Math.floor(Date.now() / 1000) + 365 * 86400);
const payee = process.env.PLACARD_PAYEE as Hex;
const attacker = privateKeyToAccount(keccak256(toHex("placard demo attacker, never funded"))).address;
const terminal = "lot-a.meter-12";
const label = "Lot A meter 12";

const read = (functionName: "endorsementText" | "revocationText", args: readonly unknown[]) =>
  publicClient.readContract({ address: registry, abi, functionName, args } as never) as Promise<string>;

const endorseText = await read("endorsementText", [terminal, payee, label, year, nonce("endorse-1")]);
const genuine = signAsAuthority(endorseText);

const results = [
  await send("Genuine endorsement by the city", "success", "endorse", [terminal, payee, label, year, nonce("endorse-1"), genuine]),
  await send("Replay of the same endorsement", "NonceUsed", "endorse", [terminal, payee, label, year, nonce("endorse-1"), genuine]),
  await send("City's signature moved to the attacker's account", "BadPqcSignature", "endorse", [terminal, attacker, label, year, nonce("attack-1"), genuine]),
  await send("Forged signature (random bytes)", "BadPqcSignature", "endorse", [terminal, attacker, label, year, nonce("attack-2"), toHex(crypto.getRandomValues(new Uint8Array(4627)))]),
  await send(
    "Valid secp256k1 signature from the city's classical key",
    "BadPqcSignature",
    "endorse",
    [terminal, attacker, label, year, nonce("attack-3"),
      await authorityClassical.signMessage({ message: await read("endorsementText", [terminal, attacker, label, year, nonce("attack-3")]) })],
  ),
  await send("Endorsement with a spoofed line in the label", "BadLabel", "endorse", [terminal, attacker, "Lot A\npayee_qor=qor1attacker", year, nonce("attack-4"), genuine]),
];

const revokeText = await read("revocationText", [terminal, nonce("revoke-1")]);
results.push(
  await send("Payment to an endorsed terminal", "success", "payEndorsed", [terminal], 10n ** 15n),
  await send("Revocation by the city", "success", "revoke", [terminal, nonce("revoke-1"), signAsAuthority(revokeText)]),
  await send("Payment to the revoked terminal", "EndorsementRevoked", "payEndorsed", [terminal], 10n ** 15n),
  await send("Payment to a terminal the city never endorsed", "NotEndorsed", "payEndorsed", ["lot-z.meter-404"], 10n ** 15n),
);

const liveText = await read("endorsementText", ["lot-b.meter-7", payee, "Lot B meter 7", year, nonce("endorse-2")]);
results.push(
  await send("Endorsement that stays live for the demo", "success", "endorse", ["lot-b.meter-7", payee, "Lot B meter 7", year, nonce("endorse-2"), signAsAuthority(liveText)]),
);

mkdirSync(new URL("../proofs/", import.meta.url), { recursive: true });
writeFileSync(
  new URL("../proofs/diana.json", import.meta.url),
  JSON.stringify({ chain: CHAIN_ID, evmChainId: 9800, registry, authority: authority.cosmos, payee, provedAt: new Date().toISOString(), proofs }, null, 2) + "\n",
);
if (results.includes(false)) process.exit(1);
