// qrcode.ts — Pure TypeScript ISO/IEC 18004 QR Code Generator (EC Level M, Versions 1–10)
// Follows standard QR Reed-Solomon GF(256) + BCH format/version encoding and mask scoring.

interface VersionSpec {
  version: number;
  ecPerBlock: number;
  blocks: Array<[count: number, dataCodewords: number]>;
  alignCoords: number[];
}

// ISO/IEC 18004 Table 9 & Table E.1 (Error Correction Level M)
const VERSION_SPECS: VersionSpec[] = [
  { version: 1, ecPerBlock: 10, blocks: [[1, 16]], alignCoords: [] },
  { version: 2, ecPerBlock: 16, blocks: [[1, 28]], alignCoords: [6, 18] },
  { version: 3, ecPerBlock: 26, blocks: [[1, 44]], alignCoords: [6, 22] },
  { version: 4, ecPerBlock: 18, blocks: [[2, 32]], alignCoords: [6, 26] },
  { version: 5, ecPerBlock: 24, blocks: [[2, 43]], alignCoords: [6, 30] },
  { version: 6, ecPerBlock: 16, blocks: [[4, 27]], alignCoords: [6, 34] },
  { version: 7, ecPerBlock: 18, blocks: [[4, 31]], alignCoords: [6, 22, 38] },
  { version: 8, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], alignCoords: [6, 24, 42] },
  { version: 9, ecPerBlock: 22, blocks: [[3, 36], [2, 37]], alignCoords: [6, 26, 46] },
  { version: 10, ecPerBlock: 26, blocks: [[4, 43], [1, 44]], alignCoords: [6, 28, 50] },
];

// GF(256) exp/log tables under primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGeneratorPoly(ecLength: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecLength; i++) {
    const factor = new Uint8Array([1, GF_EXP[i]]);
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor[1]);
    }
    poly = next;
  }
  return poly;
}

function computeRsRemainder(data: Uint8Array, ecLength: number): Uint8Array {
  const gen = buildRsGeneratorPoly(ecLength);
  const work = new Uint8Array(data.length + ecLength);
  work.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = work[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        work[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return work.slice(data.length);
}

function utf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const arr: number[] = [];
  for (let i = 0; i < text.length; i++) {
    arr.push(text.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(arr);
}

function totalDataCodewords(spec: VersionSpec): number {
  return spec.blocks.reduce((sum, [cnt, cw]) => sum + cnt * cw, 0);
}

function pickVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    const countBits = spec.version >= 10 ? 16 : 8;
    const totalBitsNeeded = 4 + countBits + byteLength * 8;
    if (totalBitsNeeded <= totalDataCodewords(spec) * 8) {
      return spec;
    }
  }
  return VERSION_SPECS[VERSION_SPECS.length - 1];
}

function encodeCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalData = totalDataCodewords(spec);
  const countBits = spec.version >= 10 ? 16 : 8;
  const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
  const payload = bytes.length > maxBytes ? bytes.subarray(0, maxBytes) : bytes;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  // Mode indicator 0100 (Byte) + char count + payload bytes
  pushBits(0b0100, 4);
  pushBits(payload.length, countBits);
  for (const b of payload) pushBits(b, 8);

  // Terminator (up to 4 zeros) & byte alignment
  const maxBits = totalData * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = new Uint8Array(totalData);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    dataCw[byteIdx++] = val;
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < totalData) {
    dataCw[byteIdx++] = padBytes[padIdx % 2];
    padIdx++;
  }

  // Split into RS blocks & compute EC blocks
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, len] of spec.blocks) {
    for (let b = 0; b < count; b++) {
      const slice = dataCw.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(slice);
      ecBlocks.push(computeRsRemainder(slice, spec.ecPerBlock));
    }
  }

  // Interleave data codewords, then EC codewords
  const interleaved: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      if (i < ec.length) interleaved.push(ec[i]);
    }
  }

  return new Uint8Array(interleaved);
}

function computeFormatBits(maskPattern: number): number {
  // Error Correction Level M indicator = 0b00
  const data = (0b00 << 3) | (maskPattern & 0x7);
  let rem = data << 10;
  const gen = 0x537;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >> bit) & 1) {
      rem ^= gen << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const gen = 0x1f25;
  for (let bit = 17; bit >= 12; bit--) {
    if ((rem >> bit) & 1) {
      rem ^= gen << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function scorePenalty(matrix: boolean[][]): number {
  const n = matrix.length;
  let penalty = 0;

  // N1: 5+ consecutive same-color modules in row or col
  for (let r = 0; r < n; r++) {
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (matrix[r][c] === matrix[r][c - 1]) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (matrix[r][c] === matrix[r - 1][c]) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // N2: 2x2 solid blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = matrix[r][c];
      if (v === matrix[r][c + 1] && v === matrix[r + 1][c] && v === matrix[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // N3: 1011101 + 4 light modules pattern
  const patternA = [true, false, true, true, true, false, true, false, false, false, false];
  const patternB = [false, false, false, false, true, false, true, true, true, false, true];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= n - 11; c++) {
      let matchRowA = true;
      let matchRowB = true;
      let matchColA = true;
      let matchColB = true;
      for (let k = 0; k < 11; k++) {
        if (matrix[r][c + k] !== patternA[k]) matchRowA = false;
        if (matrix[r][c + k] !== patternB[k]) matchRowB = false;
        if (matrix[c + k][r] !== patternA[k]) matchColA = false;
        if (matrix[c + k][r] !== patternB[k]) matchColB = false;
      }
      if (matchRowA || matchRowB) penalty += 40;
      if (matchColA || matchColB) penalty += 40;
    }
  }

  // N4: dark ratio balance
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (n * n);
  const k5 = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k5 * 10;

  return penalty;
}

function buildMatrixWithSpec(text: string): { matrix: boolean[][]; version: number } {
  const bytes = utf8Bytes(text || 'http://127.0.0.1:4242');
  const spec = pickVersion(bytes.length);
  const dimension = 17 + spec.version * 4;

  const base: boolean[][] = Array.from({ length: dimension }, () => Array(dimension).fill(false));
  const reserved: boolean[][] = Array.from({ length: dimension }, () => Array(dimension).fill(false));

  const drawFinder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const nr = row + r;
        const nc = col + c;
        if (nr >= 0 && nr < dimension && nc >= 0 && nc < dimension) {
          reserved[nr][nc] = true;
          if (r >= 0 && r <= 6 && c >= 0 && c <= 6) {
            base[nr][nc] = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          } else {
            base[nr][nc] = false;
          }
        }
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, dimension - 7);
  drawFinder(dimension - 7, 0);

  // Alignment patterns
  for (const ar of spec.alignCoords) {
    for (const ac of spec.alignCoords) {
      if (reserved[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = ar + dr;
          const nc = ac + dc;
          reserved[nr][nc] = true;
          base[nr][nc] = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < dimension - 8; i++) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) {
      base[6][i] = dark;
      reserved[6][i] = true;
    }
    if (!reserved[i][6]) {
      base[i][6] = dark;
      reserved[i][6] = true;
    }
  }

  // Dark module
  base[4 * spec.version + 9][8] = true;
  reserved[4 * spec.version + 9][8] = true;

  // Reserve format info strips
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = dimension - 8; i < dimension; i++) {
    reserved[8][i] = true;
  }
  for (let i = dimension - 7; i < dimension; i++) {
    reserved[i][8] = true;
  }

  // Write Version info blocks for Versions >= 7
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = dimension - 11 + (i % 3);
      base[r][c] = bit;
      reserved[r][c] = true;
      base[c][r] = bit;
      reserved[c][r] = true;
    }
  }

  // Place data + EC bits in zig-zag order
  const codewords = encodeCodewords(bytes, spec);
  const dataBits: number[] = [];
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) {
      dataBits.push((cw >> b) & 1);
    }
  }

  let bitIdx = 0;
  let upwards = true;
  for (let rightCol = dimension - 1; rightCol > 0; rightCol -= 2) {
    if (rightCol === 6) rightCol--;
    for (let step = 0; step < dimension; step++) {
      const r = upwards ? dimension - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (!reserved[r][c]) {
          base[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] === 1 : false;
        }
      }
    }
    upwards = !upwards;
  }

  const writeFormatInfo = (mat: boolean[][], maskId: number) => {
    const fmt = computeFormatBits(maskId);
    for (let i = 0; i < 15; i++) {
      const bit = ((fmt >> i) & 1) === 1;
      if (i < 6) mat[i][8] = bit;
      else if (i < 8) mat[i + 1][8] = bit;
      else mat[dimension - 15 + i][8] = bit;

      if (i < 8) mat[8][dimension - 1 - i] = bit;
      else if (i < 9) mat[8][15 - i] = bit;
      else mat[8][14 - i] = bit;
    }
  };

  // Pick lowest-penalty mask among 0..7
  let bestMatrix: boolean[][] | null = null;
  let bestScore = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row, r) =>
      row.map((val, c) => (reserved[r][c] ? val : val !== maskCondition(mask, r, c)))
    );
    writeFormatInfo(candidate, mask);
    const score = scorePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMatrix = candidate;
    }
  }

  return { matrix: bestMatrix ?? base, version: spec.version };
}

/**
 * Generates an SVG string for an ISO/IEC 18004 QR Code (EC-M) with a 4-module quiet zone.
 */
export function generateQrCodeSvg(text: string, size = 180): string {
  const { matrix, version } = buildMatrixWithSpec(text);
  const moduleCount = matrix.length;
  const quiet = 4;
  const fullModules = moduleCount + quiet * 2;
  const cellSize = size / fullModules;

  let rects = '';
  for (let r = 0; r < moduleCount; r++) {
    for (let c = 0; c < moduleCount; c++) {
      if (matrix[r][c]) {
        const x = ((c + quiet) * cellSize).toFixed(2);
        const y = ((r + quiet) * cellSize).toFixed(2);
        const w = (cellSize + 0.08).toFixed(2);
        const h = (cellSize + 0.08).toFixed(2);
        rects += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#0f172a" />`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges" data-qr-version="${version}" data-qr-modules="${moduleCount}">
    <rect width="${size}" height="${size}" fill="#ffffff" rx="8" />
    ${rects}
  </svg>`;
}

/**
 * Returns the boolean module matrix (dark = true) for an ISO/IEC 18004 QR Code.
 */
export function createQrMatrix(text: string): boolean[][] {
  return buildMatrixWithSpec(text).matrix;
}
