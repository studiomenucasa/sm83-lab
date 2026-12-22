import { useRef } from 'react';
import type { CpuState, PpuState } from '../../contracts/emulator.ts';
import { PPU_MODE_META, hex8, hex16 } from '../utils/format.ts';

interface RegisterMatrixProps {
  cpu: CpuState;
  ppu: PpuState;
}

interface Snapshot {
  af: number;
  bc: number;
  de: number;
  hl: number;
  sp: number;
  pc: number;
  z: boolean;
  n: boolean;
  h: boolean;
  c: boolean;
  ime: boolean;
  ly: number;
  mode: PpuState['mode'];
}

function makeSnapshot(cpu: CpuState, ppu: PpuState): Snapshot {
  return {
    af: ((cpu.a & 0xff) << 8) | (cpu.f & 0xff),
    bc: ((cpu.b & 0xff) << 8) | (cpu.c & 0xff),
    de: ((cpu.d & 0xff) << 8) | (cpu.e & 0xff),
    hl: ((cpu.h & 0xff) << 8) | (cpu.l & 0xff),
    sp: cpu.sp & 0xffff,
    pc: cpu.pc & 0xffff,
    z: cpu.flags.z,
    n: cpu.flags.n,
    h: cpu.flags.h,
    c: cpu.flags.c,
    ime: cpu.ime,
    ly: ppu.ly,
    mode: ppu.mode,
  };
}

interface FlashOverlayProps {
  seq: number;
}

function FlashOverlay({ seq }: FlashOverlayProps) {
  if (seq === 0) return null;
  return (
    <span
      key={seq}
      className="animate-amber-flash pointer-events-none absolute inset-0 rounded-[3px]"
    />
  );
}

export function RegisterMatrix({ cpu, ppu }: RegisterMatrixProps) {
  const snap = makeSnapshot(cpu, ppu);
  const prevRef = useRef<Snapshot>(snap);
  const seqRef = useRef<Record<keyof Snapshot, number>>({
    af: 0,
    bc: 0,
    de: 0,
    hl: 0,
    sp: 0,
    pc: 0,
    z: 0,
    n: 0,
    h: 0,
    c: 0,
    ime: 0,
    ly: 0,
    mode: 0,
  });

  const keys = Object.keys(snap) as Array<keyof Snapshot>;
  for (const key of keys) {
    if (prevRef.current[key] !== snap[key]) {
      seqRef.current[key] += 1;
    }
  }
  prevRef.current = snap;
  const seq = seqRef.current;

  const regPairs: Array<{
    key: 'af' | 'bc' | 'de' | 'hl' | 'sp' | 'pc';
    label: string;
    value: number;
    hiLabel?: string;
    hiVal?: number;
    loLabel?: string;
    loVal?: number;
  }> = [
    { key: 'af', label: 'AF', value: snap.af, hiLabel: 'A', hiVal: cpu.a, loLabel: 'F', loVal: cpu.f },
    { key: 'bc', label: 'BC', value: snap.bc, hiLabel: 'B', hiVal: cpu.b, loLabel: 'C', loVal: cpu.c },
    { key: 'de', label: 'DE', value: snap.de, hiLabel: 'D', hiVal: cpu.d, loLabel: 'E', loVal: cpu.e },
    { key: 'hl', label: 'HL', value: snap.hl, hiLabel: 'H', hiVal: cpu.h, loLabel: 'L', loVal: cpu.l },
    { key: 'sp', label: 'SP', value: snap.sp },
    { key: 'pc', label: 'PC', value: snap.pc },
  ];

  const flagItems: Array<{ key: 'z' | 'n' | 'h' | 'c'; label: string; active: boolean }> = [
    { key: 'z', label: 'Z', active: snap.z },
    { key: 'n', label: 'N', active: snap.n },
    { key: 'h', label: 'H', active: snap.h },
    { key: 'c', label: 'C', active: snap.c },
  ];

  const modeMeta = PPU_MODE_META[snap.mode];

  return (
    <section className="shrink-0 border-b border-[#1F1F26] bg-[#0C0C0F] flex flex-col">
      {/* Header */}
      <div className="h-8 px-3 border-b border-[#1F1F26] bg-[#0F0F13] flex items-center justify-between">
        <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-zinc-300">
          REGISTERS & PPU
        </span>

        <div className="flex items-center gap-1.5">
          <span
            className={`px-1.5 py-0.5 rounded-[2px] border font-mono text-[9px] font-semibold tracking-[0.08em] ${
              cpu.ime
                ? 'bg-[#34D399]/12 border-[#34D399]/35 text-[#34D399]'
                : 'bg-[#0A0A0C] border-[#1F1F26] text-zinc-500'
            }`}
          >
            IME {cpu.ime ? '1' : '0'}
          </span>
          {cpu.halted && (
            <span className="px-1.5 py-0.5 rounded-[2px] bg-[#F59E0B]/15 border border-[#F59E0B]/35 font-mono text-[9px] font-semibold tracking-[0.08em] text-[#F59E0B]">
              HALT
            </span>
          )}
        </div>
      </div>

      <div className="p-2.5 flex flex-col gap-2 bg-[#0A0A0C]">
        {/* 16-bit Register Grid */}
        <div className="grid grid-cols-3 gap-1.5">
          {regPairs.map((reg) => (
            <div
              key={reg.key}
              className="relative px-2 py-1.5 rounded-[3px] bg-[#101014] border border-[#1F1F26] flex flex-col overflow-hidden"
            >
              <FlashOverlay seq={seq[reg.key]} />
              <div className="flex items-center justify-between">
                <span className="font-mono text-[9px] font-semibold tracking-[0.12em] text-zinc-500">
                  {reg.label}
                </span>
                <span className="font-mono text-[13px] font-medium tabular-nums text-zinc-100 leading-none">
                  {hex16(reg.value)}
                </span>
              </div>
              {reg.hiLabel !== undefined && reg.hiVal !== undefined && reg.loLabel !== undefined && reg.loVal !== undefined ? (
                <div className="mt-1 pt-1 border-t border-[#18181F] flex items-center justify-between font-mono text-[9px] tabular-nums text-zinc-500">
                  <span>
                    {reg.hiLabel}:<span className="text-zinc-300 ml-0.5">{hex8(reg.hiVal)}</span>
                  </span>
                  <span>
                    {reg.loLabel}:<span className="text-zinc-300 ml-0.5">{hex8(reg.loVal)}</span>
                  </span>
                </div>
              ) : (
                <div className="mt-1 pt-1 border-t border-[#18181F] font-mono text-[9px] tabular-nums text-zinc-600 flex justify-between">
                  <span>{reg.key === 'sp' ? 'STACK' : 'PROG'}</span>
                  <span>${hex16(reg.value)}</span>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Flags Row */}
        <div className="grid grid-cols-4 gap-1.5">
          {flagItems.map((flag) => (
            <div
              key={flag.key}
              className={`relative h-7 px-2 rounded-[3px] border flex items-center justify-between font-mono tabular-nums overflow-hidden ${
                flag.active
                  ? 'bg-[#34D399]/10 border-[#34D399]/30'
                  : 'bg-[#101014] border-[#1F1F26]'
              }`}
            >
              <FlashOverlay seq={seq[flag.key]} />
              <span
                className={`text-[10px] font-semibold tracking-[0.1em] ${
                  flag.active ? 'text-[#34D399]' : 'text-zinc-500'
                }`}
              >
                {flag.label}
              </span>
              <span
                className={`text-[11px] font-semibold ${
                  flag.active ? 'text-[#34D399]' : 'text-zinc-600'
                }`}
              >
                {flag.active ? '1' : '0'}
              </span>
            </div>
          ))}
        </div>

        {/* Hardware Signal Strip: IME, LY, PPU Mode */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="relative h-8 px-2 rounded-[3px] bg-[#101014] border border-[#1F1F26] flex items-center justify-between overflow-hidden">
            <FlashOverlay seq={seq.ime} />
            <span className="font-mono text-[9px] tracking-[0.1em] text-zinc-500">
              IME
            </span>
            <span
              className={`font-mono text-[10px] font-semibold tracking-[0.06em] ${
                snap.ime ? 'text-[#34D399]' : 'text-zinc-500'
              }`}
            >
              {snap.ime ? 'ENABLED' : 'MASKED'}
            </span>
          </div>

          <div className="relative h-8 px-2 rounded-[3px] bg-[#101014] border border-[#1F1F26] flex items-center justify-between overflow-hidden">
            <FlashOverlay seq={seq.ly} />
            <span className="font-mono text-[9px] tracking-[0.1em] text-zinc-500">
              LY
            </span>
            <span className="font-mono text-[11px] tabular-nums text-zinc-200">
              ${hex8(snap.ly)}
              <span className="text-[9px] text-zinc-500 ml-1">({snap.ly})</span>
            </span>
          </div>

          <div className="relative h-8 px-2 rounded-[3px] bg-[#101014] border border-[#1F1F26] flex items-center justify-between overflow-hidden">
            <FlashOverlay seq={seq.mode} />
            <span className="font-mono text-[9px] tracking-[0.1em] text-zinc-500">
              MODE
            </span>
            <span
              title={modeMeta.label}
              className="flex items-center gap-1 font-mono text-[10px] font-semibold tabular-nums text-[#34D399]"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
              M{snap.mode} {modeMeta.short}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
