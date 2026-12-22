import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { AlertTriangle, Upload, X } from 'lucide-react';
import type {
  CartridgeInfo,
  CpuState,
  DisassembledInstruction,
  EmulatorCore,
  JoypadButton,
  PpuState,
} from '../contracts/emulator.ts';
import { GameBoy } from '../core/gameboy.ts';
import { TopControlBar } from './components/TopControlBar.tsx';
import { LcdViewport } from './components/LcdViewport.tsx';
import { VramTileInspector } from './components/VramTileInspector.tsx';
import { DisassemblerPanel } from './components/DisassemblerPanel.tsx';
import { RegisterMatrix } from './components/RegisterMatrix.tsx';
import { MemoryHexInspector } from './components/MemoryHexInspector.tsx';
import './workbench.css';

const LCD_W = 160;
const LCD_H = 144;
const VRAM_W = 128;
const VRAM_H = 192;
const DISASM_COUNT = 64;
const UI_SYNC_INTERVAL_MS = 58; // ~17Hz while running (within 15–20Hz target)

const KEY_TO_BUTTON: Record<string, JoypadButton> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyZ: 'a',
  KeyX: 'b',
  Enter: 'start',
  ShiftLeft: 'select',
  ShiftRight: 'select',
};

const ALL_BUTTONS: JoypadButton[] = [
  'up',
  'down',
  'left',
  'right',
  'a',
  'b',
  'start',
  'select',
];

interface DebuggerSnapshot {
  cartridge: CartridgeInfo | null;
  cpu: CpuState;
  ppu: PpuState;
  breakpoints: number[];
  hitBreakpoint: boolean;
  instructions: DisassembledInstruction[];
  fps: number;
  refreshTick: number;
}

export default function App() {
  const coreRef = useRef<EmulatorCore | null>(null);
  if (coreRef.current === null) {
    coreRef.current = new GameBoy();
  }
  const core = coreRef.current;

  const lcdCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const vramCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Reusable pixel buffers — allocated once, updated directly inside rAF
  const lcdImageDataRef = useRef<ImageData | null>(null);
  const lcdPixels32Ref = useRef<Uint32Array | null>(null);
  const vramImageDataRef = useRef<ImageData | null>(null);
  const vramPixels32Ref = useRef<Uint32Array | null>(null);

  const runningRef = useRef(false);
  const fpsRef = useRef(0.0);
  const lastFrameTimeRef = useRef(0);
  const lastUiSyncRef = useRef(0);
  const refreshTickRef = useRef(0);
  const initialPc = core.getCpuState().pc;
  const disasmBaseRef = useRef(initialPc);
  const disasmCacheRef = useRef<DisassembledInstruction[]>(
    core.disassemble(initialPc, DISASM_COUNT)
  );
  const dragCounterRef = useRef(0);

  const [isRunning, setIsRunning] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [isDraggingRom, setIsDraggingRom] = useState(false);
  const [romError, setRomError] = useState<string | null>(null);

  const [debug, setDebug] = useState<DebuggerSnapshot>(() => {
    const cpu = core.getCpuState();
    const instructions = core.disassemble(cpu.pc, DISASM_COUNT);
    disasmBaseRef.current = cpu.pc;
    disasmCacheRef.current = instructions;

    return {
      cartridge: core.getCartridgeInfo(),
      cpu,
      ppu: core.getPpuState(),
      breakpoints: core.getBreakpoints(),
      hitBreakpoint: core.hitBreakpoint(),
      instructions,
      fps: 0.0,
      refreshTick: 0,
    };
  });

  const renderCanvases = useCallback(() => {
    const activeCore = coreRef.current;
    if (!activeCore) return;

    // 160x144 LCD framebuffer
    const lcdCanvas = lcdCanvasRef.current;
    if (lcdCanvas) {
      const ctx = lcdCanvas.getContext('2d', { alpha: false });
      if (ctx) {
        if (!lcdImageDataRef.current || !lcdPixels32Ref.current) {
          const img = ctx.createImageData(LCD_W, LCD_H);
          lcdImageDataRef.current = img;
          lcdPixels32Ref.current = new Uint32Array(img.data.buffer);
        }
        const fb = activeCore.getFramebuffer();
        const dst = lcdPixels32Ref.current;
        const len = Math.min(fb.length, dst.length);
        dst.set(len === fb.length ? fb : fb.subarray(0, len));
        ctx.putImageData(lcdImageDataRef.current, 0, 0);
      }
    }

    // 128x192 VRAM 384-tile atlas
    const vramCanvas = vramCanvasRef.current;
    if (vramCanvas) {
      const ctx = vramCanvas.getContext('2d', { alpha: false });
      if (ctx) {
        if (!vramImageDataRef.current || !vramPixels32Ref.current) {
          const img = ctx.createImageData(VRAM_W, VRAM_H);
          vramImageDataRef.current = img;
          vramPixels32Ref.current = new Uint32Array(img.data.buffer);
        }
        const tiles = activeCore.getVramTiles();
        const dst = vramPixels32Ref.current;
        const len = Math.min(tiles.length, dst.length);
        dst.set(len === tiles.length ? tiles : tiles.subarray(0, len));
        ctx.putImageData(vramImageDataRef.current, 0, 0);
      }
    }
  }, []);

  const syncDebuggerState = useCallback(() => {
    const activeCore = coreRef.current;
    if (!activeCore) return;

    const cpu = activeCore.getCpuState();
    let instructions = activeCore.disassemble(disasmBaseRef.current, DISASM_COUNT);
    if (!instructions.some((inst) => inst.address === cpu.pc)) {
      disasmBaseRef.current = cpu.pc;
      instructions = activeCore.disassemble(cpu.pc, DISASM_COUNT);
    }
    disasmCacheRef.current = instructions;

    refreshTickRef.current += 1;
    setDebug({
      cartridge: activeCore.getCartridgeInfo(),
      cpu,
      ppu: activeCore.getPpuState(),
      breakpoints: activeCore.getBreakpoints(),
      hitBreakpoint: activeCore.hitBreakpoint(),
      instructions,
      fps: fpsRef.current,
      refreshTick: refreshTickRef.current,
    });
  }, []);

  // Single requestAnimationFrame loop for both canvases + throttled debugger sync
  useEffect(() => {
    let rafId = 0;
    lastFrameTimeRef.current = performance.now();
    lastUiSyncRef.current = performance.now();

    // Initial paint immediately on mount
    renderCanvases();

    const tick = (now: number) => {
      const activeCore = coreRef.current;
      if (activeCore && runningRef.current && activeCore.getCartridgeInfo() !== null) {
        const dt = now - lastFrameTimeRef.current;
        if (dt > 0 && dt < 500) {
          const instFps = 1000 / dt;
          fpsRef.current = fpsRef.current > 0 ? fpsRef.current * 0.85 + instFps * 0.15 : instFps;
        }
        lastFrameTimeRef.current = now;

        const cycles = activeCore.stepFrame();
        if (cycles > 0) {
          renderCanvases();
        }

        if (activeCore.hitBreakpoint()) {
          runningRef.current = false;
          setIsRunning(false);
          lastUiSyncRef.current = now;
          syncDebuggerState();
        } else if (now - lastUiSyncRef.current >= UI_SYNC_INTERVAL_MS) {
          lastUiSyncRef.current = now;
          syncDebuggerState();
        }
      } else {
        lastFrameTimeRef.current = now;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [renderCanvases, syncDebuggerState]);

  // Keyboard joypad bindings
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const button = KEY_TO_BUTTON[e.code];
      if (button) {
        e.preventDefault();
        if (!e.repeat) {
          coreRef.current?.setButton(button, true);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const button = KEY_TO_BUTTON[e.code];
      if (button) {
        e.preventDefault();
        coreRef.current?.setButton(button, false);
      }
    };

    const handleBlur = () => {
      const activeCore = coreRef.current;
      if (!activeCore) return;
      for (const button of ALL_BUTTONS) {
        activeCore.setButton(button, false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  const handleToggleRun = useCallback(() => {
    if (core.getCartridgeInfo() === null) return;
    const next = !runningRef.current;
    runningRef.current = next;
    setIsRunning(next);
    if (!next) {
      renderCanvases();
      syncDebuggerState();
    } else {
      lastFrameTimeRef.current = performance.now();
      lastUiSyncRef.current = performance.now();
    }
  }, [core, renderCanvases, syncDebuggerState]);

  const pauseIfRunning = useCallback(() => {
    if (runningRef.current) {
      runningRef.current = false;
      setIsRunning(false);
    }
  }, []);

  const handleStepInstruction = useCallback(() => {
    if (core.getCartridgeInfo() === null) return;
    pauseIfRunning();
    core.stepInstruction();
    renderCanvases();
    syncDebuggerState();
  }, [core, pauseIfRunning, renderCanvases, syncDebuggerState]);

  const handleStepScanline = useCallback(() => {
    if (core.getCartridgeInfo() === null) return;
    pauseIfRunning();
    core.stepScanline();
    renderCanvases();
    syncDebuggerState();
  }, [core, pauseIfRunning, renderCanvases, syncDebuggerState]);

  const handleStepFrame = useCallback(() => {
    if (core.getCartridgeInfo() === null) return;
    pauseIfRunning();
    core.stepFrame();
    renderCanvases();
    syncDebuggerState();
  }, [core, pauseIfRunning, renderCanvases, syncDebuggerState]);

  const handleReset = useCallback(() => {
    if (core.getCartridgeInfo() === null) return;
    core.reset();
    disasmBaseRef.current = core.getCpuState().pc;
    disasmCacheRef.current = core.disassemble(disasmBaseRef.current, DISASM_COUNT);
    renderCanvases();
    syncDebuggerState();
  }, [core, renderCanvases, syncDebuggerState]);

  const handleToggleBreakpoint = useCallback(
    (address: number) => {
      const existing = core.getBreakpoints();
      if (existing.includes(address)) {
        core.removeBreakpoint(address);
      } else {
        core.setBreakpoint(address);
      }
      syncDebuggerState();
    },
    [core, syncDebuggerState]
  );

  const handleClearBreakpoints = useCallback(() => {
    for (const bp of core.getBreakpoints()) {
      core.removeBreakpoint(bp);
    }
    syncDebuggerState();
  }, [core, syncDebuggerState]);

  const handleLoadRomFile = useCallback(
    async (file: File) => {
      try {
        const buffer = await file.arrayBuffer();
        core.loadRom(new Uint8Array(buffer));
        setRomError(null);
        const cpu = core.getCpuState();
        disasmBaseRef.current = cpu.pc;
        disasmCacheRef.current = core.disassemble(cpu.pc, DISASM_COUNT);
        runningRef.current = true;
        setIsRunning(true);
        lastFrameTimeRef.current = performance.now();
        lastUiSyncRef.current = performance.now();
        renderCanvases();
        syncDebuggerState();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to load ROM';
        setRomError(`${file.name}: ${message}`);
      }
    },
    [core, renderCanvases, syncDebuggerState]
  );

  // Full-window drag & drop handlers
  const handleWindowDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingRom(true);
    }
  };

  const handleWindowDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const handleWindowDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDraggingRom(false);
    }
  };

  const handleWindowDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingRom(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleLoadRomFile(file);
    }
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden flex flex-col bg-[#0A0A0C] text-zinc-200"
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
    >
      {/* Top Control Bar */}
      <TopControlBar
        cartridge={debug.cartridge}
        isRunning={isRunning}
        hitBreakpoint={debug.hitBreakpoint}
        fps={debug.fps}
        totalCycles={debug.cpu.totalCycles}
        onToggleRun={handleToggleRun}
        onStepInstruction={handleStepInstruction}
        onStepScanline={handleStepScanline}
        onStepFrame={handleStepFrame}
        onReset={handleReset}
        onLoadRomFile={(file) => void handleLoadRomFile(file)}
      />

      {/* Amber ROM Load Error Banner */}
      {romError && (
        <div
          role="alert"
          className="shrink-0 bg-[#F59E0B]/12 border-b border-[#F59E0B]/40 px-3 py-1.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0 font-mono text-[11px] text-[#FCD34D]">
            <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
            <span className="px-1.5 py-0.5 rounded-[2px] bg-[#F59E0B]/20 border border-[#F59E0B]/40 text-[9px] font-semibold tracking-[0.1em] text-[#F59E0B] shrink-0">
              ROM LOAD ERROR
            </span>
            <span className="truncate">{romError}</span>
          </div>
          <button
            type="button"
            onClick={() => setRomError(null)}
            aria-label="Dismiss ROM load error"
            className="w-5 h-5 rounded-[3px] flex items-center justify-center text-[#F59E0B]/80 hover:text-[#FCD34D] hover:bg-[#F59E0B]/20 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3-Column Hardware Workbench */}
      <main className="flex-1 min-h-0 grid grid-cols-[310px_minmax(310px,1fr)_minmax(440px,520px)] overflow-hidden">
        {/* Left Column: LCD Viewport + Live VRAM 384-Tile Inspector */}
        <aside className="min-h-0 flex flex-col border-r border-[#1F1F26] overflow-hidden">
          <LcdViewport
            canvasRef={lcdCanvasRef}
            ppu={debug.ppu}
            hasRom={debug.cartridge !== null}
            showGrid={showGrid}
            onToggleGrid={() => setShowGrid((g) => !g)}
            onLoadRomFile={(file) => void handleLoadRomFile(file)}
          />
          <VramTileInspector canvasRef={vramCanvasRef} />
        </aside>

        {/* Center Column: Live Disassembler */}
        <div className="min-h-0 flex flex-col border-r border-[#1F1F26] overflow-hidden">
          <DisassemblerPanel
            instructions={debug.instructions}
            pc={debug.cpu.pc}
            breakpoints={debug.breakpoints}
            hitBreakpoint={debug.hitBreakpoint}
            onToggleBreakpoint={handleToggleBreakpoint}
            onClearBreakpoints={handleClearBreakpoints}
          />
        </div>

        {/* Right Column: Register & Flag Matrix + Virtualized 64KB Hex Inspector */}
        <aside className="min-h-0 flex flex-col overflow-hidden">
          <RegisterMatrix cpu={debug.cpu} ppu={debug.ppu} />
          <MemoryHexInspector core={core} refreshTick={debug.refreshTick} />
        </aside>
      </main>

      {/* Drag-and-drop ROM overlay */}
      {isDraggingRom && (
        <div className="pointer-events-none absolute inset-0 z-50 bg-[#0A0A0C]/85 flex items-center justify-center p-6">
          <div className="w-full max-w-md py-12 px-6 rounded-[6px] border border-dashed border-[#34D399] bg-[#0D1613]/60 flex flex-col items-center gap-3 text-center">
            <div className="w-10 h-10 rounded-[4px] border border-[#34D399]/50 bg-[#34D399]/10 flex items-center justify-center text-[#34D399]">
              <Upload className="w-5 h-5" />
            </div>
            <div className="font-mono text-[13px] font-semibold tracking-[0.1em] text-[#34D399]">
              DROP .GB ROM IMAGE
            </div>
            <div className="font-mono text-[10px] text-zinc-400">
              Loads cartridge via EmulatorCore.loadRom()
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
