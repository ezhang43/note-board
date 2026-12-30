// Pure TypeScript offline ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M,
// Versions 1–12, up to 287 UTF-8 bytes). Zero dependencies, zero network requests — private share
// links and public page URLs never leave the browser.

export interface QrCode {
  version: number;
  size: number;
  /** Row-major 0 (light) or 1 (dark) matrix of length `size * size`. */
  modules: Uint8Array;
}

// GF(256) log/antilog tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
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

// EC Level M parameters per version (1–12): [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data].
const EC_M: readonly (readonly [number, number, number, number, number])[] = [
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

const ALIGN: readonly (readonly number[])[] = [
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

const MAX_VERSION = EC_M.length - 1;

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

function pickVersion(byteLen: number): number {
  for (let v = 1; v <= MAX_VERSION; v++) {
    const [, g1B, g1D, g2B, g2D] = EC_M[v];
    const dataCw = g1B * g1D + g2B * g2D;
    const headerBits = 4 + (v < 10 ? 8 : 16);
    if (headerBits + byteLen * 8 <= dataCw * 8) return v;
  }
  return -1;
}

function buildCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const [ecLen, g1B, g1D, g2B, g2D] = EC_M[version];
  const totalData = g1B * g1D + g2B * g2D;

  // Pack mode (0100 = Byte), character count, UTF-8 bytes, terminator, and pad bytes.
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const remBits = totalData * 8 - bits.length;
  for (let i = 0; i < Math.min(4, remBits); i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(totalData);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    data[i] = b;
  }
  for (let i = usedBytes; i < totalData; i++) data[i] = (i - usedBytes) % 2 === 0 ? 0xec : 0x11;

  // Split into RS blocks and interleave data codewords followed by EC codewords.
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1B; i++) {
    const blk = data.subarray(offset, offset + g1D);
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
    offset += g1D;
  }
  for (let i = 0; i < g2B; i++) {
    const blk = data.subarray(offset, offset + g2D);
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
    offset += g2D;
  }

  const out = new Uint8Array(totalData + (g1B + g2B) * ecLen);
  let pos = 0;
  const maxData = Math.max(g1D, g2D);
  for (let i = 0; i < maxData; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out[pos++] = blk[i];
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of ecBlocks) out[pos++] = ec[i];
  }
  return out;
}

function formatBits(mask: number): number {
  // EC Level M = 0b00 (2 bits), followed by 3-bit mask.
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) if ((rem >>> (i + 10)) & 1) rem ^= 0x537 << i;
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) if ((rem >>> (i + 12)) & 1) rem ^= 0x1f25 << i;
  return (version << 12) | rem;
}

function maskCond(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penalty(m: Uint8Array, size: number): number {
  let score = 0;
  const at = (r: number, c: number) => m[r * size + c];

  // Rule 1: runs of 5+ same-color modules in rows and columns.
  for (let r = 0; r < size; r++) {
    let runR = 1;
    let runC = 1;
    for (let i = 1; i < size; i++) {
      if (at(r, i) === at(r, i - 1)) runR++;
      else {
        if (runR >= 5) score += 3 + (runR - 5);
        runR = 1;
      }
      if (at(i, r) === at(i - 1, r)) runC++;
      else {
        if (runC >= 5) score += 3 + (runC - 5);
        runC = 1;
      }
    }
    if (runR >= 5) score += 3 + (runR - 5);
    if (runC >= 5) score += 3 + (runC - 5);
  }

  // Rule 2: 2x2 same-color blocks.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = at(r, c);
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) score += 3;
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side.
  const isFinderLike = (vals: number[]) =>
    (vals[0] === 1 && vals[1] === 0 && vals[2] === 1 && vals[3] === 1 && vals[4] === 1 && vals[5] === 0 && vals[6] === 1 &&
      vals[7] === 0 && vals[8] === 0 && vals[9] === 0 && vals[10] === 0) ||
    (vals[0] === 0 && vals[1] === 0 && vals[2] === 0 && vals[3] === 0 &&
      vals[4] === 1 && vals[5] === 0 && vals[6] === 1 && vals[7] === 1 && vals[8] === 1 && vals[9] === 0 && vals[10] === 1);
  const winR = new Array<number>(11);
  const winC = new Array<number>(11);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      for (let k = 0; k < 11; k++) {
        winR[k] = at(r, c + k);
        winC[k] = at(c + k, r);
      }
      if (isFinderLike(winR)) score += 40;
      if (isFinderLike(winC)) score += 40;
    }
  }

  // Rule 4: dark-module balance relative to 50%.
  let dark = 0;
  for (let i = 0; i < m.length; i++) dark += m[i];
  const pct = (dark * 100) / m.length;
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

/** Encodes `text` as an ISO/IEC 18004 QR Code (EC Level M, Versions 1–12), or null if empty / > 287 UTF-8 bytes. */
export function encodeQr(text: string): QrCode | null {
  if (!text) return null;
  const bytes = new TextEncoder().encode(text);
  const version = pickVersion(bytes.length);
  if (version < 0) return null;

  const size = version * 4 + 17;
  const base = new Uint8Array(size * size);
  const fn = new Uint8Array(size * size);
  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    fn[r * size + c] = 1;
  };

  // Finder patterns (7x7) + 1-module white separators.
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inside && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r0 + dr, c0 + dc, dark);
      }
    }
  }

  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns (V2+).
  const centers = ALIGN[version];
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFn(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info strips + fixed dark module.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, size - 1 - i, false);
    setFn(size - 1 - i, 8, false);
  }
  setFn(4 * version + 9, 8, true);

  // Version info blocks (V7+).
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vb >>> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFn(r, c, bit);
      setFn(c, r, bit);
    }
  }

  // Place data + EC bits in standard upward/downward 2-column zigzag.
  const codewords = buildCodewords(bytes, version);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (fn[r * size + c]) continue;
        const bit = bitIdx < totalBits ? (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1 : 0;
        base[r * size + c] = bit;
        bitIdx++;
      }
    }
    up = !up;
  }

  // Evaluate all 8 standard masks and pick the lowest-penalty pattern.
  const writeFormat = (m: Uint8Array, mask: number) => {
    const fmt = formatBits(mask);
    const coords1: [number, number][] = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    const coords2: [number, number][] = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    for (let i = 0; i < 15; i++) {
      const b = (fmt >>> (14 - i)) & 1;
      m[coords1[i][0] * size + coords1[i][1]] = b;
      m[coords2[i][0] * size + coords2[i][1]] = b;
    }
  };

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = base;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(base);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!fn[r * size + c] && maskCond(mask, r, c)) candidate[r * size + c] ^= 1;
      }
    }
    writeFormat(candidate, mask);
    const s = penalty(candidate, size);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;
  return { version, size, modules: bestModules };
}

/** Merges dark modules row-by-row into a single compact SVG `<path d="…">` offset by `margin` quiet-zone modules. */
export function qrToSvgPath(qr: QrCode, margin = 4): string {
  const { size, modules } = qr;
  const parts: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      while (c < size && modules[r * size + c] === 0) c++;
      if (c >= size) break;
      const start = c;
      while (c < size && modules[r * size + c] === 1) c++;
      const w = c - start;
      parts.push(`M${start + margin},${r + margin}h${w}v1h${-w}z`);
    }
  }
  return parts.join('');
}
