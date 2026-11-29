/** Floor-plan geometry shared by the server (validation, placing new tables) and the tablet (drawing, dragging, resizing). */
export const CANVAS = { width: 960, height: 600 } as const;
export const GRID = 12; // tables snap to this many pixels
export const MIN_SIDE = 48; // smallest table side
export const MAX_SIDE = 480; // largest table side (half the room's width)
export type Shape = "square" | "round" | "long";
export const SHAPES: Shape[] = ["square", "round", "long"];

/** What decides a table's footprint. width/height are unrotated; null means the shape's standard size. */
export type Footprint = { shape: Shape; rotation: number; width?: number | null; height?: number | null };

export function standardSize(shape: Shape): [number, number] {
  return shape === "long" ? [150, 92] : shape === "round" ? [96, 96] : [92, 92];
}

/** Width and height as drawn on the canvas: a table turned 90° or 270° swaps them. */
export function tableSize(f: Footprint): [number, number] {
  const [sw, sh] = standardSize(f.shape);
  const w = f.width ?? sw, h = f.height ?? sh;
  return f.rotation % 180 === 0 ? [w, h] : [h, w];
}

const snapTo = (v: number) => Math.round(v / GRID) * GRID;

/** A side length snapped to the grid and kept between MIN_SIDE and MAX_SIDE. */
export function clampSide(v: number): number {
  return Math.max(MIN_SIDE, Math.min(MAX_SIDE, snapTo(v)));
}

/** Keeps a table fully on the canvas and on the grid. */
export function clampToCanvas(x: number, y: number, f: Footprint): [number, number] {
  const [w, h] = tableSize(f);
  const snap = (v: number, max: number) => Math.max(0, Math.min(Math.floor(max / GRID) * GRID, snapTo(v)));
  return [snap(x, CANVAS.width - w), snap(y, CANVAS.height - h)];
}

/**
 * Size after dragging the corner handle to a new drawn width/height, also kept inside the canvas.
 * Returns unrotated width/height, ready to store.
 */
export function resizeTo(x: number, y: number, drawnW: number, drawnH: number, rotation: number): { width: number; height: number } {
  const w = Math.max(MIN_SIDE, Math.min(clampSide(drawnW), Math.floor((CANVAS.width - x) / GRID) * GRID));
  const h = Math.max(MIN_SIDE, Math.min(clampSide(drawnH), Math.floor((CANVAS.height - y) / GRID) * GRID));
  return rotation % 180 === 0 ? { width: w, height: h } : { width: h, height: w };
}

type Placed = Footprint & { posX: number; posY: number };

/** First spot, left to right and top to bottom, where a new table doesn't overlap any other (with a gap for chairs). */
export function freeSpot(existing: Placed[], shape: Shape): [number, number] {
  const [w, h] = standardSize(shape);
  const gap = 36;
  const hits = (x: number, y: number) =>
    existing.some((t) => {
      const [tw, th] = tableSize(t);
      return x < t.posX + tw + gap && x + w + gap > t.posX && y < t.posY + th + gap && y + h + gap > t.posY;
    });
  for (let y = 24; y + h <= CANVAS.height; y += GRID * 2) {
    for (let x = 24; x + w <= CANVAS.width; x += GRID * 2) if (!hits(x, y)) return [x, y];
  }
  return [24, 24]; // room is full: stack it top-left; the owner drags it somewhere
}
