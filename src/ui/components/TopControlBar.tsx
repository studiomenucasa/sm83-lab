import { useRef, useState } from 'react';
import type { DragEvent, ChangeEvent } from 'react';
import {
  ArrowDownToLine,
  CornerDownRight,
  Cpu,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Upload,
} from 'lucide-react';
import type { CartridgeInfo } from '../../contracts/emulator.ts';
import { formatCycles } from '../utils/format.ts';

interface TopControlBarProps {
  cartridge: CartridgeInfo | null;
  isRunning: boolean;
  hitBreakpoint: boolean;
  fps: number;
  totalCycles: number;
  onToggleRun: () => void;
  onStepInstruction: () => void;
  onStepScanline: () => void;
  onStepFrame: () => void;
  onReset: () => void;
  onLoadRomFile: (file: File) => void;
}

export function TopControlBar({
  cartridge,
  isRunning,
  hitBreakpoint,
  fps,
  totalCycles,
  onToggleRun,
  onStepInstruction,
  onStepScanline,
  onStepFrame,
  onReset,
  onLoadRomFile,
}: TopControlBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onLoadRomFile(file);
    e.target.value = '';
  };

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropActive(false);
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onLoadRomFile(file);
  };

  const hasRom = cartridge !== null;

  const statusColor = hitBreakpoint
    ? 'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.65)]'
    : !hasRom
      ? 'bg-zinc-700'
      : isRunning
        ? 'bg-[#34D399] shadow-[0_0_8px_rgba(52,211,153,0.65)]'
        : 'bg-zinc-600';

  const statusLabel = hitBreakpoint
    ? 'BREAK'
    : !hasRom
      ? 'IDLE'
      : isRunning
        ? 'RUN'
        : 'HALT';

  return (
    <header className="h-12 shrink-0 bg-[#0D0D10] border-b border-[#1F1F26] px-3 flex items-center justify-between gap-3 select-none">
      {/* Brand & Status */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="w-7 h-7 rounded-[4px] bg-[#14141A] border border-[#262630] flex items-center justify-center text-[#34D399]">
          <Cpu className="w-3.5 h-3.5" strokeWidth={2} />
        </div>
        <div className="flex flex-col leading-none">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[12px] font-semibold tracking-[0.14em] text-zinc-100">
              SM83
            </span>
            <span className="font-mono text-[10px] tracking-[0.12em] text-zinc-500">
              LAB
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span className={`w-1.5 h-1.5 rounded-full ${statusColor}`} />
            <span
              className={`font-mono text-[9px] tracking-[0.14em] font-medium ${
                hitBreakpoint
                  ? 'text-[#F59E0B]'
                  : isRunning
                    ? 'text-[#34D399]'
                    : 'text-zinc-500'
              }`}
            >
              {statusLabel}
            </span>
          </div>
        </div>
      </div>

      {/* ROM Loader + Cartridge Badge */}
      <div className="flex items-center gap-2 min-w-0">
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
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          title="Drop or click to load a .gb ROM file"
          className={`h-7 px-2.5 rounded-[4px] border border-dashed font-mono text-[10px] tracking-[0.08em] uppercase flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
            dropActive
              ? 'border-[#34D399] bg-[#34D399]/10 text-[#34D399]'
              : 'border-[#2E2E3A] bg-[#0A0A0C] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
          }`}
        >
          <Upload className="w-3 h-3" />
          <span>Load .GB</span>
        </button>

        {cartridge ? (
          <div className="h-7 px-2 rounded-[4px] bg-[#121217] border border-[#1F1F26] flex items-center gap-2 min-w-0">
            <span className="font-mono text-[11px] font-medium text-zinc-200 truncate max-w-[140px]">
              {cartridge.title}
            </span>
            <span className="px-1.5 py-0.5 rounded-[2px] bg-[#34D399]/10 border border-[#34D399]/25 font-mono text-[9px] font-semibold tracking-[0.08em] text-[#34D399] shrink-0">
              {cartridge.mbcType}
            </span>
            <span className="hidden xl:inline font-mono text-[10px] tabular-nums text-zinc-500 shrink-0">
              {cartridge.romSizeKb}K/{cartridge.ramSizeKb}K
            </span>
          </div>
        ) : (
          <div className="h-7 px-2.5 rounded-[4px] bg-[#121217] border border-[#1F1F26] flex items-center font-mono text-[10px] text-zinc-500">
            NO CART
          </div>
        )}
      </div>

      {/* Transport Controls */}
      <div className="flex items-center gap-1 p-0.5 rounded-[5px] bg-[#0A0A0C] border border-[#1F1F26] shrink-0">
        <button
          type="button"
          onClick={onToggleRun}
          disabled={!hasRom}
          className={`h-6 px-2.5 rounded-[3px] font-mono text-[10px] font-semibold tracking-[0.08em] uppercase flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            isRunning && hasRom
              ? 'bg-[#34D399]/15 text-[#34D399] border border-[#34D399]/35'
              : 'bg-[#16161C] text-zinc-200 border border-[#262632] hover:bg-[#1E1E26] disabled:hover:bg-[#16161C]'
          }`}
        >
          {isRunning && hasRom ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          <span>{isRunning && hasRom ? 'Pause' : 'Play'}</span>
        </button>

        <div className="w-px h-4 bg-[#1F1F26] mx-0.5" />

        <button
          type="button"
          onClick={onStepInstruction}
          disabled={!hasRom}
          title="Step Instruction"
          className="h-6 px-2 rounded-[3px] font-mono text-[10px] tracking-[0.06em] text-zinc-300 hover:bg-[#1A1A22] hover:text-zinc-100 border border-transparent hover:border-[#2A2A36] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-transparent"
        >
          <CornerDownRight className="w-3 h-3 text-zinc-400" />
          <span>INST</span>
        </button>

        <button
          type="button"
          onClick={onStepScanline}
          disabled={!hasRom}
          title="Step Scanline"
          className="h-6 px-2 rounded-[3px] font-mono text-[10px] tracking-[0.06em] text-zinc-300 hover:bg-[#1A1A22] hover:text-zinc-100 border border-transparent hover:border-[#2A2A36] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-transparent"
        >
          <ArrowDownToLine className="w-3 h-3 text-zinc-400" />
          <span>LINE</span>
        </button>

        <button
          type="button"
          onClick={onStepFrame}
          disabled={!hasRom}
          title="Step Frame"
          className="h-6 px-2 rounded-[3px] font-mono text-[10px] tracking-[0.06em] text-zinc-300 hover:bg-[#1A1A22] hover:text-zinc-100 border border-transparent hover:border-[#2A2A36] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-transparent"
        >
          <SkipForward className="w-3 h-3 text-zinc-400" />
          <span>FRAME</span>
        </button>

        <div className="w-px h-4 bg-[#1F1F26] mx-0.5" />

        <button
          type="button"
          onClick={onReset}
          disabled={!hasRom}
          title="Reset Core"
          className="h-6 px-2 rounded-[3px] font-mono text-[10px] tracking-[0.06em] text-zinc-400 hover:bg-[#F59E0B]/10 hover:text-[#F59E0B] border border-transparent hover:border-[#F59E0B]/30 flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-transparent disabled:hover:text-zinc-400"
        >
          <RotateCcw className="w-3 h-3" />
          <span className="hidden lg:inline">RST</span>
        </button>
      </div>

      {/* Live FPS & Cycle Telemetry */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="flex flex-col items-end leading-none">
          <span className="font-mono text-[8px] tracking-[0.14em] text-zinc-500">
            RATE
          </span>
          <span className="font-mono text-[11px] tabular-nums text-zinc-200 mt-0.5">
            <span className={isRunning && hasRom ? 'text-[#34D399]' : 'text-zinc-500'}>
              {isRunning && hasRom ? fps.toFixed(1) : '0.0'}
            </span>{' '}
            <span className="text-[9px] text-zinc-500">FPS</span>
          </span>
        </div>

        <div className="w-px h-5 bg-[#1F1F26]" />

        <div className="flex flex-col items-end leading-none min-w-[96px]">
          <span className="font-mono text-[8px] tracking-[0.14em] text-zinc-500">
            T-CYCLES
          </span>
          <span className="font-mono text-[11px] tabular-nums text-zinc-200 mt-0.5">
            {formatCycles(totalCycles)}
          </span>
        </div>
      </div>
    </header>
  );
}
