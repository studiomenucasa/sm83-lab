import type { CartridgeInfo } from '../../contracts/emulator.ts';
import { Mbc0, Mbc1, Mbc3 } from './mappers.ts';
import type { Mapper } from './mappers.ts';

const HEADER_END = 0x0150;
const ROM_BANK_SIZE = 0x4000;

const TYPE_NAMES: Record<number, string> = {
  0x00: 'ROM ONLY',
  0x01: 'MBC1',
  0x02: 'MBC1+RAM',
  0x03: 'MBC1+RAM+BAT',
  0x05: 'MBC2',
  0x06: 'MBC2+BAT',
  0x08: 'ROM+RAM',
  0x09: 'ROM+RAM+BAT',
  0x0f: 'MBC3+TIMER+BAT',
  0x10: 'MBC3+TIMER+RAM+BAT',
  0x11: 'MBC3',
  0x12: 'MBC3+RAM',
  0x13: 'MBC3+RAM+BAT',
  0x19: 'MBC5',
  0x1a: 'MBC5+RAM',
  0x1b: 'MBC5+RAM+BAT',
  0x1c: 'MBC5+RUMBLE',
  0x1d: 'MBC5+RUMBLE+RAM',
  0x1e: 'MBC5+RUMBLE+RAM+BAT',
};

const RAM_SIZES_KB = [0, 2, 8, 32, 128, 64];

export interface Cartridge {
  info: CartridgeInfo;
  mapper: Mapper;
}

/** Parses the header at 0x0134-0x0149 and builds the matching mapper. Throws on unusable ROMs. */
export function loadCartridge(rom: Uint8Array): Cartridge {
  if (rom.length < HEADER_END) {
    throw new Error(`ROM is too small to contain a cartridge header (${rom.length} bytes)`);
  }

  const type = rom[0x0147];
  const typeName = TYPE_NAMES[type] ?? `UNKNOWN $${type.toString(16).toUpperCase().padStart(2, '0')}`;
  const isMbc1 = type >= 0x01 && type <= 0x03;
  const isMbc0 = type === 0x00 || type === 0x08 || type === 0x09;
  const isMbc3 = type >= 0x0f && type <= 0x13;
  if (!isMbc0 && !isMbc1 && !isMbc3) {
    throw new Error(`Unsupported cartridge type: ${typeName}`);
  }

  const hasRam = typeName.includes('RAM');
  const ramSizeKb = hasRam ? (RAM_SIZES_KB[rom[0x0149]] ?? 0) : 0;
  const ram = new Uint8Array(ramSizeKb * 1024);
  const hasBattery = typeName.endsWith('BAT');
  const image = padToPowerOfTwoBanks(rom);
  const MapperType = isMbc3 ? Mbc3 : isMbc1 ? Mbc1 : Mbc0;

  return {
    info: {
      title: parseTitle(rom),
      mbcType: typeName,
      romSizeKb: rom[0x0148] <= 0x08 ? 32 << rom[0x0148] : image.length / 1024,
      ramSizeKb,
    },
    mapper: new MapperType(image, ram, hasBattery),
  };
}

function parseTitle(rom: Uint8Array): string {
  // On CGB-aware carts the last title byte is the CGB flag (bit 7 set), not text.
  let title = '';
  for (let addr = 0x0134; addr <= 0x0143; addr++) {
    const byte = rom[addr];
    if (byte === 0) break;
    if (byte >= 0x20 && byte <= 0x7e) title += String.fromCharCode(byte);
  }
  return title.trim() || 'UNTITLED';
}

/** Copies the ROM into a power-of-two number of banks (min 2) so bank numbers can be masked. */
function padToPowerOfTwoBanks(rom: Uint8Array): Uint8Array {
  let size = ROM_BANK_SIZE * 2;
  while (size < rom.length) size *= 2;
  const image = new Uint8Array(size).fill(0xff);
  image.set(rom);
  return image;
}
