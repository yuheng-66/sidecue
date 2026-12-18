(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QrSvg = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ISO/IEC 18004 Level-L version specs (Versions 1-9 all use 8-bit byte-count length).
  // Max UTF-8 payload bytes = (blocks * dataPerBlock) - 2 bytes header overhead (4-bit mode + 8-bit count + >=4-bit terminator).
  const VERSION_SPECS = [
    null,
    { version: 1, size: 21, blocks: 1, dataPerBlock: 19,  ecPerBlock: 7,  align: [] },
    { version: 2, size: 25, blocks: 1, dataPerBlock: 34,  ecPerBlock: 10, align: [6, 18] },
    { version: 3, size: 29, blocks: 1, dataPerBlock: 55,  ecPerBlock: 15, align: [6, 22] },
    { version: 4, size: 33, blocks: 1, dataPerBlock: 80,  ecPerBlock: 20, align: [6, 26] },
    { version: 5, size: 37, blocks: 1, dataPerBlock: 108, ecPerBlock: 26, align: [6, 30] },
    { version: 6, size: 41, blocks: 2, dataPerBlock: 68,  ecPerBlock: 18, align: [6, 34] },
    { version: 7, size: 45, blocks: 2, dataPerBlock: 78,  ecPerBlock: 20, align: [6, 22, 38] },
    { version: 8, size: 49, blocks: 2, dataPerBlock: 97,  ecPerBlock: 24, align: [6, 24, 42] },
    { version: 9, size: 53, blocks: 2, dataPerBlock: 116, ecPerBlock: 30, align: [6, 26, 46] }
  ];

  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGalois() {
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

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const rootVal = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], rootVal);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEc(dataBytes, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const buf = new Uint8Array(dataBytes.length + ecCount);
    buf.set(dataBytes, 0);
    for (let i = 0; i < dataBytes.length; i++) {
      const factor = buf[i];
      if (factor !== 0) {
        for (let j = 1; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], factor);
        }
      }
    }
    return buf.slice(dataBytes.length);
  }

  function toUtf8Bytes(str) {
    const s = String(str || '');
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(s));
    }
    return Array.from(Buffer.from(s, 'utf8'));
  }

  function selectVersionSpec(byteLen) {
    for (let v = 1; v < VERSION_SPECS.length; v++) {
      const spec = VERSION_SPECS[v];
      const totalDataBytes = spec.blocks * spec.dataPerBlock;
      if (byteLen <= totalDataBytes - 2) return spec;
    }
    const maxCap = VERSION_SPECS[VERSION_SPECS.length - 1].blocks * VERSION_SPECS[VERSION_SPECS.length - 1].dataPerBlock - 2;
    throw new RangeError(`QR payload too long (${byteLen} bytes > ${maxCap} max for v1-v9 ECC-L)`);
  }

  function buildCodewords(bytes, spec) {
    const totalData = spec.blocks * spec.dataPerBlock;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    // Byte mode indicator (0100) + 8-bit length (valid for versions 1-9)
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    // Terminator (up to 4 zero bits) + byte alignment
    const totalBits = totalData * 8;
    const term = Math.min(4, totalBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataCodewords.push(byte);
    }

    const padBytes = [0xEC, 0x11];
    let padIdx = 0;
    while (dataCodewords.length < totalData) {
      dataCodewords.push(padBytes[padIdx % 2]);
      padIdx += 1;
    }

    // Split into RS blocks, compute EC, then interleave
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < spec.blocks; b++) {
      const start = b * spec.dataPerBlock;
      const dBlock = dataCodewords.slice(start, start + spec.dataPerBlock);
      dataBlocks.push(dBlock);
      ecBlocks.push(Array.from(rsComputeEc(dBlock, spec.ecPerBlock)));
    }

    const out = [];
    for (let i = 0; i < spec.dataPerBlock; i++) {
      for (let b = 0; b < spec.blocks; b++) out.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (let b = 0; b < spec.blocks; b++) out.push(ecBlocks[b][i]);
    }
    return out;
  }

  function computeFormatBits(maskPattern) {
    // ECC Level L = 0b01
    const data = (0b01 << 3) | (maskPattern & 7);
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) rem ^= 0x1F25 << (i - 12);
    }
    return (version << 12) | rem;
  }

  function makeBlankGrid(size) {
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFn = Array.from({ length: size }, () => new Uint8Array(size));
    return { size, modules, isFn };
  }

  function setFn(grid, r, c, val) {
    if (r < 0 || c < 0 || r >= grid.size || c >= grid.size) return;
    grid.modules[r][c] = val ? 1 : 0;
    grid.isFn[r][c] = 1;
  }

  function drawFinderAndSeparator(grid, topR, leftC) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = topR + dr;
        const c = leftC + dc;
        if (r < 0 || c < 0 || r >= grid.size || c >= grid.size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(grid, r, c, inOuter && (onBorder || inCenter) ? 1 : 0);
      }
    }
  }

  function drawAlignment(grid, centerR, centerC) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFn(grid, centerR + dr, centerC + dc, dist === 2 || dist === 0 ? 1 : 0);
      }
    }
  }

  function reserveFunctionPatterns(grid, spec) {
    const n = grid.size;
    drawFinderAndSeparator(grid, 0, 0);
    drawFinderAndSeparator(grid, 0, n - 7);
    drawFinderAndSeparator(grid, n - 7, 0);

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      setFn(grid, 6, i, bit);
      setFn(grid, i, 6, bit);
    }

    // Alignment patterns (skip corners overlapping finders)
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (grid.isFn[r][c]) continue;
        drawAlignment(grid, r, c);
      }
    }

    // Dark module
    setFn(grid, n - 8, 8, 1);

    // Reserve format information cells (written after mask selection)
    for (let i = 0; i <= 8; i++) {
      if (!grid.isFn[8][i]) setFn(grid, 8, i, 0);
      if (!grid.isFn[i][8]) setFn(grid, i, 8, 0);
    }
    for (let i = n - 8; i < n; i++) {
      if (!grid.isFn[8][i]) setFn(grid, 8, i, 0);
    }
    for (let i = n - 7; i < n; i++) {
      if (!grid.isFn[i][8]) setFn(grid, i, 8, 0);
    }

    // Version info for Version >= 7
    if (spec.version >= 7) {
      const vBits = computeVersionBits(spec.version);
      for (let i = 0; i < 18; i++) {
        const bit = (vBits >> i) & 1;
        const a = Math.floor(i / 3);
        const b = n - 11 + (i % 3);
        setFn(grid, a, b, bit); // top-right
        setFn(grid, b, a, bit); // bottom-left
      }
    }
  }

  function placeDataCodewords(grid, codewords) {
    const n = grid.size;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
      if (rightCol === 6) rightCol = 5; // skip vertical timing column
      for (let step = 0; step < n; step++) {
        const r = upward ? n - 1 - step : step;
        for (let offset = 0; offset < 2; offset++) {
          const c = rightCol - offset;
          if (grid.isFn[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            const cw = codewords[bitIdx >> 3];
            bit = (cw >> (7 - (bitIdx & 7))) & 1;
            bitIdx += 1;
          }
          grid.modules[r][c] = bit;
        }
      }
      upward = !upward;
    }
  }

  function maskCondition(mask, r, c) {
    switch (mask) {
      case 0: return ((r + c) % 2) === 0;
      case 1: return (r % 2) === 0;
      case 2: return (c % 3) === 0;
      case 3: return ((r + c) % 3) === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
      case 5: return (((r * c) % 2) + ((r * c) % 3)) === 0;
      case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
      case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
      default: return false;
    }
  }

  function applyFormatInfo(modules, size, maskPattern) {
    const fmt = computeFormatBits(maskPattern);
    // Copy A: bit 14 -> bit 0
    const coordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let idx = 0; idx < 15; idx++) {
      const bit = (fmt >> (14 - idx)) & 1;
      const [r, c] = coordsA[idx];
      modules[r][c] = bit;
    }
    // Copy B: bit 14..8 on bottom-left col 8, bit 7..0 on top-right row 8
    for (let idx = 0; idx < 7; idx++) {
      modules[size - 1 - idx][8] = (fmt >> (14 - idx)) & 1;
    }
    for (let idx = 0; idx < 8; idx++) {
      modules[8][size - 8 + idx] = (fmt >> (7 - idx)) & 1;
    }
  }

  function scoreMaskPenalty(modules, size) {
    let penalty = 0;

    // N1: 5+ consecutive same-color modules in row/column
    for (let r = 0; r < size; r++) {
      let runColor = modules[r][0], runLen = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = modules[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runColor = modules[0][c], runLen = 1;
      for (let r = 1; r < size; r++) {
        if (modules[r][c] === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = modules[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // N2: 2x2 same-color blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // N3: finder-like 1:1:3:1:1 patterns (with 4 light on either side)
    const pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true, m2 = true;
        for (let k = 0; k < 11; k++) {
          if (modules[r][c + k] !== pat1[k]) m1 = false;
          if (modules[r][c + k] !== pat2[k]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) penalty += 40;
      }
    }
    for (let c = 0; c < size; c++) {
      for (let r = 0; r <= size - 11; r++) {
        let m1 = true, m2 = true;
        for (let k = 0; k < 11; k++) {
          if (modules[r + k][c] !== pat1[k]) m1 = false;
          if (modules[r + k][c] !== pat2[k]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) penalty += 40;
      }
    }

    // N4: dark module balance around 50%
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += modules[r][c];
    }
    const pct = (dark * 100) / (size * size);
    const prev5 = Math.abs(Math.floor(pct / 5) * 5 - 50) / 5;
    const next5 = Math.abs(Math.ceil(pct / 5) * 5 - 50) / 5;
    penalty += Math.min(prev5, next5) * 10;

    return penalty;
  }

  function encodeQrMatrix(text) {
    const bytes = toUtf8Bytes(text);
    const spec = selectVersionSpec(bytes.length);
    const codewords = buildCodewords(bytes, spec);
    const baseGrid = makeBlankGrid(spec.size);
    reserveFunctionPatterns(baseGrid, spec);
    placeDataCodewords(baseGrid, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestModules = null;

    for (let mask = 0; mask < 8; mask++) {
      const candidate = baseGrid.modules.map((row, r) => {
        const copy = new Uint8Array(spec.size);
        for (let c = 0; c < spec.size; c++) {
          copy[c] = (!baseGrid.isFn[r][c] && maskCondition(mask, r, c)) ? (row[c] ^ 1) : row[c];
        }
        return copy;
      });
      applyFormatInfo(candidate, spec.size, mask);
      const score = scoreMaskPenalty(candidate, spec.size);
      if (score < bestScore) {
        bestScore = score;
        bestMask = mask;
        bestModules = candidate;
      }
    }

    return {
      version: spec.version,
      size: spec.size,
      mask: bestMask,
      matrix: bestModules.map(row => Array.from(row))
    };
  }

  function renderQrSvg(text, opts = {}) {
    const { size, matrix, version, mask } = encodeQrMatrix(text);
    const margin = Number.isInteger(opts.margin) && opts.margin >= 0 ? opts.margin : 4;
    const px = Number.isFinite(opts.size) && opts.size > 0 ? Math.round(opts.size) : 180;
    const fg = typeof opts.fg === 'string' ? opts.fg : '#000000';
    const bg = typeof opts.bg === 'string' ? opts.bg : '#ffffff';
    const full = size + margin * 2;

    const paths = [];
    for (let r = 0; r < size; r++) {
      let c = 0;
      while (c < size) {
        if (matrix[r][c] === 1) {
          const start = c;
          while (c < size && matrix[r][c] === 1) c += 1;
          paths.push(`M${start + margin},${r + margin}h${c - start}v1h-${c - start}z`);
        } else {
          c += 1;
        }
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR Code v${version} m${mask}"><rect width="${full}" height="${full}" fill="${bg}"/><path fill="${fg}" d="${paths.join('')}"/></svg>`;
  }

  return {
    VERSION_SPECS,
    computeFormatBits,
    computeVersionBits,
    rsComputeEc,
    encodeQrMatrix,
    renderQrSvg
  };
});
