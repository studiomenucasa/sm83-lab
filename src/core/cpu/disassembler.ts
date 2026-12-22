import type { DisassembledInstruction } from '../../contracts/emulator.ts';

const R8 = ['B', 'C', 'D', 'E', 'H', 'L', '(HL)', 'A'];
const R16 = ['BC', 'DE', 'HL', 'SP'];
const R16_STACK = ['BC', 'DE', 'HL', 'AF'];
const R16_INDIRECT = ['(BC)', '(DE)', '(HL+)', '(HL-)'];
const CONDITIONS = ['NZ', 'Z', 'NC', 'C'];
const ALU = ['ADD A,', 'ADC A,', 'SUB', 'SBC A,', 'AND', 'XOR', 'OR', 'CP'];
const ROTATES = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SWAP', 'SRL'];
const ACCUMULATOR_OPS = ['RLCA', 'RRCA', 'RLA', 'RRA', 'DAA', 'CPL', 'SCF', 'CCF'];

// Operand placeholders used in the templates below; each also fixes the instruction length.
const IMM8 = '{n}';
const IMM16 = '{nn}';
const RELATIVE = '{r}';
const SIGNED = '{e}';

/** Templates for opcodes that don't fit a regular column pattern. */
const IRREGULAR: Record<number, string> = {
  0x00: 'NOP',
  0x08: `LD (${IMM16}), SP`,
  0x10: 'STOP',
  0x18: `JR ${RELATIVE}`,
  0x76: 'HALT',
  0xc3: `JP ${IMM16}`,
  0xc9: 'RET',
  0xcd: `CALL ${IMM16}`,
  0xd9: 'RETI',
  0xe0: `LDH (${IMM8}), A`,
  0xe2: 'LD (C), A',
  0xe8: `ADD SP, ${SIGNED}`,
  0xe9: 'JP HL',
  0xea: `LD (${IMM16}), A`,
  0xf0: `LDH A, (${IMM8})`,
  0xf2: 'LD A, (C)',
  0xf3: 'DI',
  0xf8: `LD HL, SP${SIGNED}`,
  0xf9: 'LD SP, HL',
  0xfa: `LD A, (${IMM16})`,
  0xfb: 'EI',
};

/** One template per base opcode; undefined opcodes decode as data bytes. */
const BASE_TEMPLATES: string[] = Array.from({ length: 256 }, (_, op) => baseTemplate(op));

function baseTemplate(op: number): string {
  if (op in IRREGULAR) return IRREGULAR[op];
  const y = (op >> 3) & 7;
  const z = op & 7;
  const pair = y >> 1;

  switch (op >> 6) {
    case 0:
      switch (op & 0x0f) {
        case 0x1: return `LD ${R16[pair]}, ${IMM16}`;
        case 0x2: return `LD ${R16_INDIRECT[pair]}, A`;
        case 0x3: return `INC ${R16[pair]}`;
        case 0x9: return `ADD HL, ${R16[pair]}`;
        case 0xa: return `LD A, ${R16_INDIRECT[pair]}`;
        case 0xb: return `DEC ${R16[pair]}`;
      }
      if (z === 0) return `JR ${CONDITIONS[y & 3]}, ${RELATIVE}`;
      if (z === 4) return `INC ${R8[y]}`;
      if (z === 5) return `DEC ${R8[y]}`;
      if (z === 6) return `LD ${R8[y]}, ${IMM8}`;
      return ACCUMULATOR_OPS[y];
    case 1:
      return `LD ${R8[y]}, ${R8[z]}`;
    case 2:
      return `${ALU[y]} ${R8[z]}`;
    default:
      if (z === 6) return `${ALU[y]} ${IMM8}`;
      if (z === 7) return `RST ${hex8(op & 0x38)}`;
      if ((op & 0x0f) === 0x1) return `POP ${R16_STACK[pair]}`;
      if ((op & 0x0f) === 0x5) return `PUSH ${R16_STACK[pair]}`;
      if (y < 4) {
        if (z === 0) return `RET ${CONDITIONS[y]}`;
        if (z === 2) return `JP ${CONDITIONS[y]}, ${IMM16}`;
        if (z === 4) return `CALL ${CONDITIONS[y]}, ${IMM16}`;
      }
      return `DB ${hex8(op)}`;
  }
}

function cbMnemonic(op: number): string {
  const y = (op >> 3) & 7;
  const target = R8[op & 7];
  switch (op >> 6) {
    case 0: return `${ROTATES[y]} ${target}`;
    case 1: return `BIT ${y}, ${target}`;
    case 2: return `RES ${y}, ${target}`;
    default: return `SET ${y}, ${target}`;
  }
}

/** Decodes `count` consecutive instructions; addresses wrap at 0xFFFF. */
export function disassemble(
  read: (address: number) => number,
  startAddress: number,
  count: number,
): DisassembledInstruction[] {
  const instructions: DisassembledInstruction[] = [];
  let address = startAddress & 0xffff;
  for (let i = 0; i < count; i++) {
    const instruction = decode(read, address);
    instructions.push(instruction);
    address = (address + instruction.length) & 0xffff;
  }
  return instructions;
}

function decode(read: (address: number) => number, address: number): DisassembledInstruction {
  const opcode = read(address);
  const byte1 = read((address + 1) & 0xffff);
  const byte2 = read((address + 2) & 0xffff);

  let mnemonic = BASE_TEMPLATES[opcode];
  let length = 1;
  if (opcode === 0xcb) {
    mnemonic = cbMnemonic(byte1);
    length = 2;
  } else if (opcode === 0x10) {
    length = 2; // STOP is followed by a padding byte
  } else if (mnemonic.includes(IMM16)) {
    mnemonic = mnemonic.replace(IMM16, () => hex16(byte1 | (byte2 << 8)));
    length = 3;
  } else if (mnemonic.includes(IMM8)) {
    mnemonic = mnemonic.replace(IMM8, () => hex8(byte1));
    length = 2;
  } else if (mnemonic.includes(RELATIVE)) {
    mnemonic = mnemonic.replace(RELATIVE, () => hex16((address + 2 + toSigned(byte1)) & 0xffff));
    length = 2;
  } else if (mnemonic.includes(SIGNED)) {
    const offset = toSigned(byte1);
    mnemonic = mnemonic.replace(SIGNED, offset < 0 ? `${offset}` : `+${offset}`);
    length = 2;
  }

  return { address, bytes: [opcode, byte1, byte2].slice(0, length), mnemonic, length };
}

function toSigned(byte: number): number {
  return (byte << 24) >> 24;
}

function hex8(value: number): string {
  return `$${value.toString(16).toUpperCase().padStart(2, '0')}`;
}

function hex16(value: number): string {
  return `$${value.toString(16).toUpperCase().padStart(4, '0')}`;
}
