import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { usePublicUrl } from "../../api/config";

export function joinUrl(baseUrl: string, pin: string): string {
  return `${baseUrl}/join?pin=${pin}`;
}

export function JoinQrCode({ pin }: { pin: string }) {
  const baseUrl = usePublicUrl();
  const [source, setSource] = useState<string | null>(null);

  useEffect(() => {
    if (!baseUrl) return;
    let cancelled = false;
    QRCode.toDataURL(joinUrl(baseUrl, pin), {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 320,
      color: { dark: "#07060f", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setSource(url);
      })
      .catch(() => {
        if (!cancelled) setSource(null);
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, pin]);

  if (!source) return null;
  return (
    <figure className="join-qr">
      <img src={source} width={320} height={320} alt={`QR code pour rejoindre la partie ${pin}`} />
      <figcaption className="hint">Scanne pour rejoindre</figcaption>
    </figure>
  );
}
