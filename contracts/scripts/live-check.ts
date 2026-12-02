import { readFileSync } from "node:fs";
import { createPublicClient, http, parseAbi, toHex, keccak256, type Hex } from "viem";
import { pqcSign, unifiedAccountFromSeed } from "@qorechain/sdk";

const REGISTRY = process.argv[2] as Hex;
const keys = new URL("../../../build/.keys/", import.meta.url);
const authorityKey = JSON.parse(readFileSync(new URL("authority.json", keys), "utf8"))[0].private_key as string;
const authority = unifiedAccountFromSeed(Buffer.from(authorityKey.slice(2), "hex"), {
  recoveryCode: readFileSync(new URL("authority.qrc", keys), "utf8").trim(),
});

const abi = parseAbi([
  "function endorsementText(string,address,string,uint64,bytes32) view returns (string)",
  "function checkEndorse(string,address,string,uint64,bytes32,bytes) view returns (uint8)",
]);
const client = createPublicClient({ transport: http("https://evm-testnet.qore.host") });

const args = ["lot-a.meter-12", "0xDF4b91d2282FfC7b202D64BA48a6D4E23ccD939B", "Lot A meter 12", BigInt(Math.floor(Date.now() / 1000) + 30 * 86400), keccak256(toHex("placard-live-check"))] as const;
const text = await client.readContract({ address: REGISTRY, abi, functionName: "endorsementText", args });
const signed = new Uint8Array([...new TextEncoder().encode("qorechain-msg-v1|qorechain-diana|"), ...new TextEncoder().encode(text)]);
const sig = pqcSign(authority.pqc.secretKey, signed);
const flipped = sig.slice();
flipped[100] ^= 1;

const check = (s: Uint8Array) => client.readContract({ address: REGISTRY, abi, functionName: "checkEndorse", args: [...args, toHex(s)] });
console.log(text, "\n---");
console.log("signature bytes:", sig.length);
console.log("genuine  ->", await check(sig), "(0 = Ok)");
console.log("flipped  ->", await check(flipped), "(12 = BadSignature)");
