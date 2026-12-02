import { useEffect, useRef, useState } from "react";
import { motion, useInView } from "motion/react";

const LINES: { k: string; v: string; steps: number[] }[] = [
  { k: "", v: "Placard v1", steps: [0] },
  { k: "action", v: "ENDORSE", steps: [0] },
  { k: "chain", v: "qorechain-diana", steps: [1] },
  { k: "evm_chain_id", v: "9800", steps: [1] },
  { k: "registry", v: "0x291a…faf9", steps: [1, 3] },
  { k: "merchant_id", v: "lot-b.meter-7", steps: [0, 3] },
  { k: "revision", v: "2", steps: [2] },
  { k: "payee_qor", v: "qor143pn…dcvt", steps: [0, 3] },
  { k: "replaces_qor", v: "qor143pn…dcvt", steps: [2] },
  { k: "expires_utc", v: "2027-12-02", steps: [0] },
  { k: "label", v: "Lot B meter 7", steps: [0] },
];

const STEPS = [
  {
    title: "The city signs who each terminal pays.",
    body: "One readable text per terminal: the payee in both address forms, a UTC expiry and a label. The city signs it with ML-DSA-87, the FIPS 204 lattice signature, under QoreChain's message-signing domain: the same format QoreX's signArbitrary produces.",
    foot: "ML-DSA-87 · 4,627-byte signature · qorechain-msg-v1",
  },
  {
    title: "The chain checks it. No server, no oracle.",
    body: "PayeeRegistry fetches the city's key from the pqcKeyStatus precompile, requires proven possession and the exact key hash it pinned at deploy, then verifies with pqcVerify. A stolen secp256k1 key signs nothing that counts.",
    foot: "0x0a02 pqcKeyStatus · 0x0a01 pqcVerify · pinned key hash",
  },
  {
    title: "Every signature is good once, for the state it shows.",
    body: "The text names the terminal's next revision. A signature that was never sent, or was overtaken by a revocation, can never be replayed later. Authorization, not just signatures.",
    foot: "revision bound · replays and stale signatures revert",
  },
  {
    title: "Your phone checks before it pays.",
    body: "A Placard code holds only the registry and the terminal id. The app trusts one pinned registry, reads the endorsement on chain, and pays the endorsed account with a hybrid secp256k1 + ML-DSA-87 transfer from QoreX.",
    foot: "pinned registry · MsgSend · read back from chain",
  },
];

function Step({ i, onActive }: { i: number; onActive: (i: number) => void }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { margin: "-35% 0px -35% 0px" });
  useEffect(() => {
    if (inView) onActive(i);
  }, [inView, i, onActive]);
  const s = STEPS[i];
  return (
    <motion.div
      ref={ref}
      className="flow-step"
      initial={{ opacity: 0.6 }}
      animate={{ opacity: inView ? 1 : 0.62 }}
      transition={{ duration: 0.4 }}
    >
      <span className="n">0{i + 1}</span>
      <h3>{s.title}</h3>
      <p>{s.body}</p>
      <code>{s.foot}</code>
    </motion.div>
  );
}

/** A scroll-driven walk through the signed text: each step lights the lines it is about. */
export function Flow(): JSX.Element {
  const [active, setActive] = useState(0);
  return (
    <section className="flow" id="how">
      <div className="flow-sticky">
        <div className="doc">
          <div className="doc-head">
            <span>What the city signs</span>
            <span className="mono">qorechain-msg-v1|qorechain-diana|…</span>
          </div>
          <pre>
            {LINES.map((l, idx) => (
              <motion.span
                key={idx}
                className="doc-line"
                animate={{
                  opacity: l.steps.includes(active) ? 1 : 0.32,
                  backgroundColor: l.steps.includes(active) ? "rgba(244,194,26,0.10)" : "rgba(0,0,0,0)",
                }}
                transition={{ duration: 0.35 }}
              >
                {l.k ? (
                  <>
                    <b>{l.k}</b>={l.v}
                  </>
                ) : (
                  <b>{l.v}</b>
                )}
              </motion.span>
            ))}
          </pre>
          <motion.div className="doc-verdict" key={active} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
            {["Signed with the city's ML-DSA-87 key", "pqcVerify → true · key hash matches", "revision 2 → 3 · old signatures dead", "endorsed · paid · hybrid-verified"][active]}
          </motion.div>
        </div>
      </div>
      <div className="flow-steps">
        {STEPS.map((_, i) => (
          <Step key={i} i={i} onActive={setActive} />
        ))}
      </div>
    </section>
  );
}

/** Fades and lifts children into place the first time they scroll into view. */
export function Reveal({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }): JSX.Element {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.7, delay, ease: [0.2, 0.7, 0.2, 1] }}
    >
      {children}
    </motion.div>
  );
}
