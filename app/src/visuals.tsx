import { useEffect, useState } from "react";
import QRCode from "qrcode";

import { ATTACKER_QOR, evm, placardCode } from "./placard";

/** The city's seal: guilloche rings around a lattice mark, the visual stand-in for its ML-DSA-87 key. */
export function Seal({ size = 30, color = "currentColor" }: { size?: number; color?: string }): JSX.Element {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden>
      <circle cx="32" cy="32" r="30" fill="none" stroke={color} strokeWidth="2.5" />
      <circle cx="32" cy="32" r="25" fill="none" stroke={color} strokeWidth="1" strokeDasharray="2 2.6" />
      {Array.from({ length: 9 }, (_, i) => (
        <circle key={i} cx={32 + 6 * Math.cos((i * 2 * Math.PI) / 9)} cy={32 + 6 * Math.sin((i * 2 * Math.PI) / 9)} r="12" fill="none" stroke={color} strokeWidth="0.9" opacity="0.7" />
      ))}
      <rect x="27" y="27" width="10" height="10" rx="1.5" fill={color} />
    </svg>
  );
}

export function useQr(text: string): string {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(text, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0b0e13", light: "#00000000" } }).then(
      (s) => live && setSvg(s),
    );
    return () => {
      live = false;
    };
  }, [text]);
  return svg;
}

/** A parking meter whose genuine code gets covered by a scammer's sticker, which the city's seal refuses. */
export function MeterScene(): JSX.Element {
  const real = useQr(placardCode("lot-b.meter-7"));
  const fake = useQr(ATTACKER_QOR);
  return (
    <div className="scene" aria-label="A scammer's QR sticker placed over a city parking meter is refused">
      <div className="post" />
      <div className="meter-head">
        <div className="sticker real">
          <div className="sticker-band" />
          <div className="qr" dangerouslySetInnerHTML={{ __html: real }} />
          <div className="cap">
            Pay with Placard<small>lot-b.meter-7</small>
          </div>
        </div>
        <div className="sticker fake">
          <div className="qr" dangerouslySetInnerHTML={{ __html: fake }} />
          <div className="cap">
            SCAN TO PAY<small>qor1zf45…glfr</small>
          </div>
        </div>
        <div className="stamp">
          REFUSED<small>NOT ENDORSED BY THE CITY</small>
        </div>
      </div>
      <div className="phone-chip">
        <i>!</i>
        <div>
          <b>Do not pay.</b>
          <span>This is a bare address. Nothing was sent.</span>
        </div>
      </div>
      <p className="caption">Loop: the sticker a scammer prints, and what Placard does with it.</p>
    </div>
  );
}

/** Diana's head block, polled, so the page visibly runs against the live chain. */
export function useBlockHeight(): bigint | null {
  const [height, setHeight] = useState<bigint | null>(null);
  useEffect(() => {
    let live = true;
    const tick = () => evm.getBlockNumber().then((h) => live && setHeight(h), () => undefined);
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  return height;
}

export function Check(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 12.5l5 5L20 6.5" />
    </svg>
  );
}

export function Cross(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
