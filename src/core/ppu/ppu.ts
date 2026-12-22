import type { PpuState } from '../../contracts/emulator.ts';
import { INT_STAT, INT_VBLANK } from '../interrupts.ts';
import type { InterruptController } from '../interrupts.ts';
import {
  LCDC_LCD_ENABLE,
  LCDC_OBJ_ENABLE,
  LCDC_OBJ_TALL,
  LCDC_WINDOW_ENABLE,
  Renderer,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from './renderer.ts';

export const CYCLES_PER_SCANLINE = 456;
const SCANLINES_PER_FRAME = 154;
export const CYCLES_PER_FRAME = CYCLES_PER_SCANLINE * SCANLINES_PER_FRAME;

// Dots within a visible line. Mode 2 starts one M-cycle after LY changes.
const MODE2_START = 4;
const MODE3_START = 84;
const MODE3_MIN_LENGTH = 172;

// Register offsets from 0xFF40. 0xFF46 (DMA) belongs to the MMU.
const LCDC = 0x0;
const STAT = 0x1;
const SCY = 0x2;
const SCX = 0x3;
const LY = 0x4;
const LYC = 0x5;
const BGP = 0x7;
const OBP0 = 0x8;
const OBP1 = 0x9;
const WY = 0xa;
const WX = 0xb;

const STAT_HBLANK_IRQ = 0x08;
const STAT_VBLANK_IRQ = 0x10;
const STAT_OAM_IRQ = 0x20;
const STAT_LYC_IRQ = 0x40;

/** No mode or LY value, for the M-cycles where the hardware matches nothing. */
const NONE = -1;

/**
 * LCD timing, registers and interrupts, stepped once per M-cycle. Each line is drawn whole when
 * mode 3 ends, using the register values at that moment.
 */
export class Ppu {
  readonly vram = new Uint8Array(0x2000);
  readonly oam = new Uint8Array(0xa0);
  /** Number of VBlanks entered since reset. */
  frameCount = 0;
  /** Physical line, 0-153. Differs from the LY register for most of line 153. */
  line = 0;

  private readonly regs = new Uint8Array(0x0c);
  private readonly renderer = new Renderer(this.vram, this.oam);
  private readonly interrupts: InterruptController;

  private dot = 0;
  private ly = 0;
  private mode: PpuState['mode'] = 0;
  private mode3End = 0;
  /** The first line after switching the LCD on has no mode 2 and ends mode 3 slightly later. */
  private firstLine = false;

  /** The panel stays blank for the first frame after switching the LCD on. */
  private blankFrame = false;

  /** Mode as seen by the STAT interrupt, which leads or lags the readable mode bits. */
  private interruptMode = NONE;
  /** LY as seen by the LYC comparator. */
  private comparedLy = 0;
  /** Latched, so it holds its value while the LCD is off. */
  private coincidence = false;
  /** All enabled STAT sources are ORed into one line; only its rising edge interrupts. */
  private statLine = false;

  private windowTriggered = false;
  private windowLine = 0;

  constructor(interrupts: InterruptController) {
    this.interrupts = interrupts;
    this.reset();
  }

  get framebuffer(): Uint32Array {
    return this.renderer.framebuffer;
  }

  reset(): void {
    this.vram.fill(0);
    this.oam.fill(0);
    this.renderer.clearScreen();
    this.regs.fill(0);
    this.regs[LCDC] = 0x91;
    this.regs[BGP] = 0xfc;
    this.regs[OBP0] = 0xff;
    this.regs[OBP1] = 0xff;
    this.frameCount = 0;
    // The boot ROM hands over during line 153, when LY already reads 0.
    this.line = 153;
    this.dot = 396;
    this.ly = 0;
    this.mode = 1;
    this.firstLine = false;
    this.blankFrame = false;
    this.interruptMode = 1;
    this.comparedLy = 0;
    this.coincidence = true;
    this.statLine = false;
    this.windowTriggered = false;
    this.windowLine = 0;
  }

  /** Advances one M-cycle (4 dots). */
  tick(): void {
    if (!this.lcdEnabled()) return;
    this.dot += 4;
    if (this.dot === CYCLES_PER_SCANLINE) {
      this.dot = 0;
      this.line = this.line === SCANLINES_PER_FRAME - 1 ? 0 : this.line + 1;
    }
    if (this.line < SCREEN_HEIGHT) this.tickVisibleLine();
    else this.tickVBlankLine();
  }

  lcdEnabled(): boolean {
    return (this.regs[LCDC] & LCDC_LCD_ENABLE) !== 0;
  }

  getState(): PpuState {
    return { ly: this.ly, mode: this.mode, lcdEnabled: this.lcdEnabled() };
  }

  renderTileSheet(): Uint32Array {
    return this.renderer.renderTileSheet();
  }

  // --- CPU access ---

  // Reads lock one M-cycle before the mode bits change; writes have a one-cycle gap at the
  // end of the OAM scan.

  vramReadable(): boolean {
    return this.mode !== 3 && !(this.mode === 2 && this.dot === MODE3_START - 4);
  }

  vramWritable(): boolean {
    return this.mode !== 3;
  }

  oamReadable(): boolean {
    if (this.dot === 0 && this.line < SCREEN_HEIGHT && this.lcdEnabled()) return false;
    return this.mode < 2;
  }

  oamWritable(): boolean {
    return this.mode < 2 || (this.mode === 2 && this.dot === MODE3_START - 4);
  }

  readRegister(addr: number): number {
    const reg = addr - 0xff40;
    if (reg === LY) return this.ly;
    if (reg === STAT) return 0x80 | this.regs[STAT] | (this.coincidence ? 0x04 : 0) | this.mode;
    return this.regs[reg];
  }

  writeRegister(addr: number, value: number): void {
    const reg = addr - 0xff40;
    switch (reg) {
      case LY:
        return;
      case STAT:
        // DMG quirk: every source but mode 2 is enabled for an instant while STAT is written.
        if (this.lcdEnabled() && (this.coincidence || (this.mode < 2 && !this.firstLine))) {
          this.setStatLine(true, false);
        }
        this.regs[STAT] = value & 0x78;
        this.updateStat();
        return;
      case LCDC: {
        const wasEnabled = this.lcdEnabled();
        this.regs[LCDC] = value;
        if (wasEnabled !== this.lcdEnabled()) {
          if (wasEnabled) this.switchOff();
          else this.switchOn();
        }
        return;
      }
      default:
        this.regs[reg] = value;
        if (reg === LYC) this.updateStat();
    }
  }

  // --- State machine ---

  private switchOff(): void {
    this.line = 0;
    this.dot = 0;
    this.ly = 0;
    this.mode = 0;
    this.interruptMode = NONE;
    this.renderer.clearScreen();
  }

  private switchOn(): void {
    this.dot = 4;
    this.firstLine = true;
    this.blankFrame = true;
    this.comparedLy = 0;
    this.windowTriggered = false;
    this.windowLine = 0;
    this.updateStat();
  }

  private tickVisibleLine(): void {
    const dot = this.dot;
    if (dot === 0) {
      this.ly = this.line;
      this.mode = 0;
      if (this.line === 0) {
        this.windowTriggered = false;
        this.windowLine = 0;
        this.interruptMode = NONE;
      } else {
        this.comparedLy = NONE;
        this.interruptMode = 2;
      }
      this.updateStat(true);
    } else if (dot === MODE2_START && !this.firstLine) {
      this.mode = 2;
      this.comparedLy = this.line;
      this.interruptMode = this.line === 0 ? 2 : NONE;
      this.updateStat();
    } else if (dot === MODE2_START + 4 && !this.firstLine) {
      this.interruptMode = NONE;
      this.updateStat();
    } else if (dot === MODE3_START) {
      this.enterMode3();
    } else if (dot > MODE3_START) {
      // This M-cycle covers dots dot..dot+3. The interrupt follows the mode bits by one dot.
      if (this.mode === 3 && dot + 3 >= this.mode3End) {
        this.mode = 0;
        this.drawLine();
      }
      const interruptDot = this.mode3End + 1;
      if (this.interruptMode === NONE && dot + 3 >= interruptDot) {
        this.interruptMode = 0;
        this.updateStat(interruptDot - dot >= 2);
      }
    }
  }

  private tickVBlankLine(): void {
    const dot = this.dot;
    if (dot === 0) {
      this.ly = this.line;
      this.comparedLy = NONE;
      // Line 144 also fires the mode 2 interrupt, although no OAM scan follows.
      if (this.line === SCREEN_HEIGHT) this.interruptMode = 2;
      this.updateStat(true);
    } else if (dot === 4) {
      this.comparedLy = this.line;
      if (this.line === SCREEN_HEIGHT) {
        this.mode = 1;
        this.interruptMode = 1;
        this.frameCount++;
        this.blankFrame = false;
        this.interrupts.request(INT_VBLANK);
      } else if (this.line === SCANLINES_PER_FRAME - 1) {
        this.ly = 0;
      }
      this.updateStat();
    } else if (this.line === SCANLINES_PER_FRAME - 1 && dot <= 12) {
      this.comparedLy = dot === 8 ? NONE : 0;
      this.updateStat();
    }
  }

  private enterMode3(): void {
    this.mode = 3;
    this.interruptMode = NONE;
    if (this.regs[WY] === this.line) this.windowTriggered = true;
    this.renderer.scanOam(this.line, (this.regs[LCDC] & LCDC_OBJ_TALL) !== 0);
    this.mode3End =
      MODE3_START + MODE3_MIN_LENGTH + this.mode3Penalty() + (this.firstLine ? 2 : 0);
    this.firstLine = false;
    this.updateStat();
  }

  private windowVisible(): boolean {
    return (
      this.windowTriggered &&
      (this.regs[LCDC] & LCDC_WINDOW_ENABLE) !== 0 &&
      this.regs[WX] < SCREEN_WIDTH + 7
    );
  }

  /** Dots by which fine scrolling, the window and objects stretch mode 3. */
  private mode3Penalty(): number {
    const fineScroll = this.regs[SCX] & 7;
    let penalty = fineScroll;
    if (this.windowVisible()) penalty += 6;

    const { lineObjs, lineObjCount } = this.renderer;
    if ((this.regs[LCDC] & LCDC_OBJ_ENABLE) === 0) return penalty;
    let lastTile = NONE;
    for (let i = 0; i < lineObjCount; i++) {
      const objX = this.oam[lineObjs[i] + 1];
      if (objX >= SCREEN_WIDTH + 8) break;
      // 6 dots to fetch the object, plus up to 5 waiting for the tile under its left edge.
      // Fine scrolling doesn't shorten that wait for objects at X = 0.
      penalty += 6;
      const position = objX === 0 ? 0 : objX + fineScroll;
      const tile = position >> 3;
      if (tile !== lastTile) {
        lastTile = tile;
        penalty += Math.max(0, 5 - (position & 7));
      }
    }
    return penalty;
  }

  private drawLine(): void {
    if (this.blankFrame) return;
    const regs = this.regs;
    const lcdc = regs[LCDC];
    this.renderer.drawBackground(this.line, lcdc, regs[SCX], regs[SCY]);
    if (this.windowVisible()) {
      this.renderer.drawWindow(regs[WX] - 7, this.windowLine, lcdc);
      this.windowLine++;
    }
    this.renderer.composeLine(this.line, lcdc, regs[BGP], regs[OBP0], regs[OBP1]);
  }

  /** `late` marks changes in the second half of the M-cycle; see InterruptController. */
  private updateStat(late = false): void {
    if (!this.lcdEnabled()) return;
    this.coincidence = this.comparedLy === this.regs[LYC];
    const enabled = this.regs[STAT];
    this.setStatLine(
      (this.coincidence && (enabled & STAT_LYC_IRQ) !== 0) ||
      (this.interruptMode === 0 && (enabled & STAT_HBLANK_IRQ) !== 0) ||
      (this.interruptMode === 1 && (enabled & STAT_VBLANK_IRQ) !== 0) ||
      (this.interruptMode === 2 && (enabled & STAT_OAM_IRQ) !== 0),
      late,
    );
  }

  private setStatLine(high: boolean, late: boolean): void {
    if (high && !this.statLine) {
      if (late) this.interrupts.requestLate(INT_STAT);
      else this.interrupts.request(INT_STAT);
    }
    this.statLine = high;
  }
}
