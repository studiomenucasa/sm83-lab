export const INT_VBLANK = 0x01;
export const INT_STAT = 0x02;
export const INT_TIMER = 0x04;
export const INT_SERIAL = 0x08;
export const INT_JOYPAD = 0x10;

/** The IF (0xFF0F) and IE (0xFFFF) registers, shared by the CPU and every device that raises IRQs. */
export class InterruptController {
  flags = 0x01;
  enable = 0x00;
  /** Requests from the second half of this M-cycle. A halted CPU samples IF halfway through. */
  private late = 0;

  reset(): void {
    this.flags = 0x01; // the boot ROM leaves a VBlank request pending
    this.enable = 0x00;
    this.late = 0;
  }

  /** Called at the start of every M-cycle. */
  tick(): void {
    this.late = 0;
  }

  request(mask: number): void {
    this.flags |= mask;
  }

  /** For IRQs in the second half of an M-cycle: a halted CPU only notices them in the next one. */
  requestLate(mask: number): void {
    this.late |= mask & ~this.flags;
    this.flags |= mask;
  }

  pending(): number {
    return this.flags & this.enable & 0x1f;
  }

  /** Pending interrupts as seen by a halted CPU. */
  pendingInHalt(): number {
    return this.pending() & ~this.late;
  }
}
