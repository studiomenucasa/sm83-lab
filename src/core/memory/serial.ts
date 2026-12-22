import { INT_SERIAL } from '../interrupts.ts';
import type { InterruptController } from '../interrupts.ts';

/** 8 bits at 8192 Hz. */
const TRANSFER_CYCLES = 4096;

/** Keeps a ROM that streams serial data forever from growing the log without bound. */
const MAX_LOG_CHARS = 0x10000;

/** SB/SC (0xFF01/0xFF02) with no link partner attached; every sent byte is logged as ASCII. */
export class Serial {
  output = '';
  private data = 0x00;
  private control = 0x00;
  private remaining = 0;
  private readonly interrupts: InterruptController;

  constructor(interrupts: InterruptController) {
    this.interrupts = interrupts;
  }

  reset(): void {
    this.output = '';
    this.data = 0x00;
    this.control = 0x00;
    this.remaining = 0;
  }

  tick(): void {
    if (this.remaining === 0) return;
    this.remaining -= 4;
    if (this.remaining === 0) {
      this.data = 0xff; // a disconnected line reads high
      this.control &= 0x7f;
      this.interrupts.request(INT_SERIAL);
    }
  }

  read(addr: number): number {
    return addr === 0xff01 ? this.data : this.control | 0x7e;
  }

  write(addr: number, value: number): void {
    if (addr === 0xff01) {
      this.data = value;
      return;
    }
    this.control = value & 0x81;
    // Only the internal clock (bit 0) can drive a transfer when nothing is connected.
    if (this.control === 0x81) {
      this.output += String.fromCharCode(this.data);
      if (this.output.length > MAX_LOG_CHARS) this.output = this.output.slice(-MAX_LOG_CHARS / 2);
      this.remaining = TRANSFER_CYCLES;
    } else {
      this.remaining = 0;
    }
  }
}
