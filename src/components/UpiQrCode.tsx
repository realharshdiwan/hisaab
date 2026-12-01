import QRCode from 'qrcode';
import { useMemo } from 'react';

interface UpiQrCodeProps {
  value: string;
  size?: number;
  label?: string;
}

export function UpiQrCode({
  value,
  size = 168,
  label = 'UPI payment QR code',
}: UpiQrCodeProps) {
  const qr = useMemo(() => {
    try {
      const code = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const moduleCount = code.modules.size;
      const data = code.modules.data;
      const rects: Array<{ x: number; y: number }> = [];

      for (let row = 0; row < moduleCount; row++) {
        for (let col = 0; col < moduleCount; col++) {
          if (data[row * moduleCount + col]) {
            rects.push({ x: col, y: row });
          }
        }
      }

      return { moduleCount, rects };
    } catch {
      return null;
    }
  }, [value]);

  if (!qr) {
    return (
      <div
        className="flex items-center justify-center border border-[#E5E5E5] bg-[#FAFAF9] text-xs text-[#666666]"
        style={{ width: size, height: size }}
      >
        QR unavailable
      </div>
    );
  }

  const quietZone = 2;
  const viewBoxSize = qr.moduleCount + quietZone * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      role="img"
      aria-label={label}
      className="block rounded-lg border border-[#E5E5E5] bg-white"
      shapeRendering="crispEdges"
    >
      <rect x="0" y="0" width={viewBoxSize} height={viewBoxSize} fill="#FFFFFF" />
      {qr.rects.map((cell, idx) => (
        <rect
          key={idx}
          x={cell.x + quietZone}
          y={cell.y + quietZone}
          width="1"
          height="1"
          fill="#111111"
        />
      ))}
    </svg>
  );
}
