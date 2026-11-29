"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** Draws a QR code as SVG. Black on white with a quiet zone, whatever the theme, so every banking app can read it. */
export function Qr({ text, label, size = 260 }: { text: string; label: string; size?: number }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#000000", light: "#ffffff" } })
      .then((s) => { if (live) setSvg(s); })
      .catch(() => { if (live) setSvg(""); });
    return () => { live = false; };
  }, [text]);
  return <div className="qr" role="img" aria-label={label} style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
