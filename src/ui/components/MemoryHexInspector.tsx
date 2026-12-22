import { useEffect, useRef, useState } from 'react';
import type { FormEvent, UIEvent } from 'react';
import type { EmulatorCore } from '../../contracts/emulator.ts';
import { hex8, hex16, toAsciiChar } from '../utils/format.ts';

interface MemoryHexInspectorProps {
  core: EmulatorCore;
  refreshTick: number;
}

const TOTAL_MEMORY_BYTES = 0x10000;
const BYTES_PER_ROW = 16;
const TOTAL_ROWS = TOTAL_MEMORY_BYTES / BYTES_PER_ROW; // 4096
const ROW_HEIGHT = 22;
const OVERSCAN_ROWS = 6;

interface MemoryTab {
  label: string;
  address: number;
  end: number;
}

const MEMORY_TABS: MemoryTab[] = [
  { label: '0x0000 ROM', address: 0x0000, end: 0x7fff },
  { label: '0x8000 VRAM', address: 0x8000, end: 0x9fff },
  { label: '0xC000 WRAM', address: 0xc000, end: 0xdfff },
  { label: '0xFF00 I/O', address: 0xff00, end: 0xff7f },
  { label: '0xFF80 HRAM', address: 0xff80, end: 0xffff },
];

export function MemoryHexInspector({ core, refreshTick }: MemoryHexInspectorProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);
  const [jumpInput, setJumpInput] = useState('');

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 320);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height || 320);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  };

  const jumpToAddress = (address: number) => {
    const clamped = Math.max(0, Math.min(0xffff, address));
    const row = Math.floor(clamped / BYTES_PER_ROW);
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = row * ROW_HEIGHT;
      setScrollTop(el.scrollTop);
    }
  };

  const handleJumpSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = jumpInput.trim().replace(/^0x/i, '').replace(/^\$/, '');
    if (!cleaned) return;
    const parsed = Number.parseInt(cleaned, 16);
    if (!Number.isNaN(parsed)) {
      jumpToAddress(parsed);
      setJumpInput('');
    }
  };

  const currentTopAddress = Math.min(
    0xffff,
    Math.floor(scrollTop / ROW_HEIGHT) * BYTES_PER_ROW
  );

  // Determine active region tab
  let activeTabAddr = MEMORY_TABS[0].address;
  for (const tab of MEMORY_TABS) {
    if (currentTopAddress >= tab.address && currentTopAddress <= tab.end) {
      activeTabAddr = tab.address;
      break;
    }
    if (currentTopAddress >= tab.address) {
      activeTabAddr = tab.address;
    }
  }

  // Virtualized slice — read only visible rows from EmulatorCore
  const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  const visibleRowCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const endRow = Math.min(TOTAL_ROWS, startRow + visibleRowCount);
  const rowCount = Math.max(0, endRow - startRow);

  // `refreshTick` intentionally drives fresh reads from the core on throttled UI updates
  void refreshTick;
  const slice = core.readMemoryRange(startRow * BYTES_PER_ROW, rowCount * BYTES_PER_ROW);

  const rows: number[] = [];
  for (let i = 0; i < rowCount; i++) rows.push(startRow + i);

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#0A0A0C] overflow-hidden">
      {/* Header + Jump Input */}
      <div className="h-8 shrink-0 px-3 border-b border-[#1F1F26] bg-[#0F0F13] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-zinc-300">
            MEMORY
          </span>
          <span className="font-mono text-[9px] text-zinc-500 tabular-nums">
            64KB · ${hex16(currentTopAddress)}
          </span>
        </div>

        <form onSubmit={handleJumpSubmit} className="flex items-center gap-1">
          <input
            type="text"
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            placeholder="0xFFFF"
            aria-label="Jump to hex memory address"
            className="w-20 h-5 px-1.5 rounded-[3px] bg-[#0A0A0C] border border-[#24242E] focus:border-[#34D399]/60 focus:outline-none font-mono text-[10px] tabular-nums text-zinc-200 placeholder:text-zinc-600"
          />
          <button
            type="submit"
            className="h-5 px-1.5 rounded-[3px] bg-[#14141A] border border-[#24242E] hover:border-[#34D399]/50 hover:text-[#34D399] font-mono text-[9px] tracking-[0.06em] text-zinc-400 transition-colors cursor-pointer"
          >
            GO
          </button>
        </form>
      </div>

      {/* Quick-Jump Region Tabs */}
      <div className="h-7 shrink-0 px-2 border-b border-[#1F1F26] bg-[#0C0C0F] flex items-center gap-1 overflow-x-auto workbench-scroll">
        {MEMORY_TABS.map((tab) => {
          const active = tab.address === activeTabAddr;
          return (
            <button
              key={tab.address}
              type="button"
              onClick={() => jumpToAddress(tab.address)}
              className={`h-5 px-1.5 rounded-[3px] border font-mono text-[9px] tracking-[0.04em] tabular-nums whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-[#34D399]/12 border-[#34D399]/40 text-[#34D399]'
                  : 'bg-transparent border-transparent text-zinc-500 hover:bg-[#14141B] hover:text-zinc-300'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Column Sub-Header */}
      <div className="h-6 shrink-0 px-2.5 border-b border-[#1A1A22] bg-[#0C0C0F] flex items-center gap-2 font-mono text-[9px] tracking-[0.08em] text-zinc-500 select-none">
        <span className="w-[38px] shrink-0">ADDR</span>
        <span className="flex-1 whitespace-pre">
          00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F
        </span>
        <span className="w-[104px] shrink-0 pl-1 border-l border-[#1A1A22]">
          ASCII
        </span>
      </div>

      {/* Virtualized Scroll Viewport */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-auto workbench-scroll bg-[#0A0A0C]"
      >
        <div
          className="relative w-full"
          style={{ height: `${TOTAL_ROWS * ROW_HEIGHT}px` }}
        >
          <div
            className="absolute left-0 right-0 top-0"
            style={{ transform: `translateY(${startRow * ROW_HEIGHT}px)` }}
          >
            {rows.map((rowIdx, localIdx) => {
              const addr = rowIdx * BYTES_PER_ROW;
              const byteOffset = localIdx * BYTES_PER_ROW;
              let ascii = '';

              const byteNodes = [];
              for (let c = 0; c < BYTES_PER_ROW; c++) {
                const val = slice[byteOffset + c] ?? 0;
                ascii += toAsciiChar(val);
                byteNodes.push(
                  <span
                    key={c}
                    className={`inline-block w-[16px] text-center ${
                      c === 8 ? 'ml-[6px]' : ''
                    } ${val === 0 ? 'text-zinc-700' : 'text-zinc-300'}`}
                  >
                    {hex8(val)}
                  </span>
                );
              }

              return (
                <div
                  key={rowIdx}
                  style={{ height: `${ROW_HEIGHT}px` }}
                  className="px-2.5 flex items-center gap-2 font-mono text-[10px] tabular-nums border-b border-[#111116] hover:bg-[#13131A]"
                >
                  <span className="w-[38px] shrink-0 text-zinc-500">
                    {hex16(addr)}
                  </span>
                  <span className="flex-1 flex items-center whitespace-nowrap">
                    {byteNodes}
                  </span>
                  <span className="w-[104px] shrink-0 pl-1 border-l border-[#181820] text-zinc-400 tracking-[0.02em] whitespace-pre">
                    {ascii}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
