/**
 * Image type and size detection from the first bytes of a file.
 *
 * @module
 */

/** MIME type and size in pixels. */
export interface ImageInfo {
  type: string;
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));

/** Walks the JPEG segments until the one that holds the size. */
function jpegSize(b: Uint8Array, view: DataView): ImageInfo | null {
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { type: "image/jpeg", height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** Reads the size from any of the three WebP variants. */
function webpSize(b: Uint8Array, view: DataView): ImageInfo | null {
  const type = "image/webp";
  const uint24 = (at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
  switch (ascii(b, 12, 4)) {
    case "VP8X":
      return { type, width: uint24(24) + 1, height: uint24(27) + 1 };
    case "VP8 ":
      return { type, width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    case "VP8L": {
      const bits = view.getUint32(21, true);
      return { type, width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    default:
      return null;
  }
}

/** AVIF has one ispe box per image, thumbnails included: the largest one counts. */
function avifSize(b: Uint8Array, view: DataView): ImageInfo | null {
  let best: ImageInfo | null = null;
  const end = Math.min(b.length - 16, 4096);
  for (let i = 12; i < end; i++) {
    if (b[i] !== 0x69 || ascii(b, i, 4) !== "ispe") continue;
    const found = { type: "image/avif", width: view.getUint32(i + 8), height: view.getUint32(i + 12) };
    if (!best || found.width * found.height > best.width * best.height) best = found;
  }
  return best;
}

/**
 * Type and size read from the bytes, without trusting the site's Content-Type.
 * SVG is left out on purpose: it can contain scripts.
 *
 * @param b - The file's bytes.
 * @returns Its type and size, or `null` if the format is not supported.
 */
export function readImageInfo(b: Uint8Array): ImageInfo | null {
  if (b.length < 32) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (view.getUint32(0) === 0x89504e47)
    return { type: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  if (b[0] === 0xff && b[1] === 0xd8) return jpegSize(b, view);
  if (ascii(b, 0, 4) === "GIF8")
    return { type: "image/gif", width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return webpSize(b, view);
  if (ascii(b, 4, 4) === "ftyp" && /avi[fs]/.test(ascii(b, 8, 24))) return avifSize(b, view);
  return null;
}
