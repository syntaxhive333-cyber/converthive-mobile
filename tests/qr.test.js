// Plain-node unit tests: node tests/qr.test.js
// No test framework, no dependencies beyond ../lib/qr.
//
// Beyond shape/pattern checks, these tests decode the produced matrix
// back independently: read the format information (BCH-checked) to get
// the mask, unmask, walk the zigzag placement, de-interleave the
// blocks, verify every Reed-Solomon block has zero syndromes, and
// re-parse the byte-mode bit stream (mode, count, payload, terminator,
// EC/11 pad bytes) against the original UTF-8 bytes.
'use strict';
const assert = require('assert');
const { encodeQr, QrCapacityError } = require('../lib/qr');

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

/* ---- spec tables (level M, versions 1..10), duplicated on purpose ---- */
const TOTAL_CW = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const EC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const NUM_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
const BYTE_CAPACITY = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
const ALIGNMENT = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
// 15-bit format information strings for level M, by mask (spec table):
const FORMAT_M = [
  '101010000010010', '101000100100101', '101111001111100', '101101101001011',
  '100010111111001', '100000011001110', '100111110010111', '100101010100000',
];
// 18-bit version information strings (spec table):
const VERSION_INFO = {
  7: '000111110010010100', 8: '001000010110111100',
  9: '001001101010011001', 10: '001010010011010011',
};

/* ---- independent matrix decoder ---- */

function functionMap(version) {
  const size = version * 4 + 17;
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) fn[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i); set(i, 6); }
  const pos = ALIGNMENT[version];
  pos.forEach((cx, a) => pos.forEach((cy, b) => {
    const corner = (a === 0 && b === 0) ||
      (a === 0 && b === pos.length - 1) || (a === pos.length - 1 && b === 0);
    if (corner) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy);
  }));
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) set(cx + dx, cy + dy);
  }
  for (let i = 0; i <= 5; i++) set(8, i);
  set(8, 7); set(8, 8); set(7, 8);
  for (let j = 9; j < 15; j++) set(14 - j, 8);
  for (let k = 0; k < 8; k++) set(size - 1 - k, 8);
  for (let m = 8; m < 15; m++) set(8, size - 15 + m);
  set(8, size - 8);
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      set(size - 11 + (i % 3), Math.floor(i / 3));
      set(Math.floor(i / 3), size - 11 + (i % 3));
    }
  }
  return fn;
}

function readFormat(modules) {
  const size = modules.length;
  const firstPos = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7],
    [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const secondPos = [];
  for (let k = 0; k < 8; k++) secondPos.push([size - 1 - k, 8]);
  for (let m = 8; m < 15; m++) secondPos.push([8, size - 15 + m]);
  const read = (positions) => {
    let value = 0;
    positions.forEach(([x, y], i) => { if (modules[y][x]) value |= (1 << i); });
    return value;
  };
  const first = read(firstPos);
  const second = read(secondPos);
  assert.strictEqual(second, first, 'both format copies must agree');
  // BCH check: unmasked value must be divisible by generator 0x537.
  let rem = first ^ 0x5412;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  assert.strictEqual(rem, 0, 'format BCH remainder must be zero');
  const data = (first ^ 0x5412) >>> 10;
  assert.strictEqual(data >>> 3, 0, 'EC indicator bits must be 00 (level M)');
  const mask = data & 7;
  assert.strictEqual(first.toString(2).padStart(15, '0'), FORMAT_M[mask],
    'format bits must match the spec table for level M');
  return mask;
}

function maskApplies(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error('bad mask');
  }
}

// Extract the interleaved codeword sequence (unmasked) from the matrix.
function extractCodewords(qr) {
  const { modules, version, size } = qr;
  const mask = readFormat(modules);
  const fn = functionMap(version);
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x]) {
          let dark = modules[y][x];
          if (maskApplies(mask, y, x)) dark = !dark;
          bits.push(dark ? 1 : 0);
        }
      }
    }
  }
  assert.strictEqual(bits.length,
    TOTAL_CW[version] * 8 + REMAINDER_BITS[version],
    'data module count must equal codeword bits + remainder bits');
  const remainder = bits.slice(TOTAL_CW[version] * 8);
  assert.ok(remainder.every((b) => b === 0), 'remainder bits must be zero');
  const codewords = [];
  for (let i = 0; i < TOTAL_CW[version]; i++) {
    let byte = 0;
    for (let k = 0; k < 8; k++) byte = (byte << 1) | bits[i * 8 + k];
    codewords.push(byte);
  }
  return codewords;
}

// Undo interleaving -> { dataCodewords (original order), blocks }
function deinterleave(codewords, version) {
  const numBlocks = NUM_BLOCKS[version];
  const ecPerBlock = EC_PER_BLOCK[version];
  const total = TOTAL_CW[version];
  const numShort = numBlocks - (total % numBlocks);
  const shortDataLen = Math.floor(total / numBlocks) - ecPerBlock;
  const blocks = Array.from({ length: numBlocks }, (_, i) => ({
    data: new Array(shortDataLen + (i >= numShort ? 1 : 0)),
    ec: new Array(ecPerBlock),
  }));
  let p = 0;
  for (let col = 0; col <= shortDataLen; col++) {
    for (const block of blocks) {
      if (col < block.data.length) block.data[col] = codewords[p++];
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (const block of blocks) block.ec[col] = codewords[p++];
  }
  assert.strictEqual(p, total);
  const dataCodewords = [];
  for (const block of blocks) dataCodewords.push(...block.data);
  return { dataCodewords, blocks };
}

/* GF(256) via exp/log tables (independent of the encoder's multiply) */
const GF_EXP = new Array(512);
const GF_LOG = new Array(256);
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
function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}
// A valid RS block (data+ec) evaluates to zero at alpha^0..alpha^(ec-1).
function assertZeroSyndromes(blocks, ecPerBlock) {
  for (const block of blocks) {
    const poly = [...block.data, ...block.ec];
    for (let s = 0; s < ecPerBlock; s++) {
      let acc = 0;
      for (const coeff of poly) acc = gfMul(acc, GF_EXP[s]) ^ coeff;
      assert.strictEqual(acc, 0, `syndrome ${s} must be zero`);
    }
  }
}

// Full round-trip: matrix -> payload bytes + structural checks.
function decodeAndVerify(text) {
  const qr = encodeQr(text);
  const codewords = extractCodewords(qr);
  const { dataCodewords, blocks } = deinterleave(codewords, qr.version);
  assertZeroSyndromes(blocks, EC_PER_BLOCK[qr.version]);

  const bits = [];
  for (const cw of dataCodewords) {
    for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
  }
  let p = 0;
  const take = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | bits[p++];
    return v;
  };
  assert.strictEqual(take(4), 0x4, 'mode indicator must be 0100 (byte)');
  const count = take(qr.version <= 9 ? 8 : 16);
  const payload = [];
  for (let i = 0; i < count; i++) payload.push(take(8));
  assert.deepStrictEqual(payload, [...Buffer.from(text, 'utf8')],
    'payload bytes must be the UTF-8 encoding of the input');
  // Terminator (up to 4 zero bits), byte alignment, EC/11 pad bytes.
  const terminator = Math.min(4, bits.length - p);
  for (let i = 0; i < terminator; i++) assert.strictEqual(take(1), 0);
  while (p % 8 !== 0) assert.strictEqual(take(1), 0);
  let pad = 0xec;
  while (p < bits.length) {
    assert.strictEqual(take(8), pad, 'pad bytes must alternate EC/11');
    pad ^= 0xec ^ 0x11;
  }
  return qr;
}

/* ---- tests ---- */

ok('shape: square boolean matrix, size = 4*version + 17', () => {
  for (const s of ['', 'A', 'HELLO WORLD', 'x'.repeat(100), 'y'.repeat(213)]) {
    const qr = encodeQr(s);
    assert.strictEqual(qr.size, qr.version * 4 + 17);
    assert.strictEqual(qr.modules.length, qr.size);
    for (const row of qr.modules) {
      assert.strictEqual(row.length, qr.size);
      for (const cell of row) assert.strictEqual(typeof cell, 'boolean');
    }
  }
});

ok('auto version selection at every capacity boundary (level M)', () => {
  for (let v = 1; v <= 10; v++) {
    const atCapacity = encodeQr('x'.repeat(BYTE_CAPACITY[v]));
    assert.strictEqual(atCapacity.version, v,
      `${BYTE_CAPACITY[v]} bytes must fit version ${v}`);
    assert.strictEqual(atCapacity.size, v * 4 + 17);
    if (v > 1) {
      const justOver = encodeQr('x'.repeat(BYTE_CAPACITY[v - 1] + 1));
      assert.strictEqual(justOver.version, v,
        `${BYTE_CAPACITY[v - 1] + 1} bytes must need version ${v}`);
    }
  }
  assert.strictEqual(encodeQr('').version, 1);
  assert.strictEqual(encodeQr('x'.repeat(200)).version, 10);
});

ok('finder patterns, separators, timing, dark module', () => {
  const { modules, size } = encodeQr('https://www.syntaxhive.site/');
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx; const y = cy + dy;
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        assert.strictEqual(modules[y][x], dist !== 2 && dist !== 4,
          `finder at (${cx},${cy}) offset (${dx},${dy})`);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  // Timing between the finders alternates, dark on even coordinates.
  for (let i = 8; i < size - 8; i++) {
    assert.strictEqual(modules[6][i], i % 2 === 0, `timing row at ${i}`);
    assert.strictEqual(modules[i][6], i % 2 === 0, `timing col at ${i}`);
  }
  assert.strictEqual(modules[size - 8][8], true, 'dark module always dark');
});

ok('alignment patterns at spec centres (versions 2, 7, 10)', () => {
  for (const [len, version] of [[15, 2], [107, 7], [181, 10]]) {
    const qr = encodeQr('x'.repeat(len));
    assert.strictEqual(qr.version, version);
    const pos = ALIGNMENT[version];
    pos.forEach((cx, a) => pos.forEach((cy, b) => {
      const corner = (a === 0 && b === 0) ||
        (a === 0 && b === pos.length - 1) || (a === pos.length - 1 && b === 0);
      if (corner) return;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          assert.strictEqual(qr.modules[cy + dy][cx + dx],
            Math.max(Math.abs(dx), Math.abs(dy)) !== 1,
            `alignment (${cx},${cy}) offset (${dx},${dy})`);
        }
      }
    }));
  }
});

ok('version information present and correct for versions >= 7', () => {
  for (const [len, version] of [[107, 7], [123, 8], [153, 9], [181, 10]]) {
    const qr = encodeQr('x'.repeat(len));
    assert.strictEqual(qr.version, version);
    const size = qr.size;
    let bottomLeft = 0;
    let topRight = 0;
    for (let i = 0; i < 18; i++) {
      if (qr.modules[Math.floor(i / 3)][size - 11 + (i % 3)]) bottomLeft |= (1 << i);
      if (qr.modules[size - 11 + (i % 3)][Math.floor(i / 3)]) topRight |= (1 << i);
    }
    assert.strictEqual(bottomLeft, topRight, 'both version copies must agree');
    assert.strictEqual(bottomLeft.toString(2).padStart(18, '0'),
      VERSION_INFO[version], 'version bits must match the spec table');
    assert.strictEqual(bottomLeft >>> 12, version);
  }
});

ok('deterministic: same input, identical matrix', () => {
  const a = encodeQr('ConvertHive offline QR ✓');
  const b = encodeQr('ConvertHive offline QR ✓');
  assert.deepStrictEqual(a, b);
  const c = encodeQr('ConvertHive offline QR ✗');
  assert.notDeepStrictEqual(a.modules, c.modules);
});

ok('capacity error beyond 213 bytes, typed and informative', () => {
  assert.throws(() => encodeQr('x'.repeat(214)), (err) => {
    assert.ok(err instanceof QrCapacityError);
    assert.ok(err instanceof Error);
    assert.strictEqual(err.name, 'QrCapacityError');
    assert.strictEqual(err.byteLength, 214);
    assert.strictEqual(err.maxBytes, 213);
    return true;
  });
  // Multi-byte characters count by UTF-8 bytes, not characters:
  // 107 x 'é' = 214 bytes.
  assert.throws(() => encodeQr('é'.repeat(107)), QrCapacityError);
  assert.strictEqual(encodeQr('é'.repeat(106)).version, 10); // 212 bytes
  assert.throws(() => encodeQr(null), TypeError);
  assert.throws(() => encodeQr(42), TypeError);
});

ok('known-answer data codewords for "A" (version 1-M)', () => {
  // 0100 | 00000001 | 01000001 | 0000 terminator, then EC/11 pads:
  const qr = encodeQr('A');
  assert.strictEqual(qr.version, 1);
  const { dataCodewords } = deinterleave(extractCodewords(qr), 1);
  assert.deepStrictEqual(dataCodewords,
    [0x40, 0x14, 0x10, 0xec, 0x11, 0xec, 0x11, 0xec,
     0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec]);
});

ok('round-trip decode + RS syndromes across versions and payloads', () => {
  const payloads = [
    '', 'A', 'HELLO WORLD', 'https://www.syntaxhive.site/',
    'WIFI:T:WPA;S:SyntaxHive;P:correct horse battery staple;;',
    'x'.repeat(14), 'x'.repeat(15), 'y'.repeat(42), 'z'.repeat(43),
    'a'.repeat(84), 'b'.repeat(85), 'c'.repeat(106), 'd'.repeat(107),
    'e'.repeat(122), 'f'.repeat(123), 'g'.repeat(152), 'h'.repeat(180),
    'i'.repeat(181), 'j'.repeat(213),
    Array.from({ length: 200 }, (_, i) => String.fromCharCode(33 + ((i * 7) % 90))).join(''),
  ];
  for (const s of payloads) decodeAndVerify(s);
});

ok('UTF-8 payloads: accents, CJK, emoji, mixed scripts', () => {
  const payloads = [
    'héllo wörld — café ✓',
    '你好，世界',
    'ConvertHive 😀🚀 offline',
    'اردو — Syntax Hive — 日本語',
    'é'.repeat(53), // 106 bytes -> version 6, not version 4
  ];
  for (const s of payloads) {
    const qr = decodeAndVerify(s);
    const byteLen = Buffer.byteLength(s, 'utf8');
    const expectedVersion = BYTE_CAPACITY.findIndex((cap) => byteLen <= cap);
    assert.strictEqual(qr.version, expectedVersion,
      `version must be chosen by UTF-8 byte length (${byteLen})`);
  }
  // Lone surrogate encodes as U+FFFD, like TextEncoder.
  const qr = encodeQr('bad \uD800 surrogate');
  const { dataCodewords } = deinterleave(extractCodewords(qr), qr.version);
  const bits = dataCodewords.flatMap((cw) =>
    Array.from({ length: 8 }, (_, i) => (cw >>> (7 - i)) & 1));
  const count = bits.slice(4, 12).reduce((v, b) => (v << 1) | b, 0);
  const payload = [];
  for (let i = 0; i < count; i++) {
    payload.push(bits.slice(12 + i * 8, 20 + i * 8)
      .reduce((v, b) => (v << 1) | b, 0));
  }
  assert.deepStrictEqual(payload,
    [...Buffer.from('bad \uFFFD surrogate', 'utf8')]);
});

console.log(`\nAll ${passed} tests passed.`);
