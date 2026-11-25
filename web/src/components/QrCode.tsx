// QR code of a text (the install address), drawn as SVG in the page colors.
import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

export function QrCode({ text, size = 176, label }: { text: string; size?: number; label: string }) {
  const path = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { d, n: n + 8 };
  }, [text]);
  return (
    // Always dark on white with a quiet zone: scanners read inverted codes badly, also in dark mode.
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`} className="rounded-lg bg-white" shapeRendering="crispEdges">
      <path d={path.d} fill="#1c1917" />
    </svg>
  );
}
