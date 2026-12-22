# sm83-lab

Browser-native Game Boy (DMG-01 / Sharp SM83) emulator and live hardware debugger built in TypeScript + React.

![sm83-lab Hardware Workbench](./docs/screenshot.png)

## Architecture

`sm83-lab` enforces a strict contract boundary between emulation and UI through [`src/contracts/emulator.ts`](src/contracts/emulator.ts) (`EmulatorCore`). The workbench interacts exclusively with that interface—it holds no direct references to internal CPU, PPU, or MMU state.

```text
src/
├── contracts/
│   └── emulator.ts   # Hard EmulatorCore boundary (stepping, memory, VRAM, breakpoints, disasm)
├── core/             # Headless DMG-01 emulator (no React / DOM dependencies)
│   ├── cpu/          # Sharp SM83 CPU & disassembler
│   ├── memory/       # MMU, cartridge parser, ROM ONLY / MBC1 / MBC3 mappers, serial
│   ├── ppu/          # M-cycle PPU state machine & scanline renderer
│   ├── interrupts.ts # Interrupt controller
│   ├── joypad.ts     # Joypad matrix input
│   ├── timer.ts      # DIV / TIMA / TMA / TAC timer
│   └── gameboy.ts    # GameBoy implements EmulatorCore
└── ui/               # React + Tailwind hardware workbench
    ├── components/   # TopControlBar, LcdViewport, VramTileInspector, DisassemblerPanel,
    │                 # RegisterMatrix, MemoryHexInspector
    └── App.tsx       # Single rAF loop with reusable ImageData buffers & ~17 Hz debugger sync
```

- **Rendering:** Both the `160×144` LCD viewport and the `128×192` 384-tile VRAM atlas render inside a single `requestAnimationFrame` loop using reusable `ImageData` / `Uint32Array` buffers with zero per-frame React re-renders.
- **Debugger Sync:** Register, flag, disassembly, and hex views throttle updates to ~17 Hz while running and synchronize instantly on pause, single-step, reset, or breakpoint hit.

## Accuracy & Verification

| Suite | Result | Notes |
| --- | --- | --- |
| Blargg `cpu_instrs` | **11/11** | Passing in Vitest (`tests/cpu.blargg.test.ts`) |
| Mooneye Test Suite (DMG) | **76/79** | Core CPU, timer, interrupt, and memory timing |
| Mooneye PPU (`wilbertpol` fork) | **47/47** | PPU mode transitions, STAT, and rendering timing |
| `dmg-acid2` | **Match** | Pixel-for-pixel reference match |

## Quick Start

```bash
npm install
npx vitest run
npm run dev
```

Drop any `.gb` ROM (`ROM ONLY`, `MBC1`, or `MBC3`) onto the workbench window or click the LCD standby prompt / **Load .GB** button to start execution.

### Controls

| Key | Game Boy Button |
| --- | --- |
| `Arrow Keys` | D-Pad |
| `Z` | A |
| `X` | B |
| `Enter` | Start |
| `Shift` | Select |

## Roadmap

- Audio (APU + Web `AudioWorklet`)
- MBC5 mapper support
- Execution state rewind
