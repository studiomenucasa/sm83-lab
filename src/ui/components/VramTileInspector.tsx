import { useState } from 'react';
import type { MouseEvent, RefObject } from 'react';
import { hex8, hex16 } from '../utils/format.ts';

interface VramTileInspectorProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
}

interface HoveredTile {
  index: number;
  address: number;
  col: number;
  row: number;
}

export function VramTileInspector({ canvasRef }: VramTileInspectorProps) {
  const [hovered, setHovered] = useState<HoveredTile | null>(null);

  const handleMouseMove = (e: MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    const col = Math.max(0, Math.min(15, Math.floor(relX * 16)));
    const row = Math.max(0, Math.min(23, Math.floor(relY * 24)));
    const index = row * 16 + col;
    setHovered({
      index,
      address: 0x8000 + index * 16,
      col,
      row,
    });
  };

  return (
    <section className="flex-1 min-h-0 bg-[#0C0C0F] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="h-8 shrink-0 px-2.5 border-b border-[#1F1F26] flex items-center justify-between bg-[#0F0F13]">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-zinc-300">
            VRAM
          </span>
          <span className="font-mono text-[9px] text-zinc-500 tabular-nums">
            384 TILES
          </span>
        </div>

        <span className="font-mono text-[9px] tabular-nums text-zinc-400">
          {hovered ? (
            <>
              <span className="text-[#34D399]">#{hex8(hovered.index)}</span>
              <span className="text-zinc-600"> · </span>
              <span>${hex16(hovered.address)}</span>
            </>
          ) : (
            <span className="text-zinc-500">$8000–$97FF</span>
          )}
        </span>
      </div>

      {/* Fitted Canvas Container */}
      <div className="flex-1 min-h-0 p-2.5 bg-[#08080A] flex items-center justify-center overflow-hidden">
        <div className="relative h-full max-w-full aspect-[2/3] bg-[#060608] border border-[#22222B] rounded-[2px] overflow-hidden shadow-[inset_0_1px_4px_rgba(0,0,0,0.85)]">
          <canvas
            ref={canvasRef}
            width={128}
            height={192}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHovered(null)}
            className="pixelated-canvas w-full h-full block cursor-crosshair"
          />
          {hovered && (
            <div
              className="pointer-events-none absolute border border-[#34D399] shadow-[0_0_0_1px_rgba(10,10,12,0.8)]"
              style={{
                left: `${(hovered.col / 16) * 100}%`,
                top: `${(hovered.row / 24) * 100}%`,
                width: `${100 / 16}%`,
                height: `${100 / 24}%`,
              }}
            />
          )}
        </div>
      </div>
    </section>
  );
}
