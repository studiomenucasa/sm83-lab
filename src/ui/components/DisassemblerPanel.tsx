import { useEffect, useRef, useState } from 'react';
import { Crosshair, Trash2 } from 'lucide-react';
import type { DisassembledInstruction } from '../../contracts/emulator.ts';
import { hex8, hex16 } from '../utils/format.ts';

interface DisassemblerPanelProps {
  instructions: DisassembledInstruction[];
  pc: number;
  breakpoints: number[];
  hitBreakpoint: boolean;
  onToggleBreakpoint: (address: number) => void;
  onClearBreakpoints: () => void;
}

export function DisassemblerPanel({
  instructions,
  pc,
  breakpoints,
  hitBreakpoint,
  onToggleBreakpoint,
  onClearBreakpoints,
}: DisassemblerPanelProps) {
  const [followPc, setFollowPc] = useState(true);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const bpSet = new Set(breakpoints);

  useEffect(() => {
    if (followPc && activeRowRef.current) {
      activeRowRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [pc, followPc]);

  return (
    <section className="h-full min-h-0 flex flex-col bg-[#0A0A0C] overflow-hidden">
      {/* Header */}
      <div className="h-8 shrink-0 px-3 border-b border-[#1F1F26] bg-[#0F0F13] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-zinc-300 shrink-0">
            DISASSEMBLER
          </span>
          <span className="px-1.5 py-0.5 rounded-[2px] bg-[#34D399]/10 border border-[#34D399]/25 font-mono text-[9px] tabular-nums text-[#34D399] shrink-0">
            PC ${hex16(pc)}
          </span>
          {breakpoints.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-[2px] bg-[#F59E0B]/12 border border-[#F59E0B]/30 font-mono text-[9px] tabular-nums text-[#F59E0B] shrink-0">
              {breakpoints.length} BP
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setFollowPc((v) => !v)}
            title="Auto-scroll to follow PC"
            className={`h-5 px-1.5 rounded-[3px] border font-mono text-[9px] tracking-[0.06em] flex items-center gap-1 transition-colors cursor-pointer ${
              followPc
                ? 'bg-[#34D399]/12 border-[#34D399]/40 text-[#34D399]'
                : 'bg-[#0A0A0C] border-[#1F1F26] text-zinc-500 hover:text-zinc-300'
            }`}
          >
            <Crosshair className="w-2.5 h-2.5" />
            <span>FOLLOW</span>
          </button>

          {breakpoints.length > 0 && (
            <button
              type="button"
              onClick={onClearBreakpoints}
              title="Clear all breakpoints"
              className="h-5 px-1.5 rounded-[3px] border border-[#1F1F26] bg-[#0A0A0C] text-zinc-500 hover:border-[#F59E0B]/40 hover:text-[#F59E0B] font-mono text-[9px] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      </div>

      {/* Column Sub-Header */}
      <div className="h-6 shrink-0 px-3 border-b border-[#1A1A22] bg-[#0C0C0F] grid grid-cols-[20px_54px_78px_1fr] items-center font-mono text-[9px] tracking-[0.12em] text-zinc-500 select-none">
        <span>BP</span>
        <span>ADDR</span>
        <span>BYTES</span>
        <span>MNEMONIC</span>
      </div>

      {/* Instruction Rows */}
      <div className="flex-1 min-h-0 overflow-y-auto workbench-scroll bg-[#0A0A0C]">
        {instructions.map((inst) => {
          const isPc = inst.address === (pc & 0xffff);
          const hasBp = bpSet.has(inst.address);
          const isBreakHere = isPc && hitBreakpoint;
          const bytesStr = inst.bytes.map((b) => hex8(b)).join(' ');

          return (
            <button
              key={inst.address}
              ref={isPc ? activeRowRef : null}
              type="button"
              onClick={() => onToggleBreakpoint(inst.address)}
              title={`Click to ${hasBp ? 'remove' : 'set'} breakpoint at $${hex16(inst.address)}`}
              className={`relative w-full h-[22px] px-3 grid grid-cols-[20px_54px_78px_1fr] items-center text-left font-mono text-[11px] tabular-nums border-b border-[#131318] transition-colors cursor-pointer group ${
                isBreakHere
                  ? 'bg-[#F59E0B]/15'
                  : isPc
                    ? 'bg-[#34D399]/10'
                    : hasBp
                      ? 'bg-[#F59E0B]/6 hover:bg-[#F59E0B]/12'
                      : 'hover:bg-[#14141A]'
              }`}
            >
              {/* Active left rail indicator */}
              {(isPc || hasBp) && (
                <span
                  className={`absolute left-0 top-0 bottom-0 w-[2px] ${
                    isBreakHere
                      ? 'bg-[#F59E0B]'
                      : isPc
                        ? 'bg-[#34D399]'
                        : 'bg-[#F59E0B]/70'
                  }`}
                />
              )}

              {/* Breakpoint gutter */}
              <span className="flex items-center">
                {hasBp ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] shadow-[0_0_6px_rgba(245,158,11,0.7)]" />
                ) : (
                  <span className="w-2 h-2 rounded-full border border-transparent group-hover:border-[#F59E0B]/50 transition-colors" />
                )}
              </span>

              {/* Address */}
              <span
                className={`${
                  hasBp
                    ? 'text-[#F59E0B]'
                    : isPc
                      ? 'text-[#34D399]'
                      : 'text-zinc-500'
                }`}
              >
                {hex16(inst.address)}
              </span>

              {/* Opcode bytes */}
              <span className="text-[10px] text-zinc-500 tracking-[0.02em]">
                {bytesStr}
              </span>

              {/* Mnemonic */}
              <span className="flex items-center justify-between gap-2 min-w-0">
                <span
                  className={`truncate ${
                    isBreakHere
                      ? 'text-[#FCD34D] font-semibold'
                      : isPc
                        ? 'text-zinc-50 font-medium'
                        : 'text-zinc-300'
                  }`}
                >
                  {isPc && (
                    <span
                      className={`mr-1.5 text-[9px] ${
                        isBreakHere ? 'text-[#F59E0B]' : 'text-[#34D399]'
                      }`}
                    >
                      ▶
                    </span>
                  )}
                  {inst.mnemonic}
                </span>

                {isBreakHere && (
                  <span className="px-1 py-px rounded-[2px] bg-[#F59E0B]/20 border border-[#F59E0B]/50 text-[8px] font-semibold tracking-[0.1em] text-[#F59E0B] shrink-0">
                    BREAK
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Footer Hint */}
      <div className="h-6 shrink-0 px-3 border-t border-[#18181E] bg-[#0A0A0C] flex items-center justify-between font-mono text-[9px] text-zinc-500">
        <span>CLICK ROW TO TOGGLE BREAKPOINT</span>
        <span className="tabular-nums text-zinc-600">
          {instructions.length} OPS
        </span>
      </div>
    </section>
  );
}
