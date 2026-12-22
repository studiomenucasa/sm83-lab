import type { CpuState } from '../../contracts/emulator.ts';
import type { InterruptController } from '../interrupts.ts';
import type { Joypad } from '../joypad.ts';
import type { Mmu } from '../memory/mmu.ts';
import type { Timer } from '../timer.ts';

// Register file slots follow the opcode encoding (B C D E H L - A). Slot 6 encodes (HL) in
// opcodes, which leaves it free to hold F.
const B = 0;
const C = 1;
const D = 2;
const E = 3;
const H = 4;
const L = 5;
const F = 6;
const A = 7;

const FLAG_Z = 0x80;
const FLAG_N = 0x40;
const FLAG_H = 0x20;
const FLAG_C = 0x10;

/**
 * Sharp SM83. Every memory access and internal delay ticks the bus by one M-cycle, so
 * instruction timing falls out of the accesses made rather than a cycle table.
 */
export class Cpu {
  readonly r = new Uint8Array(8);
  pc = 0;
  sp = 0;
  ime = false;
  halted = false;
  stopped = false;

  /** EI takes effect after the instruction that follows it. */
  private imePending = false;
  /** HALT bug: the next opcode fetch does not advance PC. */
  private haltBug = false;
  /** The M-cycle that ends a HALT also fetches the next opcode, so that fetch is already paid for. */
  private opcodeFetched = false;
  /** Set by the 11 undefined opcodes, which hang the CPU until power-off. */
  private locked = false;

  private readonly bus: Mmu;
  private readonly interrupts: InterruptController;
  private readonly timer: Timer;
  private readonly joypad: Joypad;

  constructor(bus: Mmu, interrupts: InterruptController, timer: Timer, joypad: Joypad) {
    this.bus = bus;
    this.interrupts = interrupts;
    this.timer = timer;
    this.joypad = joypad;
    this.reset();
  }

  /** DMG register state when the boot ROM jumps to the cartridge. */
  reset(): void {
    const r = this.r;
    r[A] = 0x01;
    r[F] = 0xb0;
    r[B] = 0x00;
    r[C] = 0x13;
    r[D] = 0x00;
    r[E] = 0xd8;
    r[H] = 0x01;
    r[L] = 0x4d;
    this.pc = 0x0100;
    this.sp = 0xfffe;
    this.ime = false;
    this.halted = false;
    this.stopped = false;
    this.imePending = false;
    this.haltBug = false;
    this.opcodeFetched = false;
    this.locked = false;
  }

  getState(): CpuState {
    const r = this.r;
    const f = r[F];
    return {
      a: r[A], f,
      b: r[B], c: r[C],
      d: r[D], e: r[E],
      h: r[H], l: r[L],
      sp: this.sp,
      pc: this.pc,
      flags: {
        z: (f & FLAG_Z) !== 0,
        n: (f & FLAG_N) !== 0,
        h: (f & FLAG_H) !== 0,
        c: (f & FLAG_C) !== 0,
      },
      ime: this.ime,
      halted: this.halted,
      totalCycles: this.bus.cycles,
    };
  }

  /** Runs one instruction, interrupt dispatch, or idle M-cycle. Returns T-cycles elapsed. */
  step(): number {
    const bus = this.bus;
    const start = bus.cycles;

    if (this.stopped) {
      // The system clock is off, so only the elapsed-time count moves.
      bus.cycles += 4;
      if (this.joypad.isActive()) this.stopped = false;
    } else if (this.locked) {
      bus.tick();
    } else if (this.halted) {
      bus.tick();
      if (this.interrupts.pendingInHalt() !== 0) {
        this.halted = false;
        if (this.ime) this.dispatchInterrupt();
        else this.opcodeFetched = true;
      }
    } else {
      if (this.opcodeFetched) this.opcodeFetched = false;
      else bus.tick();
      const opcode = bus.read(this.pc);
      // Sampled after the fetch, so an IRQ raised during that M-cycle pre-empts the opcode.
      if (this.ime && this.interrupts.pending() !== 0) {
        this.dispatchInterrupt();
      } else {
        if (this.imePending) {
          this.imePending = false;
          this.ime = true;
        }
        if (this.haltBug) this.haltBug = false;
        else this.pc = (this.pc + 1) & 0xffff;
        this.execute(opcode);
      }
    }

    return bus.cycles - start;
  }

  // --- Bus access: one M-cycle each ---

  private read(addr: number): number {
    this.bus.tick();
    return this.bus.read(addr);
  }

  private write(addr: number, value: number): void {
    this.bus.tick();
    this.bus.write(addr, value);
  }

  private imm8(): number {
    const value = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }

  private imm16(): number {
    const lo = this.imm8();
    return lo | (this.imm8() << 8);
  }

  private push(value: number): void {
    this.sp = (this.sp - 1) & 0xffff;
    this.write(this.sp, value >> 8);
    this.sp = (this.sp - 1) & 0xffff;
    this.write(this.sp, value & 0xff);
  }

  private pop(): number {
    const lo = this.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const hi = this.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return lo | (hi << 8);
  }

  // --- Operand decoding ---

  private getHL(): number {
    return (this.r[H] << 8) | this.r[L];
  }

  /** 3-bit operand: B C D E H L (HL) A. */
  private getR8(index: number): number {
    return index === 6 ? this.read(this.getHL()) : this.r[index];
  }

  private setR8(index: number, value: number): void {
    if (index === 6) this.write(this.getHL(), value);
    else this.r[index] = value;
  }

  /** 2-bit operand: BC DE HL SP. */
  private getR16(index: number): number {
    return index === 3 ? this.sp : (this.r[index * 2] << 8) | this.r[index * 2 + 1];
  }

  private setR16(index: number, value: number): void {
    if (index === 3) {
      this.sp = value;
    } else {
      this.r[index * 2] = value >> 8;
      this.r[index * 2 + 1] = value;
    }
  }

  /** Address for LD A,(rr) / LD (rr),A: BC DE HL+ HL-. */
  private indirectAddress(index: number): number {
    if (index < 2) return this.getR16(index);
    const hl = this.getHL();
    this.setR16(2, (index === 2 ? hl + 1 : hl - 1) & 0xffff);
    return hl;
  }

  /** 2-bit condition: NZ Z NC C. */
  private condition(index: number): boolean {
    const flag = this.r[F] & (index < 2 ? FLAG_Z : FLAG_C);
    return (index & 1) === 0 ? flag === 0 : flag !== 0;
  }

  // --- Interrupts and power states ---

  /** 5 M-cycles in total: the discarded opcode fetch (or last HALT cycle) in step(), plus 4 here. */
  private dispatchInterrupt(): void {
    this.ime = false;
    this.bus.tick();
    this.sp = (this.sp - 1) & 0xffff;
    this.write(this.sp, this.pc >> 8);
    // The vector is chosen between the two pushes: if SP was 0 the first one has just
    // overwritten IE, which can retarget the dispatch or cancel it (jumping to 0x0000).
    const pending = this.interrupts.pending();
    this.sp = (this.sp - 1) & 0xffff;
    this.write(this.sp, this.pc & 0xff);
    if (pending === 0) {
      this.pc = 0x0000;
    } else {
      const bit = pending & -pending;
      this.interrupts.flags &= ~bit;
      this.pc = 0x0040 + (31 - Math.clz32(bit)) * 8;
    }
    this.bus.tick();
  }

  private halt(): void {
    if (this.interrupts.pending() === 0) {
      this.halted = true;
    } else if (this.ime) {
      // Already pending (EI; HALT): it is serviced now and returns to the HALT itself.
      this.pc = (this.pc - 1) & 0xffff;
    } else {
      this.haltBug = true;
    }
  }

  private stop(): void {
    this.pc = (this.pc + 1) & 0xffff; // the padding byte is skipped, not read
    this.timer.resetDivider();
    this.stopped = !this.joypad.isActive();
  }

  // --- ALU ---

  /** ADD ADC SUB SBC AND XOR OR CP, selected by opcode bits 3-5. */
  private alu(operation: number, value: number): void {
    const r = this.r;
    const a = r[A];
    switch (operation) {
      case 0:
        this.add(value, 0);
        break;
      case 1:
        this.add(value, (r[F] >> 4) & 1);
        break;
      case 2:
        r[A] = this.subtract(value, 0);
        break;
      case 3:
        r[A] = this.subtract(value, (r[F] >> 4) & 1);
        break;
      case 4:
        r[A] = a & value;
        r[F] = (r[A] === 0 ? FLAG_Z : 0) | FLAG_H;
        break;
      case 5:
        r[A] = a ^ value;
        r[F] = r[A] === 0 ? FLAG_Z : 0;
        break;
      case 6:
        r[A] = a | value;
        r[F] = r[A] === 0 ? FLAG_Z : 0;
        break;
      default:
        this.subtract(value, 0);
    }
  }

  private add(value: number, carry: number): void {
    const a = this.r[A];
    const sum = a + value + carry;
    this.r[A] = sum;
    this.r[F] =
      ((sum & 0xff) === 0 ? FLAG_Z : 0) |
      ((a & 0x0f) + (value & 0x0f) + carry > 0x0f ? FLAG_H : 0) |
      (sum > 0xff ? FLAG_C : 0);
  }

  /** Sets flags for A - value - carry and returns the result without storing it (for CP). */
  private subtract(value: number, carry: number): number {
    const a = this.r[A];
    const diff = a - value - carry;
    this.r[F] =
      ((diff & 0xff) === 0 ? FLAG_Z : 0) |
      FLAG_N |
      ((a & 0x0f) - (value & 0x0f) - carry < 0 ? FLAG_H : 0) |
      (diff < 0 ? FLAG_C : 0);
    return diff & 0xff;
  }

  private inc8(value: number): number {
    const result = (value + 1) & 0xff;
    this.r[F] =
      (this.r[F] & FLAG_C) | (result === 0 ? FLAG_Z : 0) | ((result & 0x0f) === 0 ? FLAG_H : 0);
    return result;
  }

  private dec8(value: number): number {
    const result = (value - 1) & 0xff;
    this.r[F] =
      (this.r[F] & FLAG_C) |
      (result === 0 ? FLAG_Z : 0) |
      FLAG_N |
      ((result & 0x0f) === 0x0f ? FLAG_H : 0);
    return result;
  }

  private addHL(value: number): void {
    const hl = this.getHL();
    const sum = hl + value;
    this.r[F] =
      (this.r[F] & FLAG_Z) |
      ((hl & 0x0fff) + (value & 0x0fff) > 0x0fff ? FLAG_H : 0) |
      (sum > 0xffff ? FLAG_C : 0);
    this.setR16(2, sum & 0xffff);
  }

  /** SP + signed immediate. H and C come from the unsigned addition of the low bytes. */
  private spPlusImm8(): number {
    const offset = this.imm8();
    const sp = this.sp;
    this.r[F] =
      ((sp & 0x0f) + (offset & 0x0f) > 0x0f ? FLAG_H : 0) |
      ((sp & 0xff) + offset > 0xff ? FLAG_C : 0);
    return (sp + ((offset << 24) >> 24)) & 0xffff;
  }

  /** Corrects A to packed BCD after an add or subtract, using the N/H/C it left behind. */
  private daa(): void {
    const f = this.r[F];
    const a = this.r[A];
    let correction = 0;
    let carry = f & FLAG_C;
    if ((f & FLAG_N) !== 0) {
      if ((f & FLAG_H) !== 0) correction |= 0x06;
      if (carry !== 0) correction |= 0x60;
      this.r[A] = a - correction;
    } else {
      if ((f & FLAG_H) !== 0 || (a & 0x0f) > 0x09) correction |= 0x06;
      if (carry !== 0 || a > 0x99) {
        correction |= 0x60;
        carry = FLAG_C;
      }
      this.r[A] = a + correction;
    }
    this.r[F] = (this.r[A] === 0 ? FLAG_Z : 0) | (f & FLAG_N) | carry;
  }

  /** RLC RRC RL RR SLA SRA SWAP SRL, selected by opcode bits 3-5. */
  private rotate(operation: number, value: number): number {
    const carryIn = (this.r[F] >> 4) & 1;
    let result: number;
    let carryOut = operation & 1 ? value & 1 : value >> 7;
    switch (operation) {
      case 0: result = (value << 1) | carryOut; break;
      case 1: result = (value >> 1) | (carryOut << 7); break;
      case 2: result = (value << 1) | carryIn; break;
      case 3: result = (value >> 1) | (carryIn << 7); break;
      case 4: result = value << 1; break;
      case 5: result = (value >> 1) | (value & 0x80); break;
      case 6: result = (value << 4) | (value >> 4); carryOut = 0; break;
      default: result = value >> 1;
    }
    result &= 0xff;
    this.r[F] = (result === 0 ? FLAG_Z : 0) | (carryOut !== 0 ? FLAG_C : 0);
    return result;
  }

  // --- Control flow ---

  private jumpRelative(taken: boolean): void {
    const offset = this.imm8();
    if (!taken) return;
    this.bus.tick();
    this.pc = (this.pc + ((offset << 24) >> 24)) & 0xffff;
  }

  private jump(taken: boolean): void {
    const target = this.imm16();
    if (!taken) return;
    this.bus.tick();
    this.pc = target;
  }

  private call(taken: boolean): void {
    const target = this.imm16();
    if (taken) this.callTo(target);
  }

  private callTo(target: number): void {
    this.bus.tick();
    this.push(this.pc);
    this.pc = target;
  }

  private ret(): void {
    this.pc = this.pop();
    this.bus.tick();
  }

  // --- Instruction execution ---

  private execute(op: number): void {
    const r = this.r;

    if (op >= 0x40 && op < 0xc0) {
      if (op >= 0x80) this.alu((op >> 3) & 7, this.getR8(op & 7));
      else if (op === 0x76) this.halt();
      else this.setR8((op >> 3) & 7, this.getR8(op & 7));
      return;
    }

    switch (op) {
      case 0x00: // NOP
        break;
      case 0x10:
        this.stop();
        break;

      // --- 8-bit loads ---
      case 0x06: case 0x0e: case 0x16: case 0x1e:
      case 0x26: case 0x2e: case 0x36: case 0x3e: // LD r, n
        this.setR8(op >> 3, this.imm8());
        break;
      case 0x02: case 0x12: case 0x22: case 0x32: // LD (rr), A
        this.write(this.indirectAddress(op >> 4), r[A]);
        break;
      case 0x0a: case 0x1a: case 0x2a: case 0x3a: // LD A, (rr)
        r[A] = this.read(this.indirectAddress(op >> 4));
        break;
      case 0xe0: // LDH (n), A
        this.write(0xff00 | this.imm8(), r[A]);
        break;
      case 0xf0: // LDH A, (n)
        r[A] = this.read(0xff00 | this.imm8());
        break;
      case 0xe2: // LD (C), A
        this.write(0xff00 | r[C], r[A]);
        break;
      case 0xf2: // LD A, (C)
        r[A] = this.read(0xff00 | r[C]);
        break;
      case 0xea: // LD (nn), A
        this.write(this.imm16(), r[A]);
        break;
      case 0xfa: // LD A, (nn)
        r[A] = this.read(this.imm16());
        break;

      // --- 16-bit loads ---
      case 0x01: case 0x11: case 0x21: case 0x31: // LD rr, nn
        this.setR16(op >> 4, this.imm16());
        break;
      case 0x08: { // LD (nn), SP
        const addr = this.imm16();
        this.write(addr, this.sp & 0xff);
        this.write((addr + 1) & 0xffff, this.sp >> 8);
        break;
      }
      case 0xf8: // LD HL, SP+e
        this.setR16(2, this.spPlusImm8());
        this.bus.tick();
        break;
      case 0xf9: // LD SP, HL
        this.sp = this.getHL();
        this.bus.tick();
        break;
      case 0xc5: case 0xd5: case 0xe5: // PUSH rr
        this.bus.tick();
        this.push(this.getR16((op >> 4) & 3));
        break;
      case 0xf5: // PUSH AF
        this.bus.tick();
        this.push((r[A] << 8) | r[F]);
        break;
      case 0xc1: case 0xd1: case 0xe1: // POP rr
        this.setR16((op >> 4) & 3, this.pop());
        break;
      case 0xf1: { // POP AF
        const af = this.pop();
        r[A] = af >> 8;
        r[F] = af & 0xf0;
        break;
      }

      // --- 8-bit arithmetic ---
      case 0x04: case 0x0c: case 0x14: case 0x1c:
      case 0x24: case 0x2c: case 0x34: case 0x3c: // INC r
        this.setR8(op >> 3, this.inc8(this.getR8(op >> 3)));
        break;
      case 0x05: case 0x0d: case 0x15: case 0x1d:
      case 0x25: case 0x2d: case 0x35: case 0x3d: // DEC r
        this.setR8(op >> 3, this.dec8(this.getR8(op >> 3)));
        break;
      case 0xc6: case 0xce: case 0xd6: case 0xde:
      case 0xe6: case 0xee: case 0xf6: case 0xfe: // ALU A, n
        this.alu((op >> 3) & 7, this.imm8());
        break;
      case 0x07: case 0x0f: case 0x17: case 0x1f: // RLCA RRCA RLA RRA
        r[A] = this.rotate(op >> 3, r[A]);
        r[F] &= FLAG_C;
        break;
      case 0x27:
        this.daa();
        break;
      case 0x2f: // CPL
        r[A] = ~r[A];
        r[F] |= FLAG_N | FLAG_H;
        break;
      case 0x37: // SCF
        r[F] = (r[F] & FLAG_Z) | FLAG_C;
        break;
      case 0x3f: // CCF
        r[F] = (r[F] & (FLAG_Z | FLAG_C)) ^ FLAG_C;
        break;

      // --- 16-bit arithmetic ---
      case 0x03: case 0x13: case 0x23: case 0x33: // INC rr
        this.setR16(op >> 4, (this.getR16(op >> 4) + 1) & 0xffff);
        this.bus.tick();
        break;
      case 0x0b: case 0x1b: case 0x2b: case 0x3b: // DEC rr
        this.setR16(op >> 4, (this.getR16(op >> 4) - 1) & 0xffff);
        this.bus.tick();
        break;
      case 0x09: case 0x19: case 0x29: case 0x39: // ADD HL, rr
        this.addHL(this.getR16(op >> 4));
        this.bus.tick();
        break;
      case 0xe8: // ADD SP, e
        this.sp = this.spPlusImm8();
        this.bus.tick();
        this.bus.tick();
        break;

      // --- Control flow ---
      case 0x18: // JR e
        this.jumpRelative(true);
        break;
      case 0x20: case 0x28: case 0x30: case 0x38: // JR cc, e
        this.jumpRelative(this.condition((op >> 3) & 3));
        break;
      case 0xc3: // JP nn
        this.jump(true);
        break;
      case 0xc2: case 0xca: case 0xd2: case 0xda: // JP cc, nn
        this.jump(this.condition((op >> 3) & 3));
        break;
      case 0xe9: // JP HL
        this.pc = this.getHL();
        break;
      case 0xcd: // CALL nn
        this.call(true);
        break;
      case 0xc4: case 0xcc: case 0xd4: case 0xdc: // CALL cc, nn
        this.call(this.condition((op >> 3) & 3));
        break;
      case 0xc9: // RET
        this.ret();
        break;
      case 0xc0: case 0xc8: case 0xd0: case 0xd8: // RET cc
        this.bus.tick();
        if (this.condition((op >> 3) & 3)) this.ret();
        break;
      case 0xd9: // RETI
        this.ret();
        this.ime = true;
        break;
      case 0xc7: case 0xcf: case 0xd7: case 0xdf:
      case 0xe7: case 0xef: case 0xf7: case 0xff: // RST
        this.callTo(op & 0x38);
        break;

      // --- Interrupt control ---
      case 0xf3: // DI
        this.ime = false;
        break;
      case 0xfb: // EI
        this.imePending = true;
        break;

      case 0xcb:
        this.executeCB(this.imm8());
        break;

      // 0xD3 0xDB 0xDD 0xE3 0xE4 0xEB 0xEC 0xED 0xF4 0xFC 0xFD
      default:
        this.locked = true;
    }
  }

  private executeCB(op: number): void {
    const target = op & 7;
    const bit = (op >> 3) & 7;
    const value = this.getR8(target);
    switch (op >> 6) {
      case 0:
        this.setR8(target, this.rotate(bit, value));
        break;
      case 1: // BIT
        this.r[F] = (this.r[F] & FLAG_C) | FLAG_H | ((value >> bit) & 1 ? 0 : FLAG_Z);
        break;
      case 2: // RES
        this.setR8(target, value & ~(1 << bit));
        break;
      default: // SET
        this.setR8(target, value | (1 << bit));
    }
  }
}
