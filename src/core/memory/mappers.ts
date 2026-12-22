/** Cartridge-side address decoding for 0x0000-0x7FFF (ROM/control) and 0xA000-0xBFFF (RAM). */
export interface Mapper {
  /** Restores power-on banking. Battery-backed RAM is kept, other RAM is cleared. */
  reset(): void;
  readRom(addr: number): number;
  writeRom(addr: number, value: number): void;
  readRam(addr: number): number;
  writeRam(addr: number, value: number): void;
}

/** No banking: 32 KB ROM and optional unbanked RAM. */
export class Mbc0 implements Mapper {
  private readonly rom: Uint8Array;
  private readonly ram: Uint8Array;
  private readonly hasBattery: boolean;

  constructor(rom: Uint8Array, ram: Uint8Array, hasBattery: boolean) {
    this.rom = rom;
    this.ram = ram;
    this.hasBattery = hasBattery;
  }

  reset(): void {
    if (!this.hasBattery) this.ram.fill(0);
  }

  readRom(addr: number): number {
    return this.rom[addr];
  }

  writeRom(): void {}

  readRam(addr: number): number {
    if (this.ram.length === 0) return 0xff;
    return this.ram[addr & 0x1fff & (this.ram.length - 1)];
  }

  writeRam(addr: number, value: number): void {
    if (this.ram.length === 0) return;
    this.ram[addr & 0x1fff & (this.ram.length - 1)] = value;
  }
}

/** MBC1: up to 2 MB ROM / 32 KB RAM. ROM and RAM lengths must be powers of two. */
export class Mbc1 implements Mapper {
  private readonly rom: Uint8Array;
  private readonly ram: Uint8Array;
  private readonly hasBattery: boolean;

  private ramEnabled = false;
  private bank1 = 1; // 5 bits, never 0
  private bank2 = 0; // 2 bits: upper ROM bank bits, or the RAM bank
  private mode = 0;

  // Byte offsets derived from the registers above, so reads need no banking logic.
  private lowRomOffset = 0;
  private highRomOffset = 0x4000;
  private ramOffset = 0;

  constructor(rom: Uint8Array, ram: Uint8Array, hasBattery: boolean) {
    this.rom = rom;
    this.ram = ram;
    this.hasBattery = hasBattery;
  }

  reset(): void {
    this.ramEnabled = false;
    this.bank1 = 1;
    this.bank2 = 0;
    this.mode = 0;
    this.updateOffsets();
    if (!this.hasBattery) this.ram.fill(0);
  }

  readRom(addr: number): number {
    return this.rom[(addr < 0x4000 ? this.lowRomOffset : this.highRomOffset) | (addr & 0x3fff)];
  }

  writeRom(addr: number, value: number): void {
    switch (addr >> 13) {
      case 0:
        this.ramEnabled = (value & 0x0f) === 0x0a;
        return;
      case 1:
        // The 0 -> 1 fixup looks at all 5 bits, before masking to the ROM size.
        this.bank1 = value & 0x1f || 1;
        break;
      case 2:
        this.bank2 = value & 0x03;
        break;
      default:
        this.mode = value & 0x01;
    }
    this.updateOffsets();
  }

  readRam(addr: number): number {
    if (!this.ramEnabled || this.ram.length === 0) return 0xff;
    return this.ram[(this.ramOffset | (addr & 0x1fff)) & (this.ram.length - 1)];
  }

  writeRam(addr: number, value: number): void {
    if (!this.ramEnabled || this.ram.length === 0) return;
    this.ram[(this.ramOffset | (addr & 0x1fff)) & (this.ram.length - 1)] = value;
  }

  private updateOffsets(): void {
    const mask = this.rom.length - 1;
    const upper = this.bank2 << 19;
    this.lowRomOffset = this.mode === 1 ? upper & mask : 0;
    this.highRomOffset = (upper | (this.bank1 << 14)) & mask;
    this.ramOffset = this.mode === 1 ? this.bank2 << 13 : 0;
  }
}

/**
 * MBC3: up to 2 MB ROM / 32 KB RAM (4 MB / 64 KB on the MBC30 variant). The clock registers
 * can be written and read back, but time does not advance.
 */
export class Mbc3 implements Mapper {
  private readonly rom: Uint8Array;
  private readonly ram: Uint8Array;
  private readonly hasBattery: boolean;
  /** Seconds, minutes, hours, day low, day high/flags. */
  private readonly clock = new Uint8Array(5);

  private enabled = false; // gates both RAM and the clock
  private romOffset = 0x4000;
  private ramSelect = 0; // 0x00-0x07: RAM bank, 0x08-0x0C: clock register

  constructor(rom: Uint8Array, ram: Uint8Array, hasBattery: boolean) {
    this.rom = rom;
    this.ram = ram;
    this.hasBattery = hasBattery;
  }

  reset(): void {
    this.enabled = false;
    this.romOffset = 0x4000;
    this.ramSelect = 0;
    if (!this.hasBattery) this.ram.fill(0);
  }

  readRom(addr: number): number {
    return this.rom[addr < 0x4000 ? addr : this.romOffset | (addr & 0x3fff)];
  }

  writeRom(addr: number, value: number): void {
    switch (addr >> 13) {
      case 0:
        this.enabled = (value & 0x0f) === 0x0a;
        break;
      case 1: {
        // MBC30 is the only variant with more than 128 banks and an 8th bank bit.
        const bank = this.rom.length > 0x200000 ? value : value & 0x7f;
        this.romOffset = ((bank || 1) << 14) & (this.rom.length - 1);
        break;
      }
      case 2:
        this.ramSelect = value & 0x0f;
        break;
      // 0x6000-0x7FFF latches the clock, which is a no-op while it stands still.
    }
  }

  readRam(addr: number): number {
    if (!this.enabled) return 0xff;
    if (this.ramSelect >= 0x08) return this.clock[this.ramSelect - 0x08] ?? 0xff;
    if (this.ram.length === 0) return 0xff;
    return this.ram[((this.ramSelect << 13) | (addr & 0x1fff)) & (this.ram.length - 1)];
  }

  writeRam(addr: number, value: number): void {
    if (!this.enabled) return;
    if (this.ramSelect >= 0x08) this.clock[this.ramSelect - 0x08] = value;
    else if (this.ram.length !== 0) {
      this.ram[((this.ramSelect << 13) | (addr & 0x1fff)) & (this.ram.length - 1)] = value;
    }
  }
}
