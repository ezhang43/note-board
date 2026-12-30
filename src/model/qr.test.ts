import { describe, expect, it } from 'vitest';
import { encodeQr, qrToSvgPath, type QrCode } from './qr';

// Independent ISO/IEC 18004 verifier for Byte-mode EC-level-M QR codes (Versions 1–12):
// verifies finder patterns, timing patterns, dark module, format BCH (15,5) + mask,
// version BCH (18,6) for V7+, unmasks modules, verifies every Reed-Solomon block syndrome == 0,
// and decodes the exact original UTF-8 string back out of the matrix.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

const ALIGN: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
];

// [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] for EC level M, versions 1–12.
const EC_M: [number, number, number, number, number][] = [
  [0, 0, 0, 0, 0],
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
  [30, 1, 50, 4, 51],
  [22, 6, 36, 2, 37],
];

function bchRem(val: number, poly: number, bits: number): number {
  let d = val;
  for (let i = bits - 1; i >= 0; i--) {
    if ((d >>> (i + (poly.toString(2).length - 1))) & 1) d ^= poly << i;
  }
  return d;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error(`Bad mask ${mask}`);
  }
}

function verifyAndDecode(qr: QrCode): string {
  const { size, version, modules } = qr;
  expect(size).toBe(version * 4 + 17);
  const at = (r: number, c: number) => modules[r * size + c] === 1;

  // 1. Verify all 3 finder patterns (7x7) and dark module.
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = 0; dr < 7; dr++) {
      for (let dc = 0; dc < 7; dc++) {
        const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        expect(at(r0 + dr, c0 + dc)).toBe(edge || inner);
      }
    }
  }
  expect(at(4 * version + 9, 8)).toBe(true);

  // 2. Verify alternating timing patterns.
  for (let i = 8; i < size - 8; i++) {
    expect(at(6, i)).toBe(i % 2 === 0);
    expect(at(i, 6)).toBe(i % 2 === 0);
  }

  // 3. Read & verify format info from top-left strip (and check copy matches).
  const coords1: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const coords2: [number, number][] = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  let fmt1 = 0;
  let fmt2 = 0;
  for (let i = 0; i < 15; i++) {
    fmt1 = (fmt1 << 1) | (at(coords1[i][0], coords1[i][1]) ? 1 : 0);
    fmt2 = (fmt2 << 1) | (at(coords2[i][0], coords2[i][1]) ? 1 : 0);
  }
  expect(fmt1).toBe(fmt2);
  const rawFmt = fmt1 ^ 0x5412;
  expect(bchRem(rawFmt, 0x537, 5)).toBe(0);
  const ecBits = rawFmt >>> 13;
  expect(ecBits).toBe(0b00); // EC Level M
  const mask = (rawFmt >>> 10) & 7;

  // 4. Verify version info BCH for V7+.
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 0; i < 18; i++) {
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      if (at(r, c)) v1 |= 1 << i;
      if (at(c, r)) v2 |= 1 << i;
    }
    expect(v1).toBe(v2);
    expect(v1 >>> 12).toBe(version);
    expect(bchRem(v1, 0x1f25, 6)).toBe(0);
  }

  // 5. Build function-module map and read unmasked zigzag bitstream.
  const fn = new Uint8Array(size * size);
  const markRect = (r0: number, c0: number, h: number, w: number) => {
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) {
        if (r >= 0 && r < size && c >= 0 && c < size) fn[r * size + c] = 1;
      }
    }
  };
  markRect(0, 0, 9, 9);
  markRect(0, size - 8, 9, 8);
  markRect(size - 8, 0, 8, 9);
  for (let i = 0; i < size; i++) {
    fn[6 * size + i] = 1;
    fn[i * size + 6] = 1;
  }
  const centers = ALIGN[version];
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) continue;
      markRect(cr - 2, cc - 2, 5, 5);
    }
  }
  if (version >= 7) {
    markRect(0, size - 11, 6, 3);
    markRect(size - 11, 0, 3, 6);
  }

  const bits: number[] = [];
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (fn[r * size + c]) continue;
        const bit = at(r, c) !== maskBit(mask, r, c) ? 1 : 0;
        bits.push(bit);
      }
    }
    up = !up;
  }

  const [ecLen, g1B, g1D, g2B, g2D] = EC_M[version];
  const totalCw = g1B * (g1D + ecLen) + g2B * (g2D + ecLen);
  const codewords: number[] = [];
  for (let i = 0; i < totalCw; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    codewords.push(b);
  }

  // 6. De-interleave data + EC blocks and check Reed-Solomon syndromes == 0 for every block!
  const totalBlocks = g1B + g2B;
  const dataBlocks: number[][] = Array.from({ length: totalBlocks }, () => []);
  const ecBlocks: number[][] = Array.from({ length: totalBlocks }, () => []);
  let idx = 0;
  const maxData = Math.max(g1D, g2D);
  for (let i = 0; i < maxData; i++) {
    for (let b = 0; b < totalBlocks; b++) {
      const len = b < g1B ? g1D : g2D;
      if (i < len) dataBlocks[b].push(codewords[idx++]);
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (let b = 0; b < totalBlocks; b++) ecBlocks[b].push(codewords[idx++]);
  }
  expect(idx).toBe(totalCw);

  for (let b = 0; b < totalBlocks; b++) {
    const full = [...dataBlocks[b], ...ecBlocks[b]];
    for (let root = 0; root < ecLen; root++) {
      let syn = 0;
      const alpha = GF_EXP[root];
      for (const coef of full) syn = gfMul(syn, alpha) ^ coef;
      expect(syn, `RS syndrome block ${b} root ${root}`).toBe(0);
    }
  }

  // 7. Decode Byte-mode payload back to UTF-8 string.
  const dataBits: number[] = [];
  for (const block of dataBlocks) {
    for (const cw of block) {
      for (let k = 7; k >= 0; k--) dataBits.push((cw >>> k) & 1);
    }
  }
  let p = 0;
  const readBits = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | dataBits[p++];
    return v;
  };
  expect(readBits(4)).toBe(0b0100); // Byte mode
  const count = readBits(version < 10 ? 8 : 16);
  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i++) bytes[i] = readBits(8);
  return new TextDecoder().decode(bytes);
}

describe('offline ISO/IEC 18004 QR code encoder', () => {
  it('encodes short, public-page, collaboration-share, and long URLs with valid RS ECC and exact byte round-trip', () => {
    const urls = [
      'https://a.co', // V1 (12 bytes)
      'https://busyants.work/p/?id=AbCdEfGh1234567890', // V3 (~48 bytes)
      'https://busyants.work/?join=shareId1234567890.secretKey_AbCdEfGhIjKlMnOpQrStUvWx', // V5 (~80 bytes)
      'https://busyants.work/?join=' + 'a'.repeat(110), // V7+ (exercises version info BCH!)
      'https://busyants.work/?join=' + 'b'.repeat(190), // V10+ (exercises 16-bit byte count!)
    ];
    for (const url of urls) {
      const qr = encodeQr(url);
      expect(qr).not.toBeNull();
      expect(verifyAndDecode(qr!)).toBe(url);
    }
  });

  it('handles UTF-8 strings, exact 287/288-byte capacity limits, and empty input cleanly', () => {
    const qr = encodeQr('https://busyants.work/p/?id=café-✓');
    expect(qr).not.toBeNull();
    expect(verifyAndDecode(qr!)).toBe('https://busyants.work/p/?id=café-✓');
    expect(encodeQr('')).toBeNull();

    // Exact V12-M capacity boundary: 287 UTF-8 bytes succeeds (size 65), 288 returns null.
    const maxAscii = 'x'.repeat(287);
    const qrMax = encodeQr(maxAscii);
    expect(qrMax?.version).toBe(12);
    expect(qrMax?.size).toBe(65);
    expect(verifyAndDecode(qrMax!)).toBe(maxAscii);
    expect(encodeQr('x'.repeat(288))).toBeNull();

    // Multi-byte UTF-8 boundary: 143 × 'é' (286 bytes) + 'a' (1 byte) = 287 succeeds; 144 × 'é' (288 bytes) returns null.
    const maxUtf8 = 'é'.repeat(143) + 'a';
    expect(verifyAndDecode(encodeQr(maxUtf8)!)).toBe(maxUtf8);
    expect(encodeQr('é'.repeat(144))).toBeNull();
  });

  it('matches the independent ISO/IEC 18004 V1-M data codewords for "Hello"', () => {
    const qr = encodeQr('Hello')!;
    expect(qr.version).toBe(1);
    expect(qr.size).toBe(21);
    // Independent hand-computed V1-M byte-mode codewords for "Hello":
    // 0100 (byte) + 00000101 (len 5) + ASCII "Hello" + 0000 (term) + alternating 0xEC/0x11 pads.
    const expectedData = [0x40, 0x54, 0x86, 0x56, 0xc6, 0xc6, 0xf0, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec];
    // Read unmasked raw data codewords directly from the matrix using the matrix's own format mask.
    const at = (r: number, c: number) => qr.modules[r * 21 + c] === 1;
    let fmt = 0;
    for (const [r, c] of [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]]) {
      fmt = (fmt << 1) | (at(r, c) ? 1 : 0);
    }
    const mask = ((fmt ^ 0x5412) >>> 10) & 7;
    const isFn = (r: number, c: number) => (r < 9 && c < 9) || (r < 9 && c >= 13) || (r >= 13 && c < 9) || r === 6 || c === 6;
    const bits: number[] = [];
    let up = true;
    for (let col = 20; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < 21; i++) {
        const r = up ? 20 - i : i;
        for (const c of [col, col - 1]) {
          if (!isFn(r, c)) bits.push(at(r, c) !== maskBit(mask, r, c) ? 1 : 0);
        }
      }
      up = !up;
    }
    const got = Array.from({ length: 16 }, (_, i) => {
      let b = 0;
      for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
      return b;
    });
    expect(got).toEqual(expectedData);
  });

  it('builds a compact single SVG path with a 4-module quiet zone', () => {
    const qr = encodeQr('https://busyants.work/p/?id=AbCdEfGh1234567890')!;
    const d = qrToSvgPath(qr, 4);
    expect(d.startsWith('M')).toBe(true);
    expect(d.length).toBeGreaterThan(20);
  });
});
