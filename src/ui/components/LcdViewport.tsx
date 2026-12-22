import { useRef } from 'react';
import type { ChangeEvent, RefObject } from 'react';
import { Grid3x3, Upload } from 'lucide-react';
import type { PpuState } from '../../contracts/emulator.ts';
import { PPU_MODE_META, hex8 } from '../utils/format.ts';

interface LcdViewportProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  ppu: PpuState;
  hasRom: boolean;
  showGrid: boolean;
  onToggleGrid: () => void;
  onLoadRomFile: (file: File) => void;
}

export function LcdViewport({
  canvasRef,
  ppu,
  hasRom,
  showGrid,
  onToggleGrid,
  onLoadRomFile,
}: LcdViewportProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modeMeta = PPU_MODE_META[ppu.mode];

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onLoadRomFile(file);
    e.target.value = '';
  };

  return (
    <section className="shrink-0 border-b border-[#1F1F26] bg-[#0C0C0F] flex flex-col">
      {/* Header */}
      <div className="h-8 px-2.5 border-b border-[#1F1F26] flex items-center justify-between bg-[#0F0F13]">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-zinc-300">
            LCD
          </span>
          <span className="font-mono text-[9px] text-zinc-500 tabular-nums">
            160×144
          </span>
        </div>

        <div className="flex items-center gap-2">
          {hasRom ? (
            <span className="flex items-center gap-1 font-mono text-[9px] tabular-nums text-zinc-400">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  ppu.lcdEnabled ? 'bg-[#34D399]' : 'bg-zinc-600'
                }`}
              />
              LY {hex8(ppu.ly)} · {modeMeta.short}
            </span>
          ) : (
            <span className="flex items-center gap-1 font-mono text-[9px] tracking-[0.08em] text-zinc-500">
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-600" />
              STANDBY
            </span>
          )}

          <button
            type="button"
            onClick={onToggleGrid}
            title="Toggle DMG LCD pixel grid"
            className={`h-5 px-1.5 rounded-[3px] border font-mono text-[9px] tracking-[0.06em] flex items-center gap-1 transition-colors cursor-pointer ${
              showGrid
                ? 'bg-[#34D399]/12 border-[#34D399]/40 text-[#34D399]'
                : 'bg-[#0A0A0C] border-[#1F1F26] text-zinc-500 hover:text-zinc-300'
            }`}
          >
            <Grid3x3 className="w-2.5 h-2.5" />
            <span>GRID</span>
          </button>
        </div>
      </div>

      {/* Canvas Bezel */}
      <div className="p-2.5 bg-[#08080A] flex items-center justify-center">
        <div className="relative w-full aspect-[10/9] bg-[#060608] border border-[#22222B] rounded-[2px] overflow-hidden shadow-[inset_0_1px_4px_rgba(0,0,0,0.85)]">
          <canvas
            ref={canvasRef}
            width={160}
            height={144}
            className="pixelated-canvas w-full h-full block"
          />
          {hasRom && showGrid && <div className="dmg-lcd-grid absolute inset-0" />}
          {!hasRom && (
            <div className="absolute inset-0 bg-[#070709]/95 flex items-center justify-center p-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".gb,.gbc,.bin"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full h-full rounded-[3px] border border-dashed border-[#2A2A36] hover:border-[#34D399]/60 bg-[#0A0A0D] hover:bg-[#0D1412]/70 flex flex-col items-center justify-center gap-2 text-center px-3 transition-colors cursor-pointer group"
              >
                <div className="w-9 h-9 rounded-[4px] bg-[#121218] border border-[#242430] group-hover:border-[#34D399]/40 flex items-center justify-center text-zinc-400 group-hover:text-[#34D399] transition-colors">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="font-mono text-[11px] font-semibold tracking-[0.12em] text-zinc-200 group-hover:text-[#34D399] transition-colors">
                  DROP .GB ROM
                </div>
                <div className="font-mono text-[9px] text-zinc-500 leading-relaxed max-w-[180px]">
                  Drag a .gb cartridge here or click to load
                </div>
                <div className="mt-1 px-1.5 py-0.5 rounded-[2px] bg-[#121218] border border-[#1F1F26] font-mono text-[8px] tracking-[0.08em] text-zinc-500">
                  ROM ONLY · MBC1 · MBC3
                </div>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Micro Footer */}
      <div className="h-6 px-2.5 border-t border-[#18181E] bg-[#0A0A0C] flex items-center justify-between font-mono text-[9px] text-zinc-500">
        <span>ARROWS · Z/X · ENTER/SHIFT</span>
        <span className="tabular-nums text-zinc-600">DMG-01</span>
      </div>
    </section>
  );
}
