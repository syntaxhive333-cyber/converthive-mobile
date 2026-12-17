// Pure-JS QR Code encoder — no dependencies, no React Native, no network.
// Runs on-device (offline, OTA-safe) and in plain Node for unit tests.
//
// Scope (deliberately narrow, but spec-correct within it):
//   - Byte mode (mode indicator 0100) with UTF-8 payload bytes
//   - Error-correction level M only
//   - Versions 1..10, auto-selected (smallest that fits; max 213 bytes)
//   - Reed-Solomon error correction over GF(256) with primitive
//     polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D), block interleaving,
//     all 8 data masks evaluated with the four penalty rules,
//     format information (BCH) and version information (versions >= 7)
//
// encodeQr(text) -> { size, modules, version }
//   size:    modules per side (4 * version + 17), excluding quiet zone
//   modules: boolean[size][size], modules[row][col], true = dark.
//            Callers must render a quiet zone of >= 4 light modules
//            around the symbol for scanners to read it reliably.
//   version: 1..10
//
// Throws QrCapacityError when the UTF-8 payload exceeds 213 bytes,
// TypeError for non-string input.
'use strict';

var MIN_VERSION = 1;
var MAX_VERSION = 10;

// Per-version tables for error-correction level M (index 0 unused).
// Total codewords (data + error correction) in the symbol:
var TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
// Error-correction codewords per block:
var EC_CODEWORDS_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
// Number of error-correction blocks (group 1 + group 2):
var NUM_EC_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
// Remainder bits after the final codeword:
var REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
// Alignment-pattern centre coordinates:
var ALIGNMENT_POSITIONS = [
  null,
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
];

// Format-information error-correction indicator bits for level M.
var EC_LEVEL_M_FORMAT_BITS = 0x0; // 00 (L=01, M=00, Q=11, H=10)

function QrCapacityError(message, byteLength, maxBytes) {
  var err = new Error(message);
  err.name = 'QrCapacityError';
  err.byteLength = byteLength;
  err.maxBytes = maxBytes;
  Object.setPrototypeOf(err, QrCapacityError.prototype);
  return err;
}
QrCapacityError.prototype = Object.create(Error.prototype);
QrCapacityError.prototype.constructor = QrCapacityError;

/* ---------------- UTF-8 ---------------- */

// Encode a JS string to UTF-8 bytes without TextEncoder (not guaranteed
// in every Hermes/RN runtime). Lone surrogates become U+FFFD, matching
// TextEncoder behaviour.
function utf8Bytes(text) {
  var bytes = [];
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      var next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return bytes;
}

/* ---------------- Capacity / version selection ---------------- */

function dataCodewordCount(version) {
  return TOTAL_CODEWORDS[version] -
    EC_CODEWORDS_PER_BLOCK[version] * NUM_EC_BLOCKS[version];
}

// Character-count indicator width for byte mode: 8 bits for versions
// 1..9, 16 bits for versions 10..26.
function countIndicatorBits(version) {
  return version <= 9 ? 8 : 16;
}

function maxByteLength(version) {
  var capacityBits = dataCodewordCount(version) * 8;
  return Math.floor((capacityBits - 4 - countIndicatorBits(version)) / 8);
}

function chooseVersion(byteLength) {
  for (var v = MIN_VERSION; v <= MAX_VERSION; v++) {
    if (byteLength <= maxByteLength(v)) return v;
  }
  return -1;
}

/* ---------------- Bit stream -> data codewords ---------------- */

function buildDataCodewords(bytes, version) {
  var capacityBits = dataCodewordCount(version) * 8;
  var bits = [];
  function appendBits(value, length) {
    for (var i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }
  appendBits(0x4, 4); // byte mode indicator 0100
  appendBits(bytes.length, countIndicatorBits(version));
  for (var i = 0; i < bytes.length; i++) appendBits(bytes[i], 8);
  // Terminator: up to 4 zero bits, truncated at capacity.
  var terminator = Math.min(4, capacityBits - bits.length);
  for (var t = 0; t < terminator; t++) bits.push(0);
  // Pad to a whole codeword.
  while (bits.length % 8 !== 0) bits.push(0);
  // Alternate pad bytes 11101100 / 00010001 until capacity is reached.
  for (var pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) {
    appendBits(pad, 8);
  }
  var codewords = [];
  for (var b = 0; b < bits.length; b += 8) {
    var byte = 0;
    for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[b + k];
    codewords.push(byte);
  }
  return codewords;
}

/* ---------------- Galois field + Reed-Solomon ---------------- */

// Multiply in GF(256) modulo the primitive polynomial 0x11D.
function gfMultiply(x, y) {
  var z = 0;
  for (var i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if (((y >>> i) & 1) !== 0) z ^= x;
  }
  return z & 0xff;
}

// Generator polynomial coefficients (highest degree first, leading 1
// omitted) for the given number of error-correction codewords. Its
// roots are alpha^0 .. alpha^(degree-1), alpha = 2.
function reedSolomonDivisor(degree) {
  var result = [];
  for (var i = 0; i < degree - 1; i++) result.push(0);
  result.push(1);
  var root = 1;
  for (var r = 0; r < degree; r++) {
    for (var j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

// Error-correction codewords for one data block: remainder of
// data * x^degree divided by the generator polynomial.
function reedSolomonRemainder(data, divisor) {
  var result = divisor.map(function () { return 0; });
  for (var i = 0; i < data.length; i++) {
    var factor = data[i] ^ result.shift();
    result.push(0);
    for (var j = 0; j < result.length; j++) {
      result[j] ^= gfMultiply(divisor[j], factor);
    }
  }
  return result;
}

/* ---------------- Block splitting + interleaving ---------------- */

// Split data codewords into blocks (shorter group-1 blocks first),
// compute each block's EC codewords, then interleave data codewords
// column-wise followed by EC codewords column-wise. Returns the final
// message codeword sequence (without remainder bits).
function addErrorCorrectionAndInterleave(dataCodewords, version) {
  var numBlocks = NUM_EC_BLOCKS[version];
  var ecPerBlock = EC_CODEWORDS_PER_BLOCK[version];
  var totalCodewords = TOTAL_CODEWORDS[version];
  var numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  var shortBlockDataLength = Math.floor(totalCodewords / numBlocks) - ecPerBlock;
  var divisor = reedSolomonDivisor(ecPerBlock);

  var blocks = [];
  var offset = 0;
  for (var i = 0; i < numBlocks; i++) {
    var dataLength = shortBlockDataLength + (i >= numShortBlocks ? 1 : 0);
    var blockData = dataCodewords.slice(offset, offset + dataLength);
    offset += dataLength;
    blocks.push({
      data: blockData,
      ec: reedSolomonRemainder(blockData, divisor),
    });
  }

  var result = [];
  var maxDataLength = shortBlockDataLength + 1;
  for (var col = 0; col < maxDataLength; col++) {
    for (var b = 0; b < blocks.length; b++) {
      if (col < blocks[b].data.length) result.push(blocks[b].data[col]);
    }
  }
  for (var ecol = 0; ecol < ecPerBlock; ecol++) {
    for (var eb = 0; eb < blocks.length; eb++) {
      result.push(blocks[eb].ec[ecol]);
    }
  }
  return result;
}

/* ---------------- Matrix construction ---------------- */

function getBit(value, index) {
  return ((value >>> index) & 1) !== 0;
}

// 15-bit format information for level M and the given mask pattern:
// 5 data bits (2 EC indicator + 3 mask), 10 BCH error-correction bits
// (generator 0x537), XOR-masked with 0x5412.
function formatBits(mask) {
  var data = (EC_LEVEL_M_FORMAT_BITS << 3) | mask;
  var rem = data;
  for (var i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

// 18-bit version information (versions >= 7): 6 version bits plus 12
// BCH bits (generator 0x1F25).
function versionBits(version) {
  var rem = version;
  for (var i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  return (version << 12) | rem;
}

function drawFormatBits(modules, isFunction, mask) {
  var size = modules.length;
  var bits = formatBits(mask);
  function set(x, y, dark) {
    modules[y][x] = dark;
    if (isFunction) isFunction[y][x] = true;
  }
  // First copy, around the top-left finder pattern.
  for (var i = 0; i <= 5; i++) set(8, i, getBit(bits, i));
  set(8, 7, getBit(bits, 6));
  set(8, 8, getBit(bits, 7));
  set(7, 8, getBit(bits, 8));
  for (var j = 9; j < 15; j++) set(14 - j, 8, getBit(bits, j));
  // Second copy, split along the top-right and bottom-left finders.
  for (var k = 0; k < 8; k++) set(size - 1 - k, 8, getBit(bits, k));
  for (var m = 8; m < 15; m++) set(8, size - 15 + m, getBit(bits, m));
  // Dark module (always dark), just above the second format copy.
  set(8, size - 8, true);
}

// Build the function-pattern skeleton: timing, finder patterns with
// separators, alignment patterns, reserved format cells, and version
// information. Data cells are left light and non-function.
function buildFunctionModules(version) {
  var size = version * 4 + 17;
  var modules = [];
  var isFunction = [];
  for (var y = 0; y < size; y++) {
    modules.push(new Array(size).fill(false));
    isFunction.push(new Array(size).fill(false));
  }
  function set(x, yy, dark) {
    if (x >= 0 && x < size && yy >= 0 && yy < size) {
      modules[yy][x] = dark;
      isFunction[yy][x] = true;
    }
  }

  // Timing patterns (row 6 and column 6), alternating from dark.
  for (var i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // Alignment patterns, skipping the three that would overlap the
  // finder patterns.
  var positions = ALIGNMENT_POSITIONS[version];
  for (var a = 0; a < positions.length; a++) {
    for (var b = 0; b < positions.length; b++) {
      var isCorner =
        (a === 0 && b === 0) ||
        (a === 0 && b === positions.length - 1) ||
        (a === positions.length - 1 && b === 0);
      if (isCorner) continue;
      for (var dy = -2; dy <= 2; dy++) {
        for (var dx = -2; dx <= 2; dx++) {
          set(positions[a] + dx, positions[b] + dy,
            Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Finder patterns with one-module light separators.
  function finder(cx, cy) {
    for (var dy = -4; dy <= 4; dy++) {
      for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  }
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);

  // Reserve format-information cells (placeholder mask 0; real bits are
  // drawn per mask candidate) and draw version information.
  drawFormatBits(modules, isFunction, 0);
  if (version >= 7) {
    var bits = versionBits(version);
    for (var v = 0; v < 18; v++) {
      var dark = getBit(bits, v);
      set(size - 11 + (v % 3), Math.floor(v / 3), dark);
      set(Math.floor(v / 3), size - 11 + (v % 3), dark);
    }
  }
  return { modules: modules, isFunction: isFunction, size: size };
}

// Place the final message bits (plus zero remainder bits) in the
// two-column zigzag starting at the bottom-right, skipping column 6.
function placeDataBits(modules, isFunction, codewords, version) {
  var size = modules.length;
  var totalBits = codewords.length * 8 + REMAINDER_BITS[version];
  var bitIndex = 0;
  for (var right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip the vertical timing column
    for (var vert = 0; vert < size; vert++) {
      for (var j = 0; j < 2; j++) {
        var x = right - j;
        var upward = ((right + 1) & 2) === 0;
        var y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x]) {
          var dark = false;
          if (bitIndex < codewords.length * 8) {
            dark = getBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7));
          }
          modules[y][x] = dark;
          bitIndex++;
        }
      }
    }
  }
  if (bitIndex !== totalBits) {
    // Table inconsistency guard: the number of data modules in the
    // symbol must equal codeword bits + remainder bits exactly.
    throw new Error(
      'QR internal error: placed ' + bitIndex + ' bits, expected ' + totalBits
    );
  }
}

/* ---------------- Masking + penalty evaluation ---------------- */

function maskApplies(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: {
      var p = row * col;
      return (p % 2) + (p % 3) === 0;
    }
    case 6: {
      var q = row * col;
      return ((q % 2) + (q % 3)) % 2 === 0;
    }
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: throw new Error('QR internal error: bad mask ' + mask);
  }
}

function applyMask(modules, isFunction, mask) {
  var size = modules.length;
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      if (!isFunction[y][x] && maskApplies(mask, y, x)) {
        modules[y][x] = !modules[y][x];
      }
    }
  }
}

// Total penalty under the four mask-evaluation rules (weights
// N1=3, N2=3, N3=40, N4=10).
function penaltyScore(modules) {
  var size = modules.length;
  var score = 0;
  var x, y, i;

  // Rule 1: runs of >= 5 same-colour modules in any row/column.
  function runPenalty(line) {
    var penalty = 0;
    var runColor = line[0];
    var runLength = 1;
    for (var k = 1; k < line.length; k++) {
      if (line[k] === runColor) {
        runLength++;
      } else {
        if (runLength >= 5) penalty += 3 + (runLength - 5);
        runColor = line[k];
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += 3 + (runLength - 5);
    return penalty;
  }
  for (y = 0; y < size; y++) score += runPenalty(modules[y]);
  for (x = 0; x < size; x++) {
    var column = [];
    for (y = 0; y < size; y++) column.push(modules[y][x]);
    score += runPenalty(column);
  }

  // Rule 2: 2x2 blocks of the same colour (overlapping counted).
  for (y = 0; y < size - 1; y++) {
    for (x = 0; x < size - 1; x++) {
      var c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] &&
          c === modules[y + 1][x + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns with a four-module light
  // area on either side, in any row/column.
  var patternA = [true, false, true, true, true, false, true,
    false, false, false, false];
  var patternB = [false, false, false, false, true, false, true,
    true, true, false, true];
  function patternPenalty(line) {
    var penalty = 0;
    for (var start = 0; start + 11 <= line.length; start++) {
      var matchA = true;
      var matchB = true;
      for (var k = 0; k < 11; k++) {
        if (line[start + k] !== patternA[k]) matchA = false;
        if (line[start + k] !== patternB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
    return penalty;
  }
  for (y = 0; y < size; y++) score += patternPenalty(modules[y]);
  for (x = 0; x < size; x++) {
    var colLine = [];
    for (y = 0; y < size; y++) colLine.push(modules[y][x]);
    score += patternPenalty(colLine);
  }

  // Rule 4: deviation of the dark-module proportion from 50%.
  var darkCount = 0;
  for (y = 0; y < size; y++) {
    for (x = 0; x < size; x++) if (modules[y][x]) darkCount++;
  }
  var total = size * size;
  var k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  if (k > 0) score += k * 10;

  return score;
}

/* ---------------- Public API ---------------- */

function encodeQr(text) {
  if (typeof text !== 'string') {
    throw new TypeError('encodeQr expects a string, got ' +
      (text === null ? 'null' : typeof text));
  }
  var bytes = utf8Bytes(text);
  var version = chooseVersion(bytes.length);
  if (version === -1) {
    var max = maxByteLength(MAX_VERSION);
    throw QrCapacityError(
      'Text is ' + bytes.length + ' UTF-8 bytes; QR level M versions ' +
        MIN_VERSION + '-' + MAX_VERSION + ' hold at most ' + max + ' bytes',
      bytes.length,
      max
    );
  }

  var dataCodewords = buildDataCodewords(bytes, version);
  var finalCodewords = addErrorCorrectionAndInterleave(dataCodewords, version);
  var built = buildFunctionModules(version);
  placeDataBits(built.modules, built.isFunction, finalCodewords, version);

  // Try every mask on a copy, draw that mask's format information,
  // and keep the lowest-penalty symbol (lowest mask wins ties).
  var best = null;
  var bestScore = Infinity;
  for (var mask = 0; mask < 8; mask++) {
    var candidate = built.modules.map(function (row) { return row.slice(); });
    applyMask(candidate, built.isFunction, mask);
    drawFormatBits(candidate, null, mask);
    var score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return { size: built.size, modules: best, version: version };
}

module.exports = { encodeQr: encodeQr, QrCapacityError: QrCapacityError };
