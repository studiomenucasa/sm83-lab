import type { InterruptController } from '../interrupts.ts';
import type { Joypad } from '../joypad.ts';
import type { Ppu } from '../ppu/ppu.ts';
import type { Timer } from '../timer.ts';
import type { Mapper } from './mappers.ts';
import type { Serial } from './serial.ts';

const OAM_SIZE = 0xa0;

/** Bits that always read back as 1 for the sound registers 0xFF10-0xFF2F. */
const SOUND_READ_MASK = new Uint8Array([
  0x80, 0x3f, 0x00, 0xff, 0xbf, // NR10-NR14
  0xff, 0x3f, 0x00, 0xff, 0xbf, // unused, NR21-NR24
  0x7f, 0xff, 0x9f, 0xff, 0xbf, // NR30-NR34
  0xff, 0xff, 0x00, 0x00, 0xbf, // unused, NR41-NR44
  0x00, 0x00, 0x70, //             NR50-NR52
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
]);

/** Sound registers 0xFF10-0xFF26 as the DMG boot ROM leaves them. */
const SOUND_POST_BOOT = new Uint8Array([
  0x80, 0xbf, 0xf3, 0xff, 0xbf,
  0x00, 0x3f, 0x00, 0xff, 0xbf,
  0x7f, 0xff, 0x9f, 0xff, 0xbf,
  0x00, 0xff, 0x00, 0x00, 0xbf,
  0x77, 0xf3, 0x81,
]);

/**
 * The 64 KB address bus. The CPU calls tick() once per M-cycle, which is what keeps every
 * device in lockstep with individual memory accesses rather than whole instructions.
 */
export class Mmu {
  /** T-cycles elapsed since reset. */
  cycles = 0;

  private mapper: Mapper | null = null;
  private readonly wram = new Uint8Array(0x2000);
  private readonly hram = new Uint8Array(0x7f);
  /** 0xFF10-0xFF3F: register storage only, there is no APU yet. */
  private readonly sound = new Uint8Array(0x30);

  private dmaRegister = 0xff;
  private dmaSource = 0;
  private dmaIndex = OAM_SIZE; // OAM_SIZE when idle, negative during the start-up delay
  private dmaBlocksOam = false;

  private readonly interrupts: InterruptController;
  private readonly timer: Timer;
  private readonly serial: Serial;
  private readonly joypad: Joypad;
  private readonly ppu: Ppu;

  constructor(
    interrupts: InterruptController,
    timer: Timer,
    serial: Serial,
    joypad: Joypad,
    ppu: Ppu,
  ) {
    this.interrupts = interrupts;
    this.timer = timer;
    this.serial = serial;
    this.joypad = joypad;
    this.ppu = ppu;
    this.reset();
  }

  insertCartridge(mapper: Mapper): void {
    this.mapper = mapper;
  }

  reset(): void {
    this.cycles = 0;
    this.wram.fill(0);
    this.hram.fill(0);
    this.sound.fill(0);
    this.sound.set(SOUND_POST_BOOT);
    this.dmaRegister = 0xff;
    this.dmaIndex = OAM_SIZE;
    this.dmaBlocksOam = false;
    this.mapper?.reset();
  }

  /** Advances all hardware by one M-cycle (4 T-cycles). */
  tick(): void {
    this.cycles += 4;
    this.interrupts.tick();
    this.timer.tick();
    this.serial.tick();
    this.ppu.tick();
    if (this.dmaIndex < OAM_SIZE) this.tickDma();
    else this.dmaBlocksOam = false;
  }

  /** What the CPU sees: VRAM and OAM read as 0xFF while the PPU or DMA is using them. */
  read(addr: number): number {
    if (addr >= 0x8000 && addr < 0xa000 && !this.ppu.vramReadable()) return 0xff;
    if (addr >= 0xfe00 && addr < 0xff00 && (this.dmaBlocksOam || !this.ppu.oamReadable())) return 0xff;
    return this.peek(addr);
  }

  /** Raw memory contents without side effects or access blocking, for DMA and the debugger. */
  peek(addr: number): number {
    if (addr < 0x8000) return this.mapper === null ? 0xff : this.mapper.readRom(addr);
    if (addr < 0xa000) return this.ppu.vram[addr & 0x1fff];
    if (addr < 0xc000) return this.mapper === null ? 0xff : this.mapper.readRam(addr);
    if (addr < 0xfe00) return this.wram[addr & 0x1fff]; // includes Echo RAM at 0xE000
    if (addr < 0xfea0) return this.ppu.oam[addr & 0xff];
    if (addr < 0xff00) return 0x00;
    if (addr < 0xff80) return this.readIo(addr);
    return addr === 0xffff ? this.interrupts.enable : this.hram[addr & 0x7f];
  }

  write(addr: number, value: number): void {
    if (addr < 0x8000) this.mapper?.writeRom(addr, value);
    else if (addr < 0xa000) {
      if (this.ppu.vramWritable()) this.ppu.vram[addr & 0x1fff] = value;
    } else if (addr < 0xc000) this.mapper?.writeRam(addr, value);
    else if (addr < 0xfe00) this.wram[addr & 0x1fff] = value;
    else if (addr < 0xff00) {
      if (addr < 0xfea0 && !this.dmaBlocksOam && this.ppu.oamWritable()) this.ppu.oam[addr & 0xff] = value;
    } else if (addr < 0xff80) this.writeIo(addr, value);
    else if (addr === 0xffff) this.interrupts.enable = value;
    else this.hram[addr & 0x7f] = value;
  }

  private readIo(addr: number): number {
    if (addr >= 0xff10 && addr < 0xff30) return this.sound[addr - 0xff10] | SOUND_READ_MASK[addr - 0xff10];
    if (addr >= 0xff30 && addr < 0xff40) return this.sound[addr - 0xff10]; // wave RAM
    if (addr === 0xff46) return this.dmaRegister;
    if (addr >= 0xff40 && addr <= 0xff4b) return this.ppu.readRegister(addr);
    if (addr >= 0xff04 && addr <= 0xff07) return this.timer.read(addr);
    if (addr === 0xff00) return this.joypad.read();
    if (addr === 0xff01 || addr === 0xff02) return this.serial.read(addr);
    if (addr === 0xff0f) return this.interrupts.flags | 0xe0;
    return 0xff;
  }

  private writeIo(addr: number, value: number): void {
    if (addr >= 0xff10 && addr < 0xff40) {
      // NR52's channel status bits are read-only.
      this.sound[addr - 0xff10] = addr === 0xff26 ? value & 0x80 : value;
    } else if (addr === 0xff46) {
      this.dmaRegister = value;
      this.dmaSource = value << 8;
      this.dmaIndex = -1;
    } else if (addr >= 0xff40 && addr <= 0xff4b) this.ppu.writeRegister(addr, value);
    else if (addr >= 0xff04 && addr <= 0xff07) this.timer.write(addr, value);
    else if (addr === 0xff00) this.joypad.write(value);
    else if (addr === 0xff01 || addr === 0xff02) this.serial.write(addr, value);
    else if (addr === 0xff0f) this.interrupts.flags = value & 0x1f;
  }

  /** Copies one byte per M-cycle, after a one-cycle start-up delay. */
  private tickDma(): void {
    if (this.dmaIndex >= 0) {
      this.dmaBlocksOam = true;
      // Sources above 0xDFFF hit the external bus, where only the WRAM echo answers.
      let source = this.dmaSource + this.dmaIndex;
      if (source >= 0xe000) source -= 0x2000;
      this.ppu.oam[this.dmaIndex] = this.peek(source);
    }
    this.dmaIndex++;
  }
}
