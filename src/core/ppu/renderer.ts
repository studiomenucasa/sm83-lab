export const SCREEN_WIDTH = 160;
export const SCREEN_HEIGHT = 144;

const TILE_COUNT = 384;
const TILE_SHEET_WIDTH = 16 * 8;
const TILE_SHEET_HEIGHT = (TILE_COUNT / 16) * 8;

/** Olive-green DMG shades, lightest first, packed as little-endian RGBA (0xAABBGGRR). */
const SHADES = new Uint32Array([0xffd0f8e0, 0xff70c088, 0xff566834, 0xff201808]);

export const LCDC_BG_ENABLE = 0x01;
export const LCDC_OBJ_ENABLE = 0x02;
export const LCDC_OBJ_TALL = 0x04;
export const LCDC_BG_MAP = 0x08;
export const LCDC_TILE_DATA = 0x10;
export const LCDC_WINDOW_ENABLE = 0x20;
export const LCDC_WINDOW_MAP = 0x40;
export const LCDC_LCD_ENABLE = 0x80;

const OBJ_BEHIND_BG = 0x80;
const OBJ_FLIP_Y = 0x40;
const OBJ_FLIP_X = 0x20;
const OBJ_PALETTE_1 = 0x10;

const MAX_OBJS_PER_LINE = 10;

/** Turns VRAM and OAM into pixels, one scanline at a time. Knows nothing about timing. */
export class Renderer {
  readonly framebuffer = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT);
  /** Objects found by the last scanOam(), as OAM byte offsets, highest priority first. */
  readonly lineObjs = new Uint8Array(MAX_OBJS_PER_LINE);
  lineObjCount = 0;

  /** Background/window colour index per pixel, needed for OBJ-behind-BG priority. */
  private readonly bgLine = new Uint8Array(SCREEN_WIDTH);
  /** 1 where a higher-priority OBJ already owns the pixel, even if the background hides it. */
  private readonly objTaken = new Uint8Array(SCREEN_WIDTH);
  private readonly tileSheet = new Uint32Array(TILE_SHEET_WIDTH * TILE_SHEET_HEIGHT);
  private readonly vram: Uint8Array;
  private readonly oam: Uint8Array;

  constructor(vram: Uint8Array, oam: Uint8Array) {
    this.vram = vram;
    this.oam = oam;
    this.clearScreen();
  }

  clearScreen(): void {
    this.framebuffer.fill(SHADES[0]);
  }

  /** Picks the first 10 objects in OAM order that touch the line, then sorts them by X. */
  scanOam(line: number, tall: boolean): void {
    const oam = this.oam;
    const objs = this.lineObjs;
    const height = tall ? 16 : 8;
    let count = 0;
    for (let obj = 0; obj < 0xa0 && count < MAX_OBJS_PER_LINE; obj += 4) {
      const row = line + 16 - oam[obj];
      if (row < 0 || row >= height) continue;
      // Insertion sort; ties keep OAM order, which is the DMG priority rule.
      let slot = count++;
      while (slot > 0 && oam[objs[slot - 1] + 1] > oam[obj + 1]) {
        objs[slot] = objs[slot - 1];
        slot--;
      }
      objs[slot] = obj;
    }
    this.lineObjCount = count;
  }

  drawBackground(line: number, lcdc: number, scx: number, scy: number): void {
    if ((lcdc & LCDC_BG_ENABLE) === 0) {
      this.bgLine.fill(0);
      return;
    }
    const map = (lcdc & LCDC_BG_MAP) !== 0 ? 0x1c00 : 0x1800;
    this.drawTileRow(0, scx, (scy + line) & 0xff, map, lcdc);
  }

  /** `startX` may be negative, when WX < 7 pushes the window's left edge off screen. */
  drawWindow(startX: number, windowLine: number, lcdc: number): void {
    if ((lcdc & LCDC_BG_ENABLE) === 0) return;
    const map = (lcdc & LCDC_WINDOW_MAP) !== 0 ? 0x1c00 : 0x1800;
    const firstX = Math.max(startX, 0);
    this.drawTileRow(firstX, firstX - startX, windowLine, map, lcdc);
  }

  /** Applies BGP, overlays the scanned objects and writes the line to the framebuffer. */
  composeLine(line: number, lcdc: number, bgp: number, obp0: number, obp1: number): void {
    const base = line * SCREEN_WIDTH;
    for (let x = 0; x < SCREEN_WIDTH; x++) {
      this.framebuffer[base + x] = SHADES[(bgp >> (this.bgLine[x] * 2)) & 3];
    }
    if ((lcdc & LCDC_OBJ_ENABLE) === 0) return;
    this.objTaken.fill(0);
    for (let i = 0; i < this.lineObjCount; i++) {
      this.drawObj(this.lineObjs[i], line, (lcdc & LCDC_OBJ_TALL) !== 0, obp0, obp1);
    }
  }

  /** Decodes all 384 tiles into a 16x24-tile sheet, unaffected by the palette registers. */
  renderTileSheet(): Uint32Array {
    for (let tile = 0; tile < TILE_COUNT; tile++) {
      const origin = (tile >> 4) * 8 * TILE_SHEET_WIDTH + (tile & 0x0f) * 8;
      for (let row = 0; row < 8; row++) {
        const lo = this.vram[tile * 16 + row * 2];
        const hi = this.vram[tile * 16 + row * 2 + 1];
        const out = origin + row * TILE_SHEET_WIDTH;
        for (let col = 0; col < 8; col++) {
          this.tileSheet[out + col] = SHADES[pixelAt(lo, hi, 7 - col)];
        }
      }
    }
    return this.tileSheet;
  }

  /** Fills bgLine from `x` to the right edge, reading the 256x256 map at (mapX, mapY). */
  private drawTileRow(x: number, mapX: number, mapY: number, map: number, lcdc: number): void {
    const vram = this.vram;
    const mapRow = map | ((mapY >> 3) << 5);
    const rowOffset = (mapY & 7) * 2;
    const unsignedTiles = (lcdc & LCDC_TILE_DATA) !== 0;
    while (x < SCREEN_WIDTH) {
      const tile = vram[mapRow | ((mapX >> 3) & 0x1f)];
      // 0x8000 addressing is unsigned; 0x8800 addressing is signed around 0x9000.
      const data = (unsignedTiles || tile >= 0x80 ? tile * 16 : 0x1000 + tile * 16) + rowOffset;
      const lo = vram[data];
      const hi = vram[data + 1];
      for (let bit = 7 - (mapX & 7); bit >= 0 && x < SCREEN_WIDTH; bit--) {
        this.bgLine[x++] = pixelAt(lo, hi, bit);
        mapX++;
      }
    }
  }

  private drawObj(obj: number, line: number, tall: boolean, obp0: number, obp1: number): void {
    const flags = this.oam[obj + 3];
    const palette = (flags & OBJ_PALETTE_1) !== 0 ? obp1 : obp0;
    const behindBg = (flags & OBJ_BEHIND_BG) !== 0;
    const height = tall ? 16 : 8;

    let row = line + 16 - this.oam[obj];
    if (row >= height) return; // LCDC.2 was cleared after the OAM scan
    if ((flags & OBJ_FLIP_Y) !== 0) row = height - 1 - row;
    const tile = tall ? this.oam[obj + 2] & 0xfe : this.oam[obj + 2];
    const lo = this.vram[tile * 16 + row * 2];
    const hi = this.vram[tile * 16 + row * 2 + 1];

    const left = this.oam[obj + 1] - 8;
    const base = line * SCREEN_WIDTH;
    for (let col = 0; col < 8; col++) {
      const x = left + col;
      if (x < 0 || x >= SCREEN_WIDTH || this.objTaken[x] !== 0) continue;
      const color = pixelAt(lo, hi, (flags & OBJ_FLIP_X) !== 0 ? col : 7 - col);
      if (color === 0) continue;
      this.objTaken[x] = 1;
      if (behindBg && this.bgLine[x] !== 0) continue;
      this.framebuffer[base + x] = SHADES[(palette >> (color * 2)) & 3];
    }
  }
}

function pixelAt(lo: number, hi: number, bit: number): number {
  return ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
}
