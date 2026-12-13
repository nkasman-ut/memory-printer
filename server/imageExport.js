import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const EINK_W = 400;
const EINK_H = 300;

export const DEFAULT_THRESHOLD = 128;
export const DEFAULT_PIXEL_SIZE = 1; // 1 = full resolution, 2+ = chunkier pixels

async function toGrayscale(pngBuffer, w, h) {
  return sharp(pngBuffer)
    .flatten({ background: "#ffffff" })
    .resize(w, h, { fit: "fill", kernel: "lanczos3" })
    .greyscale()
    .normalize()
    .extractChannel(0)
    .raw()
    .toBuffer();
}

function floydSteinberg(gray, w, h) {
  const pixels = new Float32Array(gray);
  const out = Buffer.alloc(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const old = Math.max(0, Math.min(255, pixels[i]));
      const nw = old < 128 ? 0 : 255;
      out[i] = nw;
      const err = old - nw;
      if (x + 1 < w)          pixels[i + 1]      += err * 7 / 16;
      if (y + 1 < h) {
        if (x > 0)             pixels[i + w - 1]  += err * 3 / 16;
                               pixels[i + w]      += err * 5 / 16;
        if (x + 1 < w)        pixels[i + w + 1]  += err * 1 / 16;
      }
    }
  }
  return out;
}

async function process(pngBuffer, { pixelSize = DEFAULT_PIXEL_SIZE } = {}) {
  const ps = Math.max(1, Math.round(pixelSize));
  const sw = Math.max(1, Math.round(EINK_W / ps));
  const sh = Math.max(1, Math.round(EINK_H / ps));

  const gray = await toGrayscale(pngBuffer, sw, sh);
  const dithered = floydSteinberg(gray, sw, sh);

  if (ps === 1) return dithered;

  // Scale back up with nearest-neighbor to keep hard pixel edges
  const upscaled = await sharp(dithered, { raw: { width: sw, height: sh, channels: 1 } })
    .resize(EINK_W, EINK_H, { kernel: "nearest" })
    .raw()
    .toBuffer();

  return upscaled;
}

function pack1bit(pixels) {
  const packed = Buffer.alloc((EINK_W * EINK_H) / 8);
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] > 0) packed[Math.floor(i / 8)] |= 1 << (7 - (i % 8));
  }
  return packed;
}

export async function previewForEink(pngBuffer, opts = {}) {
  const pixels = await process(pngBuffer, opts);
  return sharp(pixels, { raw: { width: EINK_W, height: EINK_H, channels: 1 } })
    .png()
    .toBuffer();
}

export async function exportForEink(pngBuffer, outputDir, opts = {}) {
  const pixels = await process(pngBuffer, opts);
  const packed = pack1bit(pixels);
  await writeFile(join(outputDir, "latest-eink.bin"), packed);
  return packed;
}

// ---- Flipbook frames ----
// The generated sheet is a 3x2 grid of square stop-motion frames. Each frame is
// trimmed a little (the model sometimes leaves hairlines between cells), laid on
// white (the image comes back slightly translucent), cropped to the screen's 4:3
// shape around its middle, and dithered once. No contrast stretch: the model has
// already drawn it in dithered black and white, so the tones are kept as drawn.

export const FRAME_COUNT = 6;
const GRID_COLS = 3;
const GRID_ROWS = 2;
const CELL_INSET = 0.025;

async function sheetFrame(pngBuffer, index, cellW, cellH) {
  const inset = Math.round(cellW * CELL_INSET);
  const side = Math.min(cellW, cellH) - 2 * inset;
  const height = Math.round(side * EINK_H / EINK_W);
  const left = (index % GRID_COLS) * cellW + inset;
  const top = Math.floor(index / GRID_COLS) * cellH + inset + Math.round((side - height) / 2);
  const gray = await sharp(pngBuffer)
    .extract({ left, top, width: side, height })
    .flatten({ background: "#ffffff" })
    .greyscale()
    .resize(EINK_W, EINK_H, { kernel: "lanczos3" })
    .extractChannel(0)
    .raw()
    .toBuffer();
  return floydSteinberg(gray, EINK_W, EINK_H);
}

async function sheetFrames(pngBuffer) {
  const { width, height } = await sharp(pngBuffer).metadata();
  const cellW = Math.floor(width / GRID_COLS);
  const cellH = Math.floor(height / GRID_ROWS);
  const frames = [];
  for (let i = 0; i < FRAME_COUNT; i++) frames.push(await sheetFrame(pngBuffer, i, cellW, cellH));
  return frames;
}

// latest-frames.bin: the six 1-bit frames back to back (6 x 15000 bytes).
// latest-eink.bin keeps the first frame, for anything that wants a single still.
export async function exportFramesForEink(pngBuffer, outputDir) {
  const frames = await sheetFrames(pngBuffer);
  const packed = frames.map(pack1bit);
  await writeFile(join(outputDir, "latest-frames.bin"), Buffer.concat(packed));
  await writeFile(join(outputDir, "latest-eink.bin"), packed[0]);
  return frames.length;
}

// The six frames side by side as a PNG, to check what the box will show.
export async function previewFramesForEink(pngBuffer) {
  const frames = await sheetFrames(pngBuffer);
  const composite = await Promise.all(frames.map(async (px, i) => ({
    input: await sharp(px, { raw: { width: EINK_W, height: EINK_H, channels: 1 } }).png().toBuffer(),
    left: (i % GRID_COLS) * (EINK_W + 8),
    top: Math.floor(i / GRID_COLS) * (EINK_H + 8),
  })));
  return sharp({ create: { width: GRID_COLS * (EINK_W + 8) - 8, height: GRID_ROWS * (EINK_H + 8) - 8, channels: 3, background: "#999" } })
    .composite(composite).png().toBuffer();
}
