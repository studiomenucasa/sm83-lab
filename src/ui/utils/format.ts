import type { PpuState } from '../../contracts/emulator.ts';

export function hex8(n: number): string {
  return (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

export function hex16(n: number): string {
  return (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

export function toAsciiChar(byte: number): string {
  const b = byte & 0xff;
  return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
}

export function formatCycles(cycles: number): string {
  return cycles.toLocaleString('en-US');
}

export const PPU_MODE_META: Record<
  PpuState['mode'],
  { short: string; label: string }
> = {
  0: { short: 'HBLK', label: 'H-Blank' },
  1: { short: 'VBLK', label: 'V-Blank' },
  2: { short: 'OAM', label: 'OAM Scan' },
  3: { short: 'XFER', label: 'LCD Transfer' },
};
