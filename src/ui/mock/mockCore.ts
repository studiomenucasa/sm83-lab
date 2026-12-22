import type {
  CartridgeInfo,
  CpuState,
  DisassembledInstruction,
  EmulatorCore,
  JoypadButton,
  PpuState,
} from '../../contracts/emulator.ts';

const SCREEN_W = 160;
const SCREEN_H = 144;
const VRAM_GRID_COLS = 16;
const VRAM_GRID_ROWS = 24;
const VRAM_CANVAS_W = VRAM_GRID_COLS * 8; // 128
const VRAM_CANVAS_H = VRAM_GRID_ROWS * 8; // 192
const MEMORY_SIZE = 0x10000;
const CYCLES_PER_SCANLINE = 456;
const TOTAL_SCANLINES = 154;
const CYCLES_PER_FRAME = CYCLES_PER_SCANLINE * TOTAL_SCANLINES; // 70224

function packABGR(r: number, g: number, b: number, a = 255): number {
  return (((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff)) >>> 0;
}

// Authentic 4-shade DMG LCD palette
const DMG_PALETTE = new Uint32Array([
  packABGR(0xe0, 0xf8, 0xd0), // 0: lightest
  packABGR(0x88, 0xc0, 0x70), // 1: light
  packABGR(0x34, 0x68, 0x56), // 2: dark
  packABGR(0x08, 0x18, 0x20), // 3: darkest
]);

const MBC_NAMES: Record<number, string> = {
  0x00: 'ROM ONLY',
  0x01: 'MBC1',
  0x02: 'MBC1+RAM',
  0x03: 'MBC1+RAM+BAT',
  0x05: 'MBC2',
  0x06: 'MBC2+BAT',
  0x0f: 'MBC3+TIMER+BAT',
  0x10: 'MBC3+TIMER+RAM+BAT',
  0x11: 'MBC3',
  0x12: 'MBC3+RAM',
  0x13: 'MBC3+RAM+BAT',
  0x19: 'MBC5',
  0x1a: 'MBC5+RAM',
  0x1b: 'MBC5+RAM+BAT',
  0x1c: 'MBC5+RUMBLE',
  0x1e: 'MBC5+RUMBLE+RAM+BAT',
};

const RAM_SIZE_KB_MAP: Record<number, number> = {
  0x00: 0,
  0x01: 2,
  0x02: 8,
  0x03: 32,
  0x04: 128,
  0x05: 64,
};

const R8 = ['B', 'C', 'D', 'E', 'H', 'L', '(HL)', 'A'];
const R16 = ['BC', 'DE', 'HL', 'SP'];
const R16_PUSH = ['BC', 'DE', 'HL', 'AF'];
const R16_MEM = ['BC', 'DE', 'HL+', 'HL-'];
const CC = ['NZ', 'Z', 'NC', 'C'];
const ALU = ['ADD A,', 'ADC A,', 'SUB', 'SBC A,', 'AND', 'XOR', 'OR', 'CP'];
const ROT = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SWAP', 'SRL'];

function fmtHex8(n: number): string {
  return '$' + (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function fmtHex16(n: number): string {
  return '$' + (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

function decodeOpcodeAt(mem: Uint8Array, address: number): DisassembledInstruction {
  const addr = address & 0xffff;
  const op = mem[addr];
  const d1 = mem[(addr + 1) & 0xffff];
  const d2 = mem[(addr + 2) & 0xffff];
  const imm16 = d1 | (d2 << 8);
  const rel = d1 < 128 ? d1 : d1 - 256;
  const relTarget = (addr + 2 + rel) & 0xffff;

  let mnemonic = `DB ${fmtHex8(op)}`;
  let length = 1;

  if (op === 0xcb) {
    length = 2;
    const x = d1 >> 6;
    const y = (d1 >> 3) & 7;
    const z = d1 & 7;
    if (x === 0) mnemonic = `${ROT[y]} ${R8[z]}`;
    else if (x === 1) mnemonic = `BIT ${y}, ${R8[z]}`;
    else if (x === 2) mnemonic = `RES ${y}, ${R8[z]}`;
    else mnemonic = `SET ${y}, ${R8[z]}`;
  } else {
    const x = op >> 6;
    const y = (op >> 3) & 7;
    const z = op & 7;
    const p = y >> 1;
    const q = y & 1;

    if (x === 0) {
      if (z === 0) {
        if (y === 0) mnemonic = 'NOP';
        else if (y === 1) {
          mnemonic = `LD (${fmtHex16(imm16)}), SP`;
          length = 3;
        } else if (y === 2) {
          mnemonic = 'STOP 0';
          length = 2;
        } else if (y === 3) {
          mnemonic = `JR ${fmtHex16(relTarget)}`;
          length = 2;
        } else {
          mnemonic = `JR ${CC[y - 4]}, ${fmtHex16(relTarget)}`;
          length = 2;
        }
      } else if (z === 1) {
        if (q === 0) {
          mnemonic = `LD ${R16[p]}, ${fmtHex16(imm16)}`;
          length = 3;
        } else {
          mnemonic = `ADD HL, ${R16[p]}`;
        }
      } else if (z === 2) {
        mnemonic = q === 0 ? `LD (${R16_MEM[p]}), A` : `LD A, (${R16_MEM[p]})`;
      } else if (z === 3) {
        mnemonic = q === 0 ? `INC ${R16[p]}` : `DEC ${R16[p]}`;
      } else if (z === 4) {
        mnemonic = `INC ${R8[y]}`;
      } else if (z === 5) {
        mnemonic = `DEC ${R8[y]}`;
      } else if (z === 6) {
        mnemonic = `LD ${R8[y]}, ${fmtHex8(d1)}`;
        length = 2;
      } else {
        mnemonic = ['RLCA', 'RRCA', 'RLA', 'RRA', 'DAA', 'CPL', 'SCF', 'CCF'][y];
      }
    } else if (x === 1) {
      mnemonic = op === 0x76 ? 'HALT' : `LD ${R8[y]}, ${R8[z]}`;
    } else if (x === 2) {
      mnemonic = `${ALU[y]} ${R8[z]}`;
    } else {
      if (z === 0) {
        if (y < 4) mnemonic = `RET ${CC[y]}`;
        else if (y === 4) {
          mnemonic = `LDH (${fmtHex8(d1)}), A`;
          length = 2;
        } else if (y === 5) {
          mnemonic = `ADD SP, ${rel >= 0 ? '+' : ''}${rel}`;
          length = 2;
        } else if (y === 6) {
          mnemonic = `LDH A, (${fmtHex8(d1)})`;
          length = 2;
        } else {
          mnemonic = `LD HL, SP${rel >= 0 ? '+' : ''}${rel}`;
          length = 2;
        }
      } else if (z === 1) {
        if (q === 0) mnemonic = `POP ${R16_PUSH[p]}`;
        else mnemonic = ['RET', 'RETI', 'JP HL', 'LD SP, HL'][p];
      } else if (z === 2) {
        if (y < 4) {
          mnemonic = `JP ${CC[y]}, ${fmtHex16(imm16)}`;
          length = 3;
        } else if (y === 4) {
          mnemonic = 'LD (C), A';
        } else if (y === 5) {
          mnemonic = `LD (${fmtHex16(imm16)}), A`;
          length = 3;
        } else if (y === 6) {
          mnemonic = 'LD A, (C)';
        } else {
          mnemonic = `LD A, (${fmtHex16(imm16)})`;
          length = 3;
        }
      } else if (z === 3) {
        if (y === 0) {
          mnemonic = `JP ${fmtHex16(imm16)}`;
          length = 3;
        } else if (y === 6) {
          mnemonic = 'DI';
        } else if (y === 7) {
          mnemonic = 'EI';
        } else {
          mnemonic = `DB ${fmtHex8(op)}`;
        }
      } else if (z === 4) {
        if (y < 4) {
          mnemonic = `CALL ${CC[y]}, ${fmtHex16(imm16)}`;
          length = 3;
        } else {
          mnemonic = `DB ${fmtHex8(op)}`;
        }
      } else if (z === 5) {
        if (q === 0) mnemonic = `PUSH ${R16_PUSH[p]}`;
        else if (p === 0) {
          mnemonic = `CALL ${fmtHex16(imm16)}`;
          length = 3;
        } else {
          mnemonic = `DB ${fmtHex8(op)}`;
        }
      } else if (z === 6) {
        mnemonic = `${ALU[y]} ${fmtHex8(d1)}`;
        length = 2;
      } else {
        mnemonic = `RST ${fmtHex8(y * 8)}`;
      }
    }
  }

  const bytes: number[] = [];
  for (let i = 0; i < length; i++) {
    bytes.push(mem[(addr + i) & 0xffff]);
  }
  return { address: addr, bytes, mnemonic, length };
}

// Minimal 5x7 uppercase/symbol bitmap font for the test pattern banner
const FONT_5X7: Record<string, string[]> = {
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
};

function writeAscii(mem: Uint8Array, address: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    mem[(address + i) & 0xffff] = text.charCodeAt(i) & 0xff;
  }
}

function estimateCycles(op: number): number {
  if (op === 0xcb) return 8;
  if (op === 0xc3 || op === 0xcd || op === 0xc9) return 16;
  if ((op & 0x0f) === 0x01 || op === 0xea || op === 0xfa) return 12;
  if (op === 0xe0 || op === 0xf0 || op === 0x18 || op === 0x20 || op === 0x28 || op === 0x30 || op === 0x38) return 12;
  if ((op & 0xc0) === 0x40 || op === 0x00 || op === 0xf3 || op === 0xfb) return 4;
  return 8;
}

export class MockEmulatorCore implements EmulatorCore {
  private memory = new Uint8Array(MEMORY_SIZE);
  private framebuffer = new Uint32Array(SCREEN_W * SCREEN_H);
  private vramTiles = new Uint32Array(VRAM_CANVAS_W * VRAM_CANVAS_H);
  private breakpoints = new Set<number>();
  private buttons = new Set<JoypadButton>();

  private cpu: CpuState = {
    a: 0x01,
    f: 0xb0,
    b: 0x00,
    c: 0x13,
    d: 0x00,
    e: 0xd8,
    h: 0x01,
    l: 0x4d,
    sp: 0xfffe,
    pc: 0x0150,
    flags: { z: true, n: false, h: true, c: true },
    ime: true,
    halted: false,
    totalCycles: 0,
  };

  private ppu: PpuState = {
    ly: 0,
    mode: 2,
    lcdEnabled: true,
  };

  private cartridge: CartridgeInfo = {
    title: 'SM83_DIAG_V1',
    mbcType: 'MBC1',
    romSizeKb: 32,
    ramSizeKb: 8,
  };

  private hasCustomRom = false;
  private scanlineCycles = 0;
  private frameIndex = 0;
  private stepCount = 0;
  private breakpointHit = false;
  private cursorX = 76;
  private cursorY = 98;
  private serialOutput = 'SM83 MOCK SERIAL READY\n';

  constructor() {
    this.seedDiagnosticMemory();
    this.decodeVramTiles();
    this.renderFramebuffer();
  }

  private seedDiagnosticMemory(): void {
    this.memory.fill(0);

    // RST & Interrupt vectors
    for (let v = 0x0000; v <= 0x0038; v += 8) {
      this.memory[v] = 0xc9; // RET
    }
    this.memory[0x0040] = 0xd9; // VBlank -> RETI
    this.memory[0x0048] = 0xd9; // STAT -> RETI
    this.memory[0x0050] = 0xd9; // Timer -> RETI
    this.memory[0x0058] = 0xd9; // Serial -> RETI
    this.memory[0x0060] = 0xd9; // Joypad -> RETI

    // Boot entry at 0x0100
    this.memory.set([0x00, 0xc3, 0x50, 0x01], 0x0100);

    // Nintendo logo subset placeholder bytes (0x0104..0x0133)
    const logoBytes = [
      0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b,
      0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
      0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
    ];
    this.memory.set(logoBytes, 0x0104);

    // Cartridge header
    writeAscii(this.memory, 0x0134, 'SM83_DIAG_V1');
    this.memory[0x0147] = 0x01; // MBC1
    this.memory[0x0148] = 0x00; // 32KB ROM
    this.memory[0x0149] = 0x02; // 8KB RAM

    // Realistic SM83 diagnostic program at 0x0150
    const mainLoop = [
      0xf3,                   // 0150: DI
      0x31, 0xfe, 0xff,       // 0151: LD SP, $FFFE
      0xf0, 0x44,             // 0154: LDH A, ($44)
      0xfe, 0x90,             // 0156: CP $90
      0x20, 0xfa,             // 0158: JR NZ, $0154
      0x21, 0x00, 0x80,       // 015A: LD HL, $8000
      0x11, 0x00, 0xc0,       // 015D: LD DE, $C000
      0x01, 0x40, 0x00,       // 0160: LD BC, $0040
      0x2a,                   // 0163: LD A, (HL+)
      0xa8,                   // 0164: XOR B
      0x81,                   // 0165: ADD A, C
      0x12,                   // 0166: LD (DE), A
      0x13,                   // 0167: INC DE
      0x0b,                   // 0168: DEC BC
      0x78,                   // 0169: LD A, B
      0xb1,                   // 016A: OR C
      0x20, 0xf7,             // 016B: JR NZ, $0163
      0xcd, 0x90, 0x01,       // 016D: CALL $0190
      0x3e, 0x91,             // 0170: LD A, $91
      0xe0, 0x40,             // 0172: LDH ($40), A
      0x3e, 0xe4,             // 0174: LD A, $E4
      0xe0, 0x47,             // 0176: LDH ($47), A
      0xf0, 0x43,             // 0178: LDH A, ($43)
      0x3c,                   // 017A: INC A
      0xe0, 0x43,             // 017B: LDH ($43), A
      0xfb,                   // 017D: EI
      0x00,                   // 017E: NOP
      0xc3, 0x50, 0x01,       // 017F: JP $0150
    ];
    this.memory.set(mainLoop, 0x0150);

    // Subroutine at 0x0190 with CB-prefixed ops
    const subRoutine = [
      0xc5,                   // 0190: PUSH BC
      0xd5,                   // 0191: PUSH DE
      0xcb, 0x7f,             // 0192: BIT 7, A
      0xcb, 0x00,             // 0194: RLC B
      0xcb, 0x21,             // 0196: SLA C
      0xcb, 0x37,             // 0198: SWAP A
      0x27,                   // 019A: DAA
      0x2f,                   // 019B: CPL
      0xe6, 0x0f,             // 019C: AND $0F
      0xf6, 0x30,             // 019E: OR $30
      0xe0, 0x01,             // 01A0: LDH ($01), A
      0xd1,                   // 01A2: POP DE
      0xc1,                   // 01A3: POP BC
      0xc9,                   // 01A4: RET
    ];
    this.memory.set(subRoutine, 0x0190);

    // Seed 384 Game Boy 2bpp tiles at 0x8000..0x97FF (6144 bytes)
    this.seedVramTiles();

    // Seed WRAM with telemetry labels & deterministic pattern
    for (let i = 0; i < 0x2000; i++) {
      this.memory[0xc000 + i] = ((i * 37) ^ (i >> 3)) & 0xff;
    }
    writeAscii(this.memory, 0xc000, 'SM83 LAB // WRAM TELEMETRY      ');
    writeAscii(this.memory, 0xc040, 'FRAME_CTR  CYC_ACC  LY_TRACE    ');
    writeAscii(this.memory, 0xc100, 'OAM SHADOW BUFFER [40 SPRITES]  ');
    writeAscii(this.memory, 0xc200, 'SERIAL TX RING: OK              ');
    writeAscii(this.memory, 0xdf00, 'STACK FRAME TOP :: SP=$FFFE     ');

    // Seed OAM (0xFE00..0xFE9F)
    for (let s = 0; s < 40; s++) {
      const base = 0xfe00 + s * 4;
      this.memory[base] = (16 + ((s * 11) % 128)) & 0xff;
      this.memory[base + 1] = (8 + ((s * 19) % 152)) & 0xff;
      this.memory[base + 2] = s & 0xff;
      this.memory[base + 3] = (s & 3) << 4;
    }

    // Hardware I/O registers
    this.memory[0xff00] = 0xff; // P1/JOYP
    this.memory[0xff04] = 0x18; // DIV
    this.memory[0xff0f] = 0x01; // IF
    this.memory[0xff40] = 0x91; // LCDC
    this.memory[0xff41] = 0x82; // STAT
    this.memory[0xff42] = 0x00; // SCY
    this.memory[0xff43] = 0x00; // SCX
    this.memory[0xff44] = 0x00; // LY
    this.memory[0xff45] = 0x90; // LYC
    this.memory[0xff47] = 0xe4; // BGP
    this.memory[0xff48] = 0xe4; // OBP0
    this.memory[0xff49] = 0x1b; // OBP1

    // HRAM OAM DMA routine at 0xFF80
    this.memory.set([0x3e, 0xc0, 0xe0, 0x46, 0x3e, 0x28, 0x3d, 0x20, 0xfd, 0xc9], 0xff80);
    writeAscii(this.memory, 0xff90, 'HRAM_DMA_OK');
    this.memory[0xffff] = 0x05; // IE
  }

  private seedVramTiles(): void {
    const base = 0x8000;
    for (let tile = 0; tile < 384; tile++) {
      const tileAddr = base + tile * 16;
      const bank = Math.floor(tile / 64);

      for (let row = 0; row < 8; row++) {
        let lo = 0;
        let hi = 0;

        for (let col = 0; col < 8; col++) {
          let shade = 0;
          switch (bank) {
            case 0: // Dynamic/animated plasma & diagonal stripes
              shade = (tile + row + col) & 3;
              break;
            case 1: // Crisp checkerboards & dither gradients
              if (tile % 4 === 0) shade = (row + col) & 1 ? 3 : 0;
              else if (tile % 4 === 1) shade = (row & 1) ? 2 : 1;
              else if (tile % 4 === 2) shade = col < 4 ? (row < 4 ? 3 : 1) : (row < 4 ? 2 : 0);
              else shade = ((row ^ col) + tile) & 3;
              break;
            case 2: // Box frames, crosshairs, circuit traces
              if (row === 0 || row === 7 || col === 0 || col === 7) shade = 3;
              else if (row === col || row + col === 7) shade = (tile & 1) ? 2 : 1;
              else shade = (tile & 2) ? 1 : 0;
              break;
            case 3: // Diagonal waves & chevrons
              shade = Math.abs(((row + (tile & 7)) - col) % 4) & 3;
              if ((tile + row) % 5 === 0 && col % 2 === 0) shade = 3;
              break;
            case 4: { // Pseudo sprite diamonds & circles
              const dx = col - 3.5;
              const dy = row - 3.5;
              const r = Math.hypot(dx, dy);
              if (r < 1.8) shade = (tile & 1) ? 0 : 3;
              else if (r < 2.9) shade = 2;
              else if (r < 3.6) shade = 1;
              else shade = 0;
              break;
            }
            default: { // Synthetic glyph/icon blocks
              const mask = ((tile * 73 + row * 19 + 0x5a) >> col) & 1;
              const mask2 = ((tile * 29 + col * 11 + row * 7) >> (row & 7)) & 1;
              shade = mask ? (mask2 ? 3 : 2) : (mask2 ? 1 : 0);
              break;
            }
          }

          if (shade & 1) lo |= 0x80 >> col;
          if (shade & 2) hi |= 0x80 >> col;
        }

        this.memory[tileAddr + row * 2] = lo;
        this.memory[tileAddr + row * 2 + 1] = hi;
      }
    }
  }

  private animateVramTiles(): void {
    // Animate first 16 tiles in 0x8000..0x80FF so the VRAM inspector looks alive
    const phase = this.frameIndex;
    for (let tile = 0; tile < 16; tile++) {
      const tileAddr = 0x8000 + tile * 16;
      for (let row = 0; row < 8; row++) {
        let lo = 0;
        let hi = 0;
        for (let col = 0; col < 8; col++) {
          const wave = Math.floor(
            (Math.sin((col + phase * 0.25 + tile * 0.5) * 0.8) +
              Math.cos((row + phase * 0.2) * 0.7) +
              2)
          );
          const shade = Math.max(0, Math.min(3, wave));
          if (shade & 1) lo |= 0x80 >> col;
          if (shade & 2) hi |= 0x80 >> col;
        }
        this.memory[tileAddr + row * 2] = lo;
        this.memory[tileAddr + row * 2 + 1] = hi;
      }
    }
  }

  private decodeVramTiles(): void {
    for (let tile = 0; tile < 384; tile++) {
      const tileCol = tile % VRAM_GRID_COLS;
      const tileRow = Math.floor(tile / VRAM_GRID_COLS);
      const baseAddr = 0x8000 + tile * 16;
      const destX = tileCol * 8;
      const destY = tileRow * 8;

      for (let row = 0; row < 8; row++) {
        const lo = this.memory[baseAddr + row * 2];
        const hi = this.memory[baseAddr + row * 2 + 1];
        const yOffset = (destY + row) * VRAM_CANVAS_W + destX;

        for (let col = 0; col < 8; col++) {
          const bit = 7 - col;
          const colorIdx = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
          this.vramTiles[yOffset + col] = DMG_PALETTE[colorIdx];
        }
      }
    }
  }

  private renderFramebuffer(): void {
    const f = this.frameIndex;
    const fb = this.framebuffer;

    // Animated DMG diagnostic pattern
    for (let y = 0; y < SCREEN_H; y++) {
      const rowOffset = y * SCREEN_W;
      const isBorderY = y === 0 || y === 1 || y === SCREEN_H - 2 || y === SCREEN_H - 1;

      for (let x = 0; x < SCREEN_W; x++) {
        const isBorderX = x === 0 || x === 1 || x === SCREEN_W - 2 || x === SCREEN_W - 1;

        if (isBorderX || isBorderY) {
          fb[rowOffset + x] = DMG_PALETTE[3];
          continue;
        }

        // Outer calibration frame
        if (y === 4 || y === SCREEN_H - 5 || x === 4 || x === SCREEN_W - 5) {
          const dash = ((x + y + f) >> 2) & 1;
          fb[rowOffset + x] = DMG_PALETTE[dash ? 2 : 0];
          continue;
        }

        // Subtle animated interference grid + moving gradient bars
        const band = ((x + f) >> 4) + ((y - (f >> 1)) >> 4);
        const checker = ((x >> 3) ^ (y >> 3)) & 1;
        let shade = 0;

        if (y >= 22 && y < 74) {
          // Smooth animated DMG wave field
          const v =
            Math.sin((x + f * 1.6) * 0.08) +
            Math.cos((y - f * 0.8) * 0.11) +
            Math.sin((x + y + f) * 0.04);
          if (v > 1.15) shade = 3;
          else if (v > 0.15) shade = 2;
          else if (v > -0.95) shade = 1;
          else shade = 0;
        } else if (y >= 74 && y < 86) {
          // 4-shade horizontal grayscale bar ramp
          const seg = Math.floor(((x - 6) / (SCREEN_W - 12)) * 4);
          shade = Math.max(0, Math.min(3, seg));
        } else {
          shade = (band & 1) ? (checker ? 1 : 0) : 0;
          if (x % 16 === 0 || y % 16 === 0) shade = 1;
        }

        // Active LY scanline marker when stepping
        if (y === this.ppu.ly && this.ppu.ly < SCREEN_H) {
          shade = (x + f) & 4 ? 3 : 0;
        }

        fb[rowOffset + x] = DMG_PALETTE[shade];
      }
    }

    // Center dark badge behind title text
    for (let y = 38; y <= 57; y++) {
      for (let x = 32; x <= 127; x++) {
        const edge = y === 38 || y === 57 || x === 32 || x === 127;
        fb[y * SCREEN_W + x] = DMG_PALETTE[edge ? 0 : 3];
      }
    }

    // Crisp pixel title "SM83-LAB"
    const label = 'SM83-LAB';
    const scale = 2;
    const charStep = 6 * scale;
    const startX = Math.floor((SCREEN_W - (label.length * 6 - 1) * scale) / 2);
    const startY = 41;
    for (let i = 0; i < label.length; i++) {
      const glyph = FONT_5X7[label[i]];
      if (!glyph) continue;
      for (let gy = 0; gy < 7; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          if (glyph[gy][gx] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = startX + i * charStep + gx * scale + sx;
              const py = startY + gy * scale + sy;
              if (px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) {
                fb[py * SCREEN_W + px] = DMG_PALETTE[0];
              }
            }
          }
        }
      }
    }

    // Corner crosshairs
    const corners = [
      [10, 10],
      [SCREEN_W - 11, 10],
      [10, SCREEN_H - 11],
      [SCREEN_W - 11, SCREEN_H - 11],
    ];
    for (const [cx, cy] of corners) {
      for (let d = -3; d <= 3; d++) {
        fb[cy * SCREEN_W + (cx + d)] = DMG_PALETTE[3];
        fb[(cy + d) * SCREEN_W + cx] = DMG_PALETTE[3];
      }
    }

    // Interactive joypad cursor box (A/B change shade)
    const boxSize = 8;
    const bx = Math.max(6, Math.min(SCREEN_W - 6 - boxSize, Math.round(this.cursorX)));
    const by = Math.max(6, Math.min(SCREEN_H - 6 - boxSize, Math.round(this.cursorY)));
    const fillShade = this.buttons.has('a') ? 0 : this.buttons.has('b') ? 2 : 1;
    for (let y = 0; y < boxSize; y++) {
      for (let x = 0; x < boxSize; x++) {
        const border = x === 0 || y === 0 || x === boxSize - 1 || y === boxSize - 1;
        fb[(by + y) * SCREEN_W + (bx + x)] = DMG_PALETTE[border ? 3 : fillShade];
      }
    }
  }

  private syncFlags(): void {
    const z = this.cpu.flags.z ? 0x80 : 0;
    const n = this.cpu.flags.n ? 0x40 : 0;
    const h = this.cpu.flags.h ? 0x20 : 0;
    const c = this.cpu.flags.c ? 0x10 : 0;
    this.cpu.f = z | n | h | c;
  }

  private updateJoypadRegister(): void {
    let val = 0xff;
    if (this.buttons.has('right') || this.buttons.has('a')) val &= ~0x01;
    if (this.buttons.has('left') || this.buttons.has('b')) val &= ~0x02;
    if (this.buttons.has('up') || this.buttons.has('select')) val &= ~0x04;
    if (this.buttons.has('down') || this.buttons.has('start')) val &= ~0x08;
    this.memory[0xff00] = val;
  }

  loadRom(rom: Uint8Array): CartridgeInfo {
    this.hasCustomRom = true;
    const titleBytes = rom.subarray(0x0134, 0x0144);
    let title = '';
    for (let i = 0; i < titleBytes.length; i++) {
      const b = titleBytes[i];
      if (b === 0) break;
      if (b >= 0x20 && b <= 0x7e) title += String.fromCharCode(b);
    }
    const mbcCode = rom.length > 0x0147 ? rom[0x0147] : 0;
    const romCode = rom.length > 0x0148 ? rom[0x0148] : 0;
    const ramCode = rom.length > 0x0149 ? rom[0x0149] : 0;

    this.cartridge = {
      title: title.trim() || 'UNTITLED',
      mbcType: MBC_NAMES[mbcCode] ?? `MBC_${mbcCode.toString(16).toUpperCase()}`,
      romSizeKb: romCode <= 0x08 ? 32 << romCode : Math.max(32, Math.round(rom.length / 1024)),
      ramSizeKb: RAM_SIZE_KB_MAP[ramCode] ?? 0,
    };

    const copyLen = Math.min(rom.length, 0x8000);
    this.memory.set(rom.subarray(0, copyLen), 0x0000);
    this.reset();
    return { ...this.cartridge };
  }

  reset(): void {
    this.cpu = {
      a: 0x01,
      f: 0xb0,
      b: 0x00,
      c: 0x13,
      d: 0x00,
      e: 0xd8,
      h: 0x01,
      l: 0x4d,
      sp: 0xfffe,
      pc: this.hasCustomRom ? 0x0100 : 0x0150,
      flags: { z: true, n: false, h: true, c: true },
      ime: true,
      halted: false,
      totalCycles: 0,
    };
    this.ppu = {
      ly: 0,
      mode: 2,
      lcdEnabled: true,
    };
    this.scanlineCycles = 0;
    this.frameIndex = 0;
    this.stepCount = 0;
    this.breakpointHit = false;
    this.cursorX = 76;
    this.cursorY = 98;
    this.memory[0xff44] = 0;
    this.memory[0xff41] = 0x82;
    this.renderFramebuffer();
  }

  getCartridgeInfo(): CartridgeInfo | null {
    return { ...this.cartridge };
  }

  stepInstruction(): number {
    this.breakpointHit = false;
    const inst = decodeOpcodeAt(this.memory, this.cpu.pc);
    const cycles = estimateCycles(inst.bytes[0]);

    this.stepCount++;
    this.cpu.totalCycles += cycles;
    this.scanlineCycles += cycles;

    // Advance PPU scanline & mode
    let frameWrapped = false;
    if (this.scanlineCycles >= CYCLES_PER_SCANLINE) {
      this.scanlineCycles -= CYCLES_PER_SCANLINE;
      this.ppu.ly = (this.ppu.ly + 1) % TOTAL_SCANLINES;
      if (this.ppu.ly === 0) {
        frameWrapped = true;
        this.frameIndex++;
      }
    }

    if (this.ppu.ly >= 144) {
      this.ppu.mode = 1; // VBlank
    } else if (this.scanlineCycles < 80) {
      this.ppu.mode = 2; // OAM Scan
    } else if (this.scanlineCycles < 252) {
      this.ppu.mode = 3; // LCD Transfer
    } else {
      this.ppu.mode = 0; // HBlank
    }

    // Mutate registers at staggered cadences for organic telemetry
    this.cpu.a = (this.cpu.a + (inst.bytes[0] & 0x0f) + 1) & 0xff;
    if ((this.stepCount & 1) === 0) {
      this.cpu.c = (this.cpu.c + 1) & 0xff;
    }
    if ((this.stepCount & 3) === 0) {
      this.cpu.b = (this.cpu.b + 1) & 0xff;
      this.cpu.e = (this.cpu.e + 3) & 0xff;
    }
    if ((this.stepCount & 7) === 0) {
      this.cpu.d = (this.cpu.d + 1) & 0xff;
      this.cpu.l = (this.cpu.l + 2) & 0xff;
    }
    if ((this.stepCount & 15) === 0) {
      this.cpu.h = (0x80 + ((this.stepCount >> 4) & 0x17)) & 0xff;
      this.cpu.sp = 0xfffe - ((this.stepCount >> 4) & 0x03) * 2;
    }
    if (this.stepCount % 23 === 0) {
      this.cpu.ime = !this.cpu.ime;
    }

    this.cpu.flags = {
      z: (this.cpu.a & 0x07) === 0,
      n: (this.stepCount & 4) !== 0,
      h: ((this.cpu.a ^ this.cpu.c) & 0x10) !== 0,
      c: this.cpu.a > 0x9f,
    };
    this.syncFlags();

    // Update live I/O & WRAM counters
    this.memory[0xff44] = this.ppu.ly;
    this.memory[0xff41] = (this.memory[0xff41] & 0xfc) | this.ppu.mode;
    this.memory[0xff04] = (this.cpu.totalCycles >> 8) & 0xff;
    this.memory[0xff43] = this.frameIndex & 0xff;
    this.memory[0xc040] = this.frameIndex & 0xff;
    this.memory[0xc041] = (this.frameIndex >> 8) & 0xff;
    this.memory[0xc042] = this.ppu.ly;

    // Advance PC along valid code loop
    const nextPc = (this.cpu.pc + inst.length) & 0xffff;
    if (!this.hasCustomRom) {
      if (this.cpu.pc === 0x016d) this.cpu.pc = 0x0190;
      else if (this.cpu.pc === 0x01a4) this.cpu.pc = 0x0170;
      else if (this.cpu.pc === 0x017f || nextPc > 0x01a5) this.cpu.pc = 0x0150;
      else this.cpu.pc = nextPc;
    } else {
      this.cpu.pc = nextPc >= 0x0180 ? 0x0100 : nextPc;
    }

    if (frameWrapped) {
      if (this.buttons.has('left')) this.cursorX -= 1.5;
      if (this.buttons.has('right')) this.cursorX += 1.5;
      if (this.buttons.has('up')) this.cursorY -= 1.5;
      if (this.buttons.has('down')) this.cursorY += 1.5;
      this.animateVramTiles();
      this.decodeVramTiles();
      this.renderFramebuffer();
    }

    if (this.breakpoints.has(this.cpu.pc)) {
      this.breakpointHit = true;
    }

    return cycles;
  }

  stepScanline(): number {
    const startLy = this.ppu.ly;
    let total = 0;
    while (this.ppu.ly === startLy && total < CYCLES_PER_SCANLINE * 2) {
      total += this.stepInstruction();
      if (this.breakpointHit) break;
    }
    this.renderFramebuffer();
    return total;
  }

  stepFrame(): number {
    const startFrame = this.frameIndex;
    let total = 0;
    while (this.frameIndex === startFrame && total < CYCLES_PER_FRAME) {
      total += this.stepInstruction();
      if (this.breakpointHit) break;
    }
    this.renderFramebuffer();
    return total;
  }

  setButton(button: JoypadButton, pressed: boolean): void {
    if (pressed) this.buttons.add(button);
    else this.buttons.delete(button);
    this.updateJoypadRegister();
    this.renderFramebuffer();
  }

  setBreakpoint(address: number): void {
    this.breakpoints.add(address & 0xffff);
  }

  removeBreakpoint(address: number): void {
    this.breakpoints.delete(address & 0xffff);
  }

  getBreakpoints(): number[] {
    return Array.from(this.breakpoints).sort((a, b) => a - b);
  }

  hitBreakpoint(): boolean {
    return this.breakpointHit;
  }

  getCpuState(): CpuState {
    return {
      ...this.cpu,
      flags: { ...this.cpu.flags },
    };
  }

  getPpuState(): PpuState {
    return { ...this.ppu };
  }

  getFramebuffer(): Uint32Array {
    return this.framebuffer;
  }

  getVramTiles(): Uint32Array {
    return this.vramTiles;
  }

  readMemoryRange(start: number, length: number): Uint8Array {
    const out = new Uint8Array(Math.max(0, length));
    for (let i = 0; i < out.length; i++) {
      out[i] = this.memory[(start + i) & 0xffff];
    }
    return out;
  }

  disassemble(startAddress: number, count: number): DisassembledInstruction[] {
    const out: DisassembledInstruction[] = [];
    let addr = startAddress & 0xffff;
    for (let i = 0; i < count; i++) {
      const inst = decodeOpcodeAt(this.memory, addr);
      out.push(inst);
      addr = (addr + inst.length) & 0xffff;
    }
    return out;
  }

  getSerialOutput(): string {
    return this.serialOutput;
  }
}

export function createMockCore(): EmulatorCore {
  return new MockEmulatorCore();
}
