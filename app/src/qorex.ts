import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import {
  getQorexNative,
  hasCapability,
  isQorexIntegrationError,
  qorexSignAndBroadcast,
  type QorexSignAndBroadcastResult,
} from "@qorechain/qorex-types";

import { COSMOS_CHAIN_ID, REST_URL } from "./placard";

export async function connect(): Promise<string> {
  const native = getQorexNative();
  if (!native) throw new Error("QoreX is not installed in this browser.");
  if (!hasCapability(native, "signAndBroadcast")) throw new Error("This QoreX build cannot send transactions. Please update QoreX.");
  await native.enable(COSMOS_CHAIN_ID);
  return (await native.getKey(COSMOS_CHAIN_ID)).bech32Address;
}

/**
 * Pays an endorsed payee on QoreChain's native lane. QoreX shows the decoded transfer, adds the
 * ML-DSA-87 half of the hybrid signature (a page never holds that key) and broadcasts. Works for
 * every QoreX account, including the default coin-118 ones that cannot send on the EVM lane.
 */
export async function pay(from: string, to: string, uqor: bigint, memo: string): Promise<QorexSignAndBroadcastResult> {
  const value = MsgSend.encode(
    MsgSend.fromPartial({ fromAddress: from, toAddress: to, amount: [{ denom: "uqor", amount: uqor.toString() }] }),
  ).finish();
  try {
    return await qorexSignAndBroadcast({
      chainId: COSMOS_CHAIN_ID,
      messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value }],
      memo,
      gasLimit: 300_000,
    });
  } catch (e) {
    if (isQorexIntegrationError(e)) throw new Error(e.message);
    const message = e instanceof Error ? e.message : String(e);
    if (/4001|rejected/i.test(message)) throw new Error("You declined the payment in QoreX. Nothing was sent.");
    if (/qorechain-vladi|network/i.test(message)) throw new Error("Switch QoreX to the testnet (diana), then try again.");
    throw e;
  }
}

/** Parses a QOR amount ("0.5", "12") into uqor exactly, with no floating point. */
export function parseUqor(input: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(input.trim());
  if (!m) return null;
  const uqor = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
  return uqor > 0n ? uqor : null;
}

export function formatQor(uqor: bigint): string {
  const whole = uqor / 1_000_000n;
  const frac = (uqor % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac} QOR` : `${whole} QOR`;
}

export type Confirmation = { height: string; hybrid: boolean; amount: string };

/**
 * Reads a committed transfer back from the chain: what the counter screen trusts, not the wallet's
 * word. Matches sender, recipient and exact amount, and reports whether the chain verified the
 * transaction's ML-DSA-87 signature.
 */
export async function confirm(txHash: string, from: string, payee: string, uqor: bigint): Promise<Confirmation | null> {
  const hash = txHash.replace(/^0x/i, "").toUpperCase();
  const res = await fetch(`${REST_URL}/cosmos/tx/v1beta1/txs/${hash}`).catch(() => null);
  if (!res?.ok) return null;
  const { tx_response: tx } = (await res.json()) as {
    tx_response: { code: number; height: string; events: { type: string; attributes: { key: string; value: string }[] }[] };
  };
  if (tx.code !== 0) return null;
  const attr = (e: (typeof tx.events)[number], k: string) => e.attributes.find((a) => a.key === k)?.value ?? "";
  const amount = `${uqor}uqor`;
  const transfer = tx.events.find(
    (e) => e.type === "transfer" && attr(e, "recipient") === payee && attr(e, "sender") === from && attr(e, "amount") === amount,
  );
  if (!transfer) return null;
  return {
    height: tx.height,
    hybrid: tx.events.some((e) => e.type === "pqc_hybrid_verify" && attr(e, "status") === "verified"),
    amount,
  };
}
