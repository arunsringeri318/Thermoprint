/*
 * core-encoders.js
 *
 * Dependency-free, browser-compatible encoders:
 *   globalThis.buildQR(text, eccLevel) -> QR Code model (versions 1..15)
 *   globalThis.buildCode128(text)      -> CODE128B module model
 *
 * No imports, no exports, no DOM usage.
 */
(function () {
  'use strict';

  var ECC_LEVELS = ['L', 'M', 'Q', 'H'];
  var ECC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  /*
   * Reed-Solomon error correction codewords per block, indexed by version.
   * Index 0 is unused.
   */
  var ECC_CODEWORDS_PER_BLOCK = {
    L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22],
    M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24],
    Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30],
    H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24]
  };

  /* Number of error correction blocks, indexed by version. Index 0 unused. */
  var NUM_ECC_BLOCKS = {
    L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6],
    M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10],
    Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12],
    H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18]
  };

  /* ------------------------------------------------------------------ */
  /* UTF-8                                                              */
  /* ------------------------------------------------------------------ */

  function utf8Bytes(text) {
    var out = [];
    var i = 0;
    while (i < text.length) {
      var cp = text.charCodeAt(i);
      if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < text.length) {
        var lo = text.charCodeAt(i + 1);
        if (lo >= 0xDC00 && lo <= 0xDFFF) {
          cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
          i += 2;
        } else {
          cp = 0xFFFD;
          i += 1;
        }
      } else if (cp >= 0xD800 && cp <= 0xDFFF) {
        cp = 0xFFFD;
        i += 1;
      } else {
        i += 1;
      }
      if (cp < 0x80) {
        out.push(cp);
      } else if (cp < 0x800) {
        out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
      } else if (cp < 0x10000) {
        out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      } else {
        out.push(
          0xF0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3F),
          0x80 | ((cp >> 6) & 0x3F),
          0x80 | (cp & 0x3F)
        );
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* QR: capacity and bit helpers                                       */
  /* ------------------------------------------------------------------ */

  function getNumRawDataModules(version) {
    var result = (16 * version + 128) * version + 64;
    if (version >= 2) {
      var numAlign = Math.floor(version / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (version >= 7) result -= 36;
    }
    return result;
  }

  function getTotalCodewords(version) {
    return Math.floor(getNumRawDataModules(version) / 8);
  }

  function getDataCodewords(version, ecc) {
    return getTotalCodewords(version) - ECC_CODEWORDS_PER_BLOCK[ecc][version] * NUM_ECC_BLOCKS[ecc][version];
  }

  function appendBits(value, length, bits) {
    for (var i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }

  /* ------------------------------------------------------------------ */
  /* QR: Reed-Solomon over GF(256), primitive polynomial 0x11D          */
  /* ------------------------------------------------------------------ */

  function gfMultiply(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
  }

  function rsGenerator(degree) {
    var result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    var root = 1;
    for (var i = 0; i < degree; i++) {
      for (var j = 0; j < degree; j++) {
        result[j] = gfMultiply(result[j], root);
        if (j + 1 < degree) result[j] ^= result[j + 1];
      }
      root = gfMultiply(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, generator) {
    var result = new Array(generator.length).fill(0);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ result[0];
      result.shift();
      result.push(0);
      for (var j = 0; j < result.length; j++) {
        result[j] ^= gfMultiply(generator[j], factor);
      }
    }
    return result;
  }

  /* ------------------------------------------------------------------ */
  /* QR: data codewords and block interleaving                          */
  /* ------------------------------------------------------------------ */

  function makeDataCodewords(bytes, version, ecc) {
    var capacity = getDataCodewords(version, ecc);
    var bits = [];
    appendBits(0x4, 4, bits); /* byte mode */
    appendBits(bytes.length, version <= 9 ? 8 : 16, bits);
    for (var i = 0; i < bytes.length; i++) appendBits(bytes[i], 8, bits);
    if (bits.length > capacity * 8) {
      throw new Error('Data does not fit QR version ' + version + ' at ECC ' + ecc);
    }
    var terminator = Math.min(4, capacity * 8 - bits.length);
    appendBits(0, terminator, bits);
    while (bits.length % 8 !== 0) bits.push(0);

    var codewords = [];
    for (var b = 0; b < bits.length; b += 8) {
      var v = 0;
      for (var k = 0; k < 8; k++) v = (v << 1) | bits[b + k];
      codewords.push(v);
    }
    var pad = [0xEC, 0x11];
    var p = 0;
    while (codewords.length < capacity) {
      codewords.push(pad[p]);
      p ^= 1;
    }
    return codewords;
  }

  function interleaveBlocks(dataCodewords, version, ecc) {
    var total = getTotalCodewords(version);
    var numBlocks = NUM_ECC_BLOCKS[ecc][version];
    var eccLen = ECC_CODEWORDS_PER_BLOCK[ecc][version];
    var shortBlockTotal = Math.floor(total / numBlocks);
    var numShortBlocks = numBlocks - (total % numBlocks);
    var shortDataLen = shortBlockTotal - eccLen;
    var generator = rsGenerator(eccLen);
    var blocks = [];
    var offset = 0;
    var i;
    for (i = 0; i < numBlocks; i++) {
      var dataLen = shortDataLen + (i < numShortBlocks ? 0 : 1);
      var dat = dataCodewords.slice(offset, offset + dataLen);
      offset += dataLen;
      blocks.push({ data: dat, ecc: rsRemainder(dat, generator) });
    }
    if (offset !== dataCodewords.length) {
      throw new Error('Internal QR block split error');
    }

    var out = [];
    var maxDataLen = shortDataLen + (numShortBlocks < numBlocks ? 1 : 0);
    var j;
    for (j = 0; j < maxDataLen; j++) {
      for (i = 0; i < blocks.length; i++) {
        if (j < blocks[i].data.length) out.push(blocks[i].data[j]);
      }
    }
    for (j = 0; j < eccLen; j++) {
      for (i = 0; i < blocks.length; i++) out.push(blocks[i].ecc[j]);
    }
    if (out.length !== total) {
      throw new Error('Internal QR codeword count error');
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* QR: matrix construction                                            */
  /* ------------------------------------------------------------------ */

  function makeMatrix(version) {
    var size = version * 4 + 17;
    var modules = [];
    var isFunction = [];
    for (var y = 0; y < size; y++) {
      var row = new Array(size).fill(false);
      var frow = new Array(size).fill(false);
      modules.push(row);
      isFunction.push(frow);
    }
    return { size: size, modules: modules, isFunction: isFunction };
  }

  function setFunction(matrix, x, y, dark) {
    matrix.modules[y][x] = dark;
    matrix.isFunction[y][x] = true;
  }

  function drawFinder(matrix, cx, cy) {
    for (var dy = -4; dy <= 4; dy++) {
      for (var dx = -4; dx <= 4; dx++) {
        var x = cx + dx;
        var y = cy + dy;
        if (x < 0 || y < 0 || x >= matrix.size || y >= matrix.size) continue;
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(matrix, x, y, d <= 3 && d !== 2);
      }
    }
  }

  function drawAlignment(matrix, cx, cy) {
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(matrix, cx + dx, cy + dy, d !== 1);
      }
    }
  }

  function getAlignmentPositions(version) {
    if (version === 1) return [];
    var numAlign = Math.floor(version / 7) + 2;
    var step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
    var result = [6];
    for (var pos = version * 4 + 10; result.length < numAlign; pos -= step) {
      result.splice(1, 0, pos);
    }
    return result;
  }

  function drawFunctionPatterns(matrix, version, ecc) {
    var size = matrix.size;
    var i;
    var j;

    drawFinder(matrix, 3, 3);
    drawFinder(matrix, size - 4, 3);
    drawFinder(matrix, 3, size - 4);

    for (i = 8; i < size - 8; i++) {
      var dark = i % 2 === 0;
      setFunction(matrix, i, 6, dark);
      setFunction(matrix, 6, i, dark);
    }

    var align = getAlignmentPositions(version);
    for (i = 0; i < align.length; i++) {
      for (j = 0; j < align.length; j++) {
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === align.length - 1) ||
          (i === align.length - 1 && j === 0)
        ) {
          continue;
        }
        drawAlignment(matrix, align[j], align[i]);
      }
    }

    drawFormatBits(matrix, ecc, 0);
    drawVersionBits(matrix, version);
  }

  function drawFormatBits(matrix, ecc, mask) {
    var size = matrix.size;
    var data = (ECC_FORMAT_BITS[ecc] << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    var bits = ((data << 10) | rem) ^ 0x5412;

    function bit(n) {
      return ((bits >>> n) & 1) !== 0;
    }

    for (i = 0; i <= 5; i++) setFunction(matrix, 8, i, bit(i));
    setFunction(matrix, 8, 7, bit(6));
    setFunction(matrix, 8, 8, bit(7));
    setFunction(matrix, 7, 8, bit(8));
    for (i = 9; i < 15; i++) setFunction(matrix, 14 - i, 8, bit(i));

    for (i = 0; i < 8; i++) setFunction(matrix, size - 1 - i, 8, bit(i));
    for (i = 8; i < 15; i++) setFunction(matrix, 8, size - 15 + i, bit(i));

    setFunction(matrix, 8, size - 8, true); /* dark module */
  }

  function drawVersionBits(matrix, version) {
    if (version < 7) return;
    var rem = version;
    for (var i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    }
    var bits = (version << 12) | rem;
    for (i = 0; i < 18; i++) {
      var dark = ((bits >>> i) & 1) !== 0;
      var a = matrix.size - 11 + (i % 3);
      var b = Math.floor(i / 3);
      setFunction(matrix, a, b, dark);
      setFunction(matrix, b, a, dark);
    }
  }

  function placeData(matrix, codewords) {
    var size = matrix.size;
    var totalBits = codewords.length * 8;
    var index = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!matrix.isFunction[y][x] && index < totalBits) {
            matrix.modules[y][x] = ((codewords[index >> 3] >>> (7 - (index & 7))) & 1) !== 0;
            index++;
          }
        }
      }
    }
  }

  function maskApplies(mask, x, y) {
    switch (mask) {
      case 0:
        return (x + y) % 2 === 0;
      case 1:
        return y % 2 === 0;
      case 2:
        return x % 3 === 0;
      case 3:
        return (x + y) % 3 === 0;
      case 4:
        return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5:
        return (((x * y) % 2) + ((x * y) % 3)) === 0;
      case 6:
        return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7:
        return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      default:
        return false;
    }
  }

  function cloneMatrix(matrix) {
    var modules = [];
    for (var y = 0; y < matrix.size; y++) modules.push(matrix.modules[y].slice());
    return { size: matrix.size, modules: modules };
  }

  function countFinderLike(seq) {
    var padded = [false, false, false, false].concat(seq, [false, false, false, false]);
    var count = 0;
    for (var i = 0; i + 11 <= padded.length; i++) {
      var v = 0;
      for (var j = 0; j < 11; j++) v = (v << 1) | (padded[i + j] ? 1 : 0);
      if (v === 0x05D || v === 0x5D0) count++;
    }
    return count;
  }

  function penaltyScore(modules) {
    var size = modules.length;
    var score = 0;
    var x;
    var y;
    var run;

    for (y = 0; y < size; y++) {
      run = 1;
      for (x = 1; x < size; x++) {
        if (modules[y][x] === modules[y][x - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
      score += countFinderLike(modules[y]) * 40;
    }

    for (x = 0; x < size; x++) {
      var col = new Array(size);
      for (y = 0; y < size; y++) col[y] = modules[y][x];
      run = 1;
      for (y = 1; y < size; y++) {
        if (col[y] === col[y - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
      score += countFinderLike(col) * 40;
    }

    for (y = 0; y < size - 1; y++) {
      for (x = 0; x < size - 1; x++) {
        var c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) {
          score += 3;
        }
      }
    }

    var dark = 0;
    for (y = 0; y < size; y++) {
      for (x = 0; x < size; x++) if (modules[y][x]) dark++;
    }
    var total = size * size;
    var k = Math.floor((Math.abs(dark * 20 - total * 10) + total - 1) / total) - 1;
    if (k > 0) score += k * 10;
    return score;
  }

  function applyMask(modules, isFunction, mask) {
    var size = modules.length;
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (!isFunction[y][x] && maskApplies(mask, x, y)) {
          modules[y][x] = !modules[y][x];
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* buildQR                                                            */
  /* ------------------------------------------------------------------ */

  globalThis.buildQR = function buildQR(text, eccLevel) {
    var ecc = eccLevel === undefined || eccLevel === null ? 'M' : String(eccLevel).toUpperCase();
    if (ECC_LEVELS.indexOf(ecc) < 0) {
      throw new Error('Unsupported QR ECC level: ' + eccLevel + ' (use L, M, Q or H)');
    }
    var input = text === undefined || text === null ? '' : String(text);
    var bytes = utf8Bytes(input);
    var version = 0;
    var v;
    for (v = 1; v <= 15; v++) {
      var neededBits = 4 + (v <= 9 ? 8 : 16) + bytes.length * 8;
      if (neededBits <= getDataCodewords(v, ecc) * 8) {
        version = v;
        break;
      }
    }
    if (version === 0) {
      throw new Error(
        'Data too large for QR version 15 at ECC ' + ecc + ' (' + bytes.length + ' bytes)'
      );
    }

    var dataCodewords = makeDataCodewords(bytes, version, ecc);
    var allCodewords = interleaveBlocks(dataCodewords, version, ecc);

    var matrix = makeMatrix(version);
    drawFunctionPatterns(matrix, version, ecc);
    placeData(matrix, allCodewords);

    var best = null;
    var bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      var candidate = cloneMatrix(matrix);
      applyMask(candidate.modules, matrix.isFunction, mask);
      var wrapped = { size: candidate.size, modules: candidate.modules, isFunction: matrix.isFunction };
      drawFormatBits(wrapped, ecc, mask);
      var score = penaltyScore(candidate.modules);
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    return {
      size: best.size,
      modules: best.modules,
      version: version,
      ecc: ecc
    };
  };

  /* ------------------------------------------------------------------ */
  /* CODE 128B                                                          */
  /* ------------------------------------------------------------------ */

  var CODE128_PATTERNS = [
    '11011001100',
    '11001101100',
    '11001100110',
    '10010011000',
    '10010001100',
    '10001001100',
    '10011001000',
    '10011000100',
    '10001100100',
    '11001001000',
    '11001000100',
    '11000100100',
    '10110011100',
    '10011011100',
    '10011001110',
    '10111001100',
    '10011101100',
    '10011100110',
    '11001110010',
    '11001011100',
    '11001001110',
    '11011100100',
    '11001110100',
    '11101101110',
    '11101001100',
    '11100101100',
    '11100100110',
    '11101100100',
    '11100110100',
    '11100110010',
    '11011011000',
    '11011000110',
    '11000110110',
    '10100011000',
    '10001011000',
    '10001000110',
    '10110001000',
    '10001101000',
    '10001100010',
    '11010001000',
    '11000101000',
    '11000100010',
    '10110111000',
    '10110001110',
    '10001101110',
    '10111011000',
    '10111000110',
    '10001110110',
    '11101110110',
    '11010001110',
    '11000101110',
    '11011101000',
    '11011100010',
    '11011101110',
    '11101011000',
    '11101000110',
    '11100010110',
    '11101101000',
    '11101100010',
    '11100011010',
    '11101111010',
    '11001000010',
    '11110001010',
    '10100110000',
    '10100001100',
    '10010110000',
    '10010000110',
    '10000101100',
    '10000100110',
    '10110010000',
    '10110000100',
    '10011010000',
    '10011000010',
    '10000110100',
    '10000110010',
    '11000010010',
    '11001010000',
    '11110111010',
    '11000010100',
    '10001111010',
    '10100111100',
    '10010111100',
    '10010011110',
    '10111100100',
    '10011110100',
    '10011110010',
    '11110100100',
    '11110010100',
    '11110010010',
    '11011011110',
    '11011110110',
    '11110110110',
    '10101111000',
    '10100011110',
    '10001011110',
    '10111101000',
    '10111100010',
    '11110101000',
    '11110100010',
    '10111011110',
    '10111101110',
    '11101011110',
    '11110101110',
    '11010000100',
    '11010010000',
    '11010011100',
    '1100011101011'
  ];

  globalThis.buildCode128 = function buildCode128(text) {
    var input = text === undefined || text === null ? '' : String(text);
    var chars = Array.from(input);
    var values = [104]; /* Start B */
    var checksum = 104;
    var position = 0;
    var i;
    for (i = 0; i < chars.length; i++) {
      var cp = chars[i].codePointAt(0);
      var value = cp >= 32 && cp <= 126 ? cp - 32 : 63 - 32;
      values.push(value);
      position++;
      checksum += position * value;
    }
    values.push(checksum % 103);
    values.push(106); /* stop */

    var modules = [];
    for (i = 0; i < values.length; i++) {
      var pattern = CODE128_PATTERNS[values[i]];
      for (var j = 0; j < pattern.length; j++) {
        modules.push(pattern.charAt(j) === '1');
      }
    }
    return { modules: modules, width: modules.length };
  };
})();
