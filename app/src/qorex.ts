import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";

import { COSMOS_CHAIN_ID, REST_URL } from "./placard";

type BroadcastResult = { txHash: string; code: number; height?: number; shield?: string };

interface QorexNative {
  capabilities?: string[];
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string; name?: string }>;
  signAndBroadcast(request: {
    chainId: string;
    messages: { typeUrl: string; value: Uint8Array }[];
    memo?: string;
    gasLimit?: number;
  }): Promise<BroadcastResult>;
}

declare global {
  interface Window {
    qorex?: { native?: QorexNative };
  }
}

function wallet(): QorexNative {
  const native = window.qorex?.native;
  if (!native) throw new Error("QoreX is not installed in this browser.");
  if (native.capabilities && !native.capabilities.includes("signAndBroadcast")) {
    throw new Error("This QoreX build cannot send transactions. Please update QoreX.");
  }
  return native;
}

export async function connect(): Promise<string> {
  const native = wallet();
  await native.enable(COSMOS_CHAIN_ID);
  return (await native.getKey(COSMOS_CHAIN_ID)).bech32Address;
}

/**
 * Pays an endorsed payee on QoreChain's native lane. QoreX shows the decoded transfer, adds the
 * ML-DSA-87 half of the hybrid signature (a page never holds that key) and broadcasts. Works for
 * every QoreX account, including the default coin-118 ones that cannot send on the EVM lane.
 */
export async function pay(from: string, to: string, uqor: bigint, memo: string): Promise<BroadcastResult> {
  const value = MsgSend.encode(
    MsgSend.fromPartial({ fromAddress: from, toAddress: to, amount: [{ denom: "uqor", amount: uqor.toString() }] }),
  ).finish();
  return wallet().signAndBroadcast({
    chainId: COSMOS_CHAIN_ID,
    messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value }],
    memo,
    gasLimit: 300_000,
  });
}

export type Confirmation = { height: string; hybrid: boolean; recipient: string; amount: string };

/** Reads a committed transfer back from the chain: what the counter screen trusts, not the wallet's word. */
export async function confirm(txHash: string, payee: string): Promise<Confirmation | null> {
  const res = await fetch(`${REST_URL}/cosmos/tx/v1beta1/txs/${txHash}`);
  if (!res.ok) return null;
  const { tx_response: tx } = (await res.json()) as {
    tx_response: { code: number; height: string; events: { type: string; attributes: { key: string; value: string }[] }[] };
  };
  if (tx.code !== 0) return null;
  const attr = (e: (typeof tx.events)[number], k: string) => e.attributes.find((a) => a.key === k)?.value ?? "";
  const transfer = tx.events.find((e) => e.type === "transfer" && attr(e, "recipient") === payee);
  if (!transfer) return null;
  return {
    height: tx.height,
    hybrid: tx.events.some((e) => e.type === "pqc_hybrid_verify"),
    recipient: payee,
    amount: attr(transfer, "amount"),
  };
}
