import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameBoy } from '../src/core/gameboy.ts';

const ROM_DIR = new URL('./roms/cpu_instrs/', import.meta.url);
const DEFAULT_MAX_CYCLES = 50_000_000;

const ROMS = [
  '01-special.gb',
  '02-interrupts.gb',
  '03-op sp,hl.gb',
  '04-op r,imm.gb',
  '05-op rp.gb',
  '06-ld r,r.gb',
  '07-jr,jp,call,ret,rst.gb',
  '08-misc instrs.gb',
  '09-op r,r.gb',
  '10-bit ops.gb',
  '11-op a,(hl).gb',
];

/** At real DMG speed these two need about 58M and 74M T-cycles, so 50M can never be enough. */
const MAX_CYCLES_OVERRIDE: Record<string, number> = {
  '10-bit ops.gb': 80_000_000,
  '11-op a,(hl).gb': 80_000_000,
};

/** Runs until the ROM reports a verdict over serial or the cycle budget runs out. */
function runToVerdict(romName: string): string {
  const maxCycles = MAX_CYCLES_OVERRIDE[romName] ?? DEFAULT_MAX_CYCLES;
  const gameBoy = new GameBoy();
  gameBoy.loadRom(readFileSync(new URL(encodeURIComponent(romName), ROM_DIR)));
  let cycles = 0;
  while (cycles < maxCycles && !/Passed|Failed/.test(gameBoy.getSerialOutput())) {
    cycles += gameBoy.stepFrame();
  }
  return gameBoy.getSerialOutput();
}

describe('Blargg cpu_instrs', () => {
  it.each(ROMS)('%s', (romName) => {
    expect(runToVerdict(romName)).toContain('Passed');
  });
});
