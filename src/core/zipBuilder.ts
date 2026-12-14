/**
 * Zero-dependency PKZIP (Store mode) and valid PNG icon generator.
 * Produces real Chrome/Brave Manifest V3 extension ZIP bundles in the browser or Node.
 */

import { EXTENSION_ICON_PNG_BASE64, decodeBase64ToBytes } from './extensionIcons';

export interface ZipEntryInput {
  name: string;
  content: string | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  writeUint32BE(chunk, 8 + data.length, crc32(crcInput));
  return chunk;
}

/**
 * Generates a crisp Junior's Hints ("J") PNG icon in Junior's signature
 * light-to-deep blue palette with a tangerine orange accent dot.
 */
export function generateExtensionIconPng(size: number): Uint8Array {
  const embedded = EXTENSION_ICON_PNG_BASE64[size];
  if (embedded) {
    return decodeBase64ToBytes(embedded);
  }

  const rowStride = 1 + size * 4;
  const raw = new Uint8Array(rowStride * size);

  const cornerR = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * rowStride;
    raw[rowOffset] = 0; // filter type: None
    for (let x = 0; x < size; x++) {
      const px = rowOffset + 1 + x * 4;

      // Rounded square mask
      const dx = Math.max(cornerR - x, 0, x - (size - 1 - cornerR));
      const dy = Math.max(cornerR - y, 0, y - (size - 1 - cornerR));
      const outsideCorner = dx * dx + dy * dy > cornerR * cornerR;

      if (outsideCorner) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Normalized coords [-1, 1]
      const nx = (x / (size - 1)) * 2 - 1;
      const ny = (y / (size - 1)) * 2 - 1;

      // Crisp geometric "J" stem + curved hook + Junior orange hint dot
      const isStem = nx >= 0.06 && nx <= 0.32 && ny >= -0.52 && ny <= 0.24;
      const distHook = Math.hypot(nx + 0.04, ny - 0.22);
      const isHook = distHook >= 0.14 && distHook <= 0.36 && ny >= 0.22 && nx <= 0.32;
      const isTopBar = nx >= -0.14 && nx <= 0.48 && ny >= -0.56 && ny <= -0.36;
      const isHintDot = Math.hypot(nx + 0.42, ny + 0.44) <= 0.16;

      if (isHintDot) {
        // Junior orange hair accent (#FF9600)
        raw[px] = 255;
        raw[px + 1] = 150;
        raw[px + 2] = 0;
        raw[px + 3] = 255;
      } else if (isStem || isHook || isTopBar) {
        raw[px] = 255;
        raw[px + 1] = 255;
        raw[px + 2] = 255;
        raw[px + 3] = 255;
      } else {
        // Junior two-tone blue: bright sky blue (#22B8F0) -> deep royal blue (#026AA7)
        const t = Math.min(1, Math.max(0, (ny + 1) / 2));
        raw[px] = Math.round(34 + (2 - 34) * t);
        raw[px + 1] = Math.round(184 + (106 - 184) * t);
        raw[px + 2] = Math.round(240 + (167 - 240) * t);
        raw[px + 3] = 255;
      }
    }
  }

  // Wrap raw scanlines in valid zlib (uncompressed DEFLATE stored blocks)
  const blocks: Uint8Array[] = [];
  blocks.push(new Uint8Array([0x78, 0x01])); // zlib header (no compression)

  const maxBlock = 65535;
  let offset = 0;
  while (offset < raw.length) {
    const len = Math.min(maxBlock, raw.length - offset);
    const isFinal = offset + len >= raw.length ? 1 : 0;
    const header = new Uint8Array(5);
    header[0] = isFinal;
    header[1] = len & 0xff;
    header[2] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    header[3] = nlen & 0xff;
    header[4] = (nlen >>> 8) & 0xff;
    blocks.push(header);
    blocks.push(raw.subarray(offset, offset + len));
    offset += len;
  }

  const adlerBytes = new Uint8Array(4);
  writeUint32BE(adlerBytes, 0, adler32(raw));
  blocks.push(adlerBytes);

  const idatSize = blocks.reduce((acc, b) => acc + b.length, 0);
  const idatData = new Uint8Array(idatSize);
  let pos = 0;
  for (const b of blocks) {
    idatData.set(b, pos);
    pos += b.length;
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, size);
  writeUint32BE(ihdr, 4, size);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', idatData);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let outPos = 0;
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    png.set(part, outPos);
    outPos += part.length;
  }

  return png;
}

export function buildZip(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes =
      typeof entry.content === 'string'
        ? encoder.encode(entry.content)
        : entry.content;
    const crc = crc32(dataBytes);

    // Local File Header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // method: store
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central Directory Header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.length;
  }

  return archive;
}
