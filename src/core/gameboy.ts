import type {
  CartridgeInfo,
  CpuState,
  DisassembledInstruction,
  EmulatorCore,
  JoypadButton,
  PpuState,
} from '../contracts/emulator.ts';
import { Cpu } from './cpu/cpu.ts';
import { disassemble } from './cpu/disassembler.ts';
import { InterruptController } from './interrupts.ts';
import { Joypad } from './joypad.ts';
import { loadCartridge } from './memory/cartridge.ts';
import { Mmu } from './memory/mmu.ts';
import { Serial } from './memory/serial.ts';
import { CYCLES_PER_FRAME, CYCLES_PER_SCANLINE, Ppu } from './ppu/ppu.ts';
import { Timer } from './timer.ts';

/** Headless DMG-01. The step methods do nothing and return 0 until a ROM is loaded. */
export class GameBoy implements EmulatorCore {
  private readonly interrupts = new InterruptController();
  private readonly timer = new Timer(this.interrupts);
  private readonly serial = new Serial(this.interrupts);
  private readonly joypad = new Joypad(this.interrupts);
  private readonly ppu = new Ppu(this.interrupts);
  private readonly mmu = new Mmu(this.interrupts, this.timer, this.serial, this.joypad, this.ppu);
  private readonly cpu = new Cpu(this.mmu, this.interrupts, this.timer, this.joypad);

  private cartridgeInfo: CartridgeInfo | null = null;
  private readonly breakpoints = new Set<number>();
  private breakpointHit = false;

  /** Throws if the ROM is truncated or uses an unsupported mapper; the current game is kept. */
  loadRom(rom: Uint8Array): CartridgeInfo {
    const cartridge = loadCartridge(rom);
    this.mmu.insertCartridge(cartridge.mapper);
    this.cartridgeInfo = cartridge.info;
    this.reset();
    return { ...cartridge.info };
  }

  reset(): void {
    this.interrupts.reset();
    this.timer.reset();
    this.serial.reset();
    this.joypad.reset();
    this.ppu.reset();
    this.mmu.reset();
    this.cpu.reset();
    this.breakpointHit = false;
  }

  getCartridgeInfo(): CartridgeInfo | null {
    return this.cartridgeInfo === null ? null : { ...this.cartridgeInfo };
  }

  stepInstruction(): number {
    if (this.cartridgeInfo === null) return 0;
    const cycles = this.cpu.step();
    // While halted, PC already points past the HALT but that instruction isn't due yet.
    this.breakpointHit =
      this.breakpoints.size !== 0 && !this.cpu.halted && this.breakpoints.has(this.cpu.pc);
    return cycles;
  }

  /** Runs until the next scanline starts, or for one scanline's worth of cycles while the LCD is off. */
  stepScanline(): number {
    if (this.cartridgeInfo === null) return 0;
    const startLine = this.ppu.line;
    let cycles = 0;
    do {
      cycles += this.stepInstruction();
    } while (
      !this.breakpointHit &&
      this.ppu.line === startLine &&
      cycles < this.cycleLimit(CYCLES_PER_SCANLINE)
    );
    return cycles;
  }

  /** Runs until the next VBlank, or for one frame's worth of cycles while the LCD is off. */
  stepFrame(): number {
    if (this.cartridgeInfo === null) return 0;
    const startFrame = this.ppu.frameCount;
    let cycles = 0;
    do {
      cycles += this.stepInstruction();
    } while (
      !this.breakpointHit &&
      this.ppu.frameCount === startFrame &&
      cycles < this.cycleLimit(CYCLES_PER_FRAME)
    );
    return cycles;
  }

  /**
   * Bounds the scanline and frame loops. Instructions overshoot the boundary by a few cycles, so
   * with the LCD running the limit needs slack; it only guards against STOP and LCD toggling.
   */
  private cycleLimit(period: number): number {
    return this.ppu.lcdEnabled() && !this.cpu.stopped ? period * 2 : period;
  }

  setButton(button: JoypadButton, pressed: boolean): void {
    this.joypad.setButton(button, pressed);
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
    return this.cpu.getState();
  }

  getPpuState(): PpuState {
    return this.ppu.getState();
  }

  /** 160x144 RGBA pixels, redrawn in place one scanline at a time. */
  getFramebuffer(): Uint32Array {
    return this.ppu.framebuffer;
  }

  getVramTiles(): Uint32Array {
    return this.ppu.renderTileSheet();
  }

  readMemoryRange(start: number, length: number): Uint8Array {
    const bytes = new Uint8Array(Math.max(0, length));
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = this.mmu.peek((start + i) & 0xffff);
    }
    return bytes;
  }

  disassemble(startAddress: number, count: number): DisassembledInstruction[] {
    return disassemble((address) => this.mmu.peek(address), startAddress, count);
  }

  getSerialOutput(): string {
    return this.serial.output;
  }
}
