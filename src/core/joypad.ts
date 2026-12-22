import type { JoypadButton } from '../contracts/emulator.ts';
import { INT_JOYPAD } from './interrupts.ts';
import type { InterruptController } from './interrupts.ts';

/** Low nibble: d-pad lines. High nibble: action button lines. */
const BUTTON_MASK: Record<JoypadButton, number> = {
  right: 0x01,
  left: 0x02,
  up: 0x04,
  down: 0x08,
  a: 0x10,
  b: 0x20,
  select: 0x40,
  start: 0x80,
};

/** P1/JOYP (0xFF00). Lines are active low. */
export class Joypad {
  private pressed = 0;
  private select = 0x00;
  private readonly interrupts: InterruptController;

  constructor(interrupts: InterruptController) {
    this.interrupts = interrupts;
  }

  /** Held buttons survive a reset, as they are physical state. */
  reset(): void {
    this.select = 0x00;
  }

  setButton(button: JoypadButton, pressed: boolean): void {
    const before = this.lines();
    if (pressed) this.pressed |= BUTTON_MASK[button];
    else this.pressed &= ~BUTTON_MASK[button];
    this.raiseOnFallingEdge(before);
  }

  read(): number {
    return 0xc0 | this.select | this.lines();
  }

  write(value: number): void {
    const before = this.lines();
    this.select = value & 0x30;
    this.raiseOnFallingEdge(before);
  }

  /** True while any selected line is pulled low; this is what wakes the CPU from STOP. */
  isActive(): boolean {
    return this.lines() !== 0x0f;
  }

  private lines(): number {
    let low = 0;
    if ((this.select & 0x10) === 0) low |= this.pressed & 0x0f;
    if ((this.select & 0x20) === 0) low |= this.pressed >> 4;
    return ~low & 0x0f;
  }

  private raiseOnFallingEdge(before: number): void {
    if ((before & ~this.lines()) !== 0) this.interrupts.request(INT_JOYPAD);
  }
}
