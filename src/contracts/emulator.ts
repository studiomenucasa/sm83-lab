export type JoypadButton =
  | 'up' | 'down' | 'left' | 'right'
  | 'a' | 'b' | 'start' | 'select';

export interface CpuState {
  a: number; f: number;
  b: number; c: number;
  d: number; e: number;
  h: number; l: number;
  sp: number;
  pc: number;
  flags: { z: boolean; n: boolean; h: boolean; c: boolean };
  ime: boolean;
  halted: boolean;
  totalCycles: number;
}

export interface PpuState {
  ly: number;
  mode: 0 | 1 | 2 | 3;
  lcdEnabled: boolean;
}

export interface CartridgeInfo {
  title: string;
  mbcType: string;
  romSizeKb: number;
  ramSizeKb: number;
}

export interface DisassembledInstruction {
  address: number;
  bytes: number[];
  mnemonic: string;
  length: number;
}

export interface EmulatorCore {
  loadRom(rom: Uint8Array): CartridgeInfo;
  reset(): void;
  getCartridgeInfo(): CartridgeInfo | null;
  stepInstruction(): number;
  stepScanline(): number;
  stepFrame(): number;
  setButton(button: JoypadButton, pressed: boolean): void;
  setBreakpoint(address: number): void;
  removeBreakpoint(address: number): void;
  getBreakpoints(): number[];
  hitBreakpoint(): boolean;
  getCpuState(): CpuState;
  getPpuState(): PpuState;
  getFramebuffer(): Uint32Array;
  getVramTiles(): Uint32Array;
  readMemoryRange(start: number, length: number): Uint8Array;
  disassemble(startAddress: number, count: number): DisassembledInstruction[];
  getSerialOutput(): string;
}
