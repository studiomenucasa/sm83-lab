import { INT_TIMER } from './interrupts.ts';
import type { InterruptController } from './interrupts.ts';

/** Bit of the 16-bit system counter that clocks TIMA, indexed by TAC bits 0-1. */
const TAC_COUNTER_BIT = new Uint16Array([1 << 9, 1 << 3, 1 << 5, 1 << 7]);

/**
 * System counter when the DMG boot ROM hands over at 0x0100. The bus ticks before each access,
 * so the first opcode fetch happens at 0xABCC, as on hardware.
 */
const POST_BOOT_COUNTER = 0xabc8;

/**
 * DIV/TIMA/TMA/TAC, stepped once per M-cycle.
 *
 * DIV is the top byte of a free-running 16-bit counter. TIMA counts falling edges of
 * (selected counter bit AND timer enable), so writes to DIV and TAC can clock it too.
 * After an overflow TIMA reads 0 for one M-cycle before TMA is loaded and the IRQ raised.
 */
export class Timer {
  private counter = POST_BOOT_COUNTER;
  private tima = 0;
  private tma = 0;
  private tac = 0;
  private overflowPending = false;
  private reloading = false;
  private readonly interrupts: InterruptController;

  constructor(interrupts: InterruptController) {
    this.interrupts = interrupts;
  }

  reset(): void {
    this.counter = POST_BOOT_COUNTER;
    this.tima = 0;
    this.tma = 0;
    this.tac = 0;
    this.overflowPending = false;
    this.reloading = false;
  }

  tick(): void {
    this.reloading = false;
    if (this.overflowPending) {
      this.overflowPending = false;
      this.reloading = true;
      this.tima = this.tma;
      this.interrupts.requestLate(INT_TIMER);
    }
    this.update((this.counter + 4) & 0xffff, this.tac);
  }

  resetDivider(): void {
    this.update(0, this.tac);
  }

  read(addr: number): number {
    switch (addr) {
      case 0xff04: return this.counter >> 8;
      case 0xff05: return this.tima;
      case 0xff06: return this.tma;
      default: return this.tac | 0xf8;
    }
  }

  write(addr: number, value: number): void {
    switch (addr) {
      case 0xff04:
        this.resetDivider();
        break;
      case 0xff05:
        // Ignored in the reload cycle; in the cycle before it, cancels the reload and IRQ.
        if (!this.reloading) {
          this.tima = value;
          this.overflowPending = false;
        }
        break;
      case 0xff06:
        this.tma = value;
        if (this.reloading) this.tima = value;
        break;
      default:
        this.update(this.counter, value & 0x07);
    }
  }

  private update(counter: number, tac: number): void {
    const before = this.inputHigh();
    this.counter = counter;
    this.tac = tac;
    if (before && !this.inputHigh()) {
      this.tima = (this.tima + 1) & 0xff;
      this.overflowPending = this.tima === 0;
    }
  }

  private inputHigh(): boolean {
    return (this.tac & 0x04) !== 0 && (this.counter & TAC_COUNTER_BIT[this.tac & 0x03]) !== 0;
  }
}
