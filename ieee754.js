/*
 * ieee754.js — IEEE-754 binary32 / binary64 핵심 로직 (DOM 의존 없음)
 *
 * 설계 원칙
 *  - 값의 "원본"은 항상 BigInt 비트 패턴이다. Number는 표시·연산에만 쓴다.
 *    (JS 엔진은 NaN을 Number로 다룰 때 페이로드/signaling 비트를 정규화할 수 있으므로,
 *     NaN은 비트를 직접 조작해서 만들고 전파한다.)
 *  - 64비트 패턴은 BigInt로 파싱해서 Number(2^53 한계)로 인한 손실이 없다.
 *  - float32 비트 접근은 DataView(공유 ArrayBuffer), 산술은 Math.fround.
 *  - 정확한 10진 표현·오차는 BigInt 유리수 연산으로 계산한다.
 *
 * 브라우저에서는 window.IEEE754, Node에서는 module.exports 로 노출된다.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IEEE754 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ───────────────────────── 형식 정의 ─────────────────────────
  const FORMATS = {
    float32: Object.freeze({ name: 'float32', bits: 32, expBits: 8, manBits: 23, bias: 127, hexDigits: 8 }),
    float64: Object.freeze({ name: 'float64', bits: 64, expBits: 11, manBits: 52, bias: 1023, hexDigits: 16 }),
  };

  function fmtOf(f) {
    if (typeof f === 'string') {
      const r = FORMATS[f];
      if (!r) throw new Error('알 수 없는 형식: ' + f);
      return r;
    }
    return f;
  }

  const mask = (n) => (1n << BigInt(n)) - 1n;
  const MASK32 = mask(32);
  const MASK64 = mask(64);

  // 공유 버퍼: float ↔ 비트 변환 전용
  const sharedBuf = new ArrayBuffer(8);
  const dv = new DataView(sharedBuf);

  // ───────────────────────── 비트 ↔ Number ─────────────────────────
  /** Number → 비트(BigInt). float32는 setFloat32가 float32로 반올림한다(=Math.fround). */
  function numberToBits(x, f) {
    f = fmtOf(f);
    if (f.bits === 32) {
      dv.setFloat32(0, x);
      return BigInt(dv.getUint32(0));
    }
    dv.setFloat64(0, x);
    return dv.getBigUint64(0);
  }

  /** 비트(BigInt) → Number. NaN의 페이로드는 Number에서 보존이 보장되지 않는다. */
  function bitsToNumber(bits, f) {
    f = fmtOf(f);
    if (f.bits === 32) {
      dv.setUint32(0, Number(bits & MASK32));
      return dv.getFloat32(0);
    }
    dv.setBigUint64(0, bits & MASK64);
    return dv.getFloat64(0);
  }

  // ───────────────────────── 필드 분해 ─────────────────────────
  function decompose(bits, f) {
    f = fmtOf(f);
    const expAll = Number(mask(f.expBits));
    const sign = Number((bits >> BigInt(f.bits - 1)) & 1n);
    const expRaw = Number((bits >> BigInt(f.manBits)) & mask(f.expBits));
    const mantissa = bits & mask(f.manBits);
    let kind;
    if (expRaw === expAll) kind = mantissa === 0n ? 'infinity' : 'nan';
    else if (expRaw === 0) kind = mantissa === 0n ? 'zero' : 'subnormal';
    else kind = 'normal';
    const out = { sign, expRaw, mantissa, kind };
    if (kind === 'nan') {
      out.quiet = ((mantissa >> BigInt(f.manBits - 1)) & 1n) === 1n;
      out.payload = mantissa & mask(f.manBits - 1);
    }
    return out;
  }

  function compose(sign, expRaw, mantissa, f) {
    f = fmtOf(f);
    return (BigInt(sign) << BigInt(f.bits - 1)) | (BigInt(expRaw) << BigInt(f.manBits)) | (BigInt(mantissa) & mask(f.manBits));
  }

  /** 유한값을 (-1)^sign × M × 2^E (M, E 정수) 로. 무한대/NaN은 null. */
  function toScaled(bits, f) {
    f = fmtOf(f);
    const p = decompose(bits, f);
    if (p.kind === 'nan' || p.kind === 'infinity') return null;
    if (p.kind === 'normal') {
      return { sign: p.sign, M: (1n << BigInt(f.manBits)) | p.mantissa, E: p.expRaw - f.bias - f.manBits };
    }
    return { sign: p.sign, M: p.mantissa, E: 1 - f.bias - f.manBits }; // 비정규수/0: 암묵적 1 없음
  }

  // ───────────────────────── BigInt 유리수 ─────────────────────────
  const babs = (x) => (x < 0n ? -x : x);
  function gcd(a, b) {
    a = babs(a); b = babs(b);
    while (b) { const t = a % b; a = b; b = t; }
    return a;
  }
  function rat(n, d) {
    if (d === undefined) d = 1n;
    if (d === 0n) throw new Error('분모가 0');
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n, d);
    return g > 1n ? { n: n / g, d: d / g } : { n, d };
  }
  const ratAdd = (a, b) => rat(a.n * b.d + b.n * a.d, a.d * b.d);
  const ratSub = (a, b) => rat(a.n * b.d - b.n * a.d, a.d * b.d);
  const ratMul = (a, b) => rat(a.n * b.n, a.d * b.d);
  const ratDiv = (a, b) => rat(a.n * b.d, a.d * b.n);
  const ratIsZero = (a) => a.n === 0n;

  /** 비트 → 정확한 유리수. 무한대/NaN은 null. (-0은 값 0으로) */
  function toRational(bits, f) {
    const s = toScaled(bits, f);
    if (!s) return null;
    const n = s.sign ? -s.M : s.M;
    return s.E >= 0 ? rat(n << BigInt(s.E)) : rat(n, 1n << BigInt(-s.E));
  }

  // ───────────────────────── 10진 문자열 ─────────────────────────
  /** digits × 10^-k 를 소수 문자열로 (뒤쪽 0 제거). */
  function insertPoint(digits, k) {
    if (k <= 0) return digits + '0'.repeat(-k);
    let ip, fp;
    if (digits.length > k) { ip = digits.slice(0, -k); fp = digits.slice(-k); }
    else { ip = '0'; fp = '0'.repeat(k - digits.length) + digits; }
    fp = fp.replace(/0+$/, '');
    return fp ? ip + '.' + fp : ip;
  }

  /** M × 2^E 의 정확한 10진 표현 (M ≥ 0). 2^-k = 5^k / 10^k 이므로 항상 유한 소수. */
  function scaledToDecimal(M, E) {
    if (E >= 0) return (M << BigInt(E)).toString();
    const k = -E;
    return insertPoint((M * 5n ** BigInt(k)).toString(), k);
  }

  /** 저장된 값의 정확한 10진 표현. 예) float32 0.1 → 0.100000001490116119384765625 */
  function exactDecimal(bits, f) {
    const p = decompose(bits, f);
    if (p.kind === 'nan') return 'NaN';
    if (p.kind === 'infinity') return p.sign ? '-Infinity' : 'Infinity';
    if (p.kind === 'zero') return p.sign ? '-0' : '0';
    const s = toScaled(bits, f);
    return (s.sign ? '-' : '') + scaledToDecimal(s.M, s.E);
  }

  /**
   * 유리수 → 10진 문자열.
   * 분모가 2·5만으로 이뤄지면 정확한(유한) 표현, 아니면 유효숫자 maxSig 자리에서 자르고 '…'.
   * @returns {{text:string, exact:boolean}}
   */
  function rationalToDecimal(r, maxSig) {
    if (maxSig === undefined) maxSig = 60;
    r = rat(r.n, r.d);
    if (r.n === 0n) return { text: '0', exact: true };
    const neg = r.n < 0n;
    const a = babs(r.n), d = r.d;
    let t = d, c2 = 0, c5 = 0;
    while (t % 2n === 0n) { t /= 2n; c2++; }
    while (t % 5n === 0n) { t /= 5n; c5++; }
    if (t === 1n) {
      const k = Math.max(c2, c5);
      return { text: (neg ? '-' : '') + insertPoint((a * 10n ** BigInt(k) / d).toString(), k), exact: true };
    }
    const ip = a / d;
    let rem = a % d;
    let frac = '';
    let sig = ip === 0n ? 0 : ip.toString().length;
    while (sig < maxSig && frac.length < 4000) {
      rem *= 10n;
      const dig = rem / d;
      rem %= d;
      frac += dig.toString();
      if (sig > 0 || dig !== 0n) sig++;
    }
    return { text: (neg ? '-' : '') + ip.toString() + '.' + frac + '…', exact: false };
  }

  /** 유리수 → 과학적 표기 근사 (유효숫자 sig 자리, 반올림). 예) 4.4408920985006262e-17 */
  function rationalToSci(r, sig) {
    if (sig === undefined) sig = 17;
    r = rat(r.n, r.d);
    if (r.n === 0n) return '0';
    const neg = r.n < 0n;
    const a = babs(r.n), d = r.d;
    let e10 = a.toString().length - d.toString().length;
    const scaled = (e) => {
      const s = sig - 1 - e;
      let num = a, den = d;
      if (s >= 0) num *= 10n ** BigInt(s); else den *= 10n ** BigInt(-s);
      return [num / den, num % den, den];
    };
    let [q, rem, den] = scaled(e10);
    if (q < 10n ** BigInt(sig - 1)) { e10--; [q, rem, den] = scaled(e10); }
    if (2n * rem >= den) q += 1n;
    if (q === 10n ** BigInt(sig)) { q /= 10n; e10++; }
    const ds = q.toString();
    let mant = ds[0];
    const rest = ds.slice(1).replace(/0+$/, '');
    if (rest) mant += '.' + rest;
    return (neg ? '-' : '') + mant + 'e' + (e10 >= 0 ? '+' : '') + e10;
  }

  /** |r| 이 2의 거듭제곱이면 그 지수, 아니면 null */
  function powerOfTwoExponent(r) {
    r = rat(r.n, r.d);
    const a = babs(r.n), d = r.d;
    const isPow2 = (x) => x > 0n && (x & (x - 1n)) === 0n;
    if (a === 1n && isPow2(d)) return -(d.toString(2).length - 1);
    if (d === 1n && isPow2(a)) return a.toString(2).length - 1;
    return null;
  }

  // ───────────────────────── 유리수 → 부동소수점 (정확한 반올림) ─────────────────────────
  /**
   * 정확한 유리수 n/d 를 형식 f로 round-to-nearest-even 반올림한 비트 패턴.
   * 정규/비정규/오버플로를 모두 처리. 0이면 negZero에 따라 ±0.
   */
  function roundRationalToBits(r, f, negZero) {
    f = fmtOf(f);
    let n = r.n;
    const d = r.d;
    let sign = 0;
    if (n < 0n) { sign = 1; n = -n; }
    if (n === 0n) return compose(negZero ? 1 : 0, 0, 0n, f);
    const m = f.manBits, emin = 1 - f.bias, emax = f.bias;
    const expAll = Number(mask(f.expBits));
    // e = floor(log2(n/d)) 추정 후 보정
    let e = n.toString(2).length - d.toString(2).length;
    const geq = e >= 0 ? n >= d << BigInt(e) : n << BigInt(-e) >= d;
    if (!geq) e--;
    if (e > emax) return compose(sign, expAll, 0n, f);
    if (e < emin) e = emin; // 비정규 영역: 양자(quantum) 고정
    const q = e - m; // 결과 = M × 2^q
    let num = n, den = d;
    if (q >= 0) den <<= BigInt(q); else num <<= BigInt(-q);
    let M = num / den;
    const twiceRem = 2n * (num % den);
    if (twiceRem > den || (twiceRem === den && (M & 1n) === 1n)) M += 1n;
    const hidden = 1n << BigInt(m);
    let E = e;
    if (M === hidden << 1n) { M = hidden; E++; }
    if (M >= hidden) {
      const expField = E + f.bias;
      if (expField >= expAll) return compose(sign, expAll, 0n, f);
      return compose(sign, expField, M - hidden, f);
    }
    return compose(sign, 0, M, f);
  }

  // ───────────────────────── 특수값 ─────────────────────────
  function canonicalNaN(f, sign) {
    f = fmtOf(f);
    return compose(sign ? 1 : 0, Number(mask(f.expBits)), 1n << BigInt(f.manBits - 1), f);
  }
  /** NaN 비트에 quiet 비트를 세운다(페이로드 유지). */
  function quietNaN(bits, f) {
    f = fmtOf(f);
    return bits | (1n << BigInt(f.manBits - 1));
  }

  const SPECIALS = [
    { id: 'posZero', label: '+0' },
    { id: 'negZero', label: '−0' },
    { id: 'posInf', label: '+∞' },
    { id: 'negInf', label: '−∞' },
    { id: 'qNaN', label: 'NaN (quiet)' },
    { id: 'sNaN', label: 'NaN (signaling)' },
    { id: 'minNormal', label: '최소 정규수' },
    { id: 'maxNormal', label: '최대 정규수' },
    { id: 'minSubnormal', label: '최소 비정규수' },
    { id: 'maxSubnormal', label: '최대 비정규수' },
    { id: 'epsilon', label: '머신 엡실론' },
    { id: 'one', label: '1.0' },
  ];

  /** 특수값 비트를 직접 조립한다 (Number를 거치지 않으므로 NaN 비트가 그대로 유지). */
  function specialBits(id, f) {
    f = fmtOf(f);
    const expAll = Number(mask(f.expBits));
    const manMask = mask(f.manBits);
    switch (id) {
      case 'posZero': return compose(0, 0, 0n, f);
      case 'negZero': return compose(1, 0, 0n, f);
      case 'posInf': return compose(0, expAll, 0n, f);
      case 'negInf': return compose(1, expAll, 0n, f);
      case 'qNaN': return canonicalNaN(f, 0);
      case 'sNaN': return compose(0, expAll, 1n, f); // quiet 비트 0, 페이로드 1
      case 'minNormal': return compose(0, 1, 0n, f);
      case 'maxNormal': return compose(0, expAll - 1, manMask, f);
      case 'minSubnormal': return compose(0, 0, 1n, f);
      case 'maxSubnormal': return compose(0, 0, manMask, f);
      case 'epsilon': return compose(0, f.bias - f.manBits, 0n, f); // 2^-manBits
      case 'one': return compose(0, f.bias, 0n, f);
      default: throw new Error('알 수 없는 특수값: ' + id);
    }
  }

  // ───────────────────────── 파싱 ─────────────────────────
  /** 16진 비트 패턴 파싱. 0x 접두사, 공백, 언더스코어 허용. 자릿수는 정확히 맞아야 한다. */
  function parseHex(str, f) {
    f = fmtOf(f);
    let t = String(str).replace(/[\s_]/g, '');
    if (/^0x/i.test(t)) t = t.slice(2);
    if (t === '') return { ok: false, error: '16진 비트 패턴을 입력하세요.' };
    const bad = t.match(/[^0-9a-f]/i);
    if (bad) return { ok: false, error: `16진수가 아닌 문자가 있습니다: "${bad[0]}"` };
    if (t.length !== f.hexDigits) {
      return { ok: false, error: `${f.name}는 16진 ${f.hexDigits}자리여야 합니다 (현재 ${t.length}자리).` };
    }
    return { ok: true, bits: BigInt('0x' + t) }; // BigInt: 64비트도 손실 없음
  }

  const DEC_RE = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i;

  /**
   * 10진 문자열 → 정확한 유리수. 형식이 틀리면 null.
   * @returns {{special?:'inf'|'nan', neg:boolean, rational?:{n,d}, huge?:boolean, tiny?:boolean}|null}
   */
  function parseDecimalExact(str) {
    const t = String(str).trim().replace(/_/g, '');
    let m = t.match(/^([+-])?(inf|infinity)$/i);
    if (m) return { special: 'inf', neg: m[1] === '-' };
    m = t.match(/^([+-])?nan$/i);
    if (m) return { special: 'nan', neg: m[1] === '-' };
    m = t.match(DEC_RE);
    if (!m) return null;
    const neg = m[1] === '-';
    const intDigits = m[2] !== undefined ? m[2] : '';
    const fracDigits = m[2] !== undefined ? (m[3] || '') : m[4];
    let exp10 = m[5] !== undefined ? Number(m[5]) : 0;
    let digits = (intDigits + fracDigits).replace(/^0+/, '');
    exp10 -= fracDigits.length;
    if (digits === '') return { neg, rational: rat(0n) };
    // 크기 추정으로 거대한 BigInt 거듭제곱을 피한다 (float64 범위: ~4.9e-324 … ~1.8e308)
    const mag = digits.length - 1 + exp10; // 대략 log10
    if (!Number.isFinite(mag) || mag > 400) return { neg, huge: true };
    if (mag < -400) return { neg, tiny: true };
    const N = BigInt(digits);
    const r = exp10 >= 0 ? rat(N * 10n ** BigInt(exp10)) : rat(N, 10n ** BigInt(-exp10));
    return { neg, rational: neg ? rat(-r.n, r.d) : r };
  }

  /**
   * 10진 입력 파싱 → 비트. BigInt 유리수로 정확히 한 번만 반올림한다
   * (float32에서 Math.fround(Number(s))는 드물게 이중 반올림 오류가 난다).
   * @returns {{ok:true, bits:bigint, rational:({n,d}|null)} | {ok:false, error:string}}
   */
  function parseDecimal(str, f) {
    f = fmtOf(f);
    if (String(str).trim() === '') return { ok: false, error: '값을 입력하세요.' };
    const p = parseDecimalExact(str);
    if (!p) return { ok: false, error: '올바른 10진 실수가 아닙니다. 예: 0.1, -3.5, 1e-7, Infinity, NaN' };
    const expAll = Number(mask(f.expBits));
    if (p.special === 'nan') return { ok: true, bits: canonicalNaN(f, p.neg), rational: null };
    if (p.special === 'inf' || p.huge) return { ok: true, bits: compose(p.neg ? 1 : 0, expAll, 0n, f), rational: null };
    if (p.tiny) return { ok: true, bits: compose(p.neg ? 1 : 0, 0, 0n, f), rational: null };
    return { ok: true, bits: roundRationalToBits(p.rational, f, p.neg), rational: p.rational };
  }

  // ───────────────────────── 포매팅 ─────────────────────────
  function bitsToHex(bits, f) {
    f = fmtOf(f);
    return (bits & mask(f.bits)).toString(16).toUpperCase().padStart(f.hexDigits, '0');
  }
  /** 4자리씩 끊은 16진: 3F80_0000 */
  function bitsToHexGrouped(bits, f, sep) {
    return bitsToHex(bits, f).replace(/(.{4})(?=.)/g, '$1' + (sep === undefined ? '_' : sep));
  }
  function bitsToBinary(bits, f) {
    f = fmtOf(f);
    return (bits & mask(f.bits)).toString(2).padStart(f.bits, '0');
  }

  /**
   * 왕복 가능한 가장 짧은 10진 표기.
   * float64는 JS의 Number→String(최단 왕복)을 쓰고,
   * float32는 유효숫자 1~9자리 중 다시 파싱했을 때 같은 비트가 되는 가장 짧은 것을 찾는다.
   */
  function shortestDecimal(bits, f) {
    f = fmtOf(f);
    const p = decompose(bits, f);
    if (p.kind === 'nan') return p.sign ? '-NaN' : 'NaN';
    if (p.kind === 'infinity') return p.sign ? '-Infinity' : 'Infinity';
    if (p.kind === 'zero') return p.sign ? '-0' : '0';
    const x = bitsToNumber(bits, f);
    if (f.bits === 64) return String(x);
    for (let k = 1; k <= 9; k++) {
      const s = String(Number(x.toPrecision(k)));
      const back = parseDecimal(s, f);
      if (back.ok && back.bits === bits) return s;
    }
    return String(x); // 이론상 도달하지 않음 (float32는 9자리면 충분)
  }

  // ───────────────────────── 계산식 분해 ─────────────────────────
  /** (-1)^s × 1.m × 2^(e-bias) 를 숫자로 풀기 위한 재료 */
  function formulaParts(bits, f) {
    f = fmtOf(f);
    const p = decompose(bits, f);
    const out = {
      kind: p.kind, sign: p.sign, expRaw: p.expRaw, bias: f.bias,
      mantBin: p.mantissa.toString(2).padStart(f.manBits, '0'),
      mantHex: p.mantissa.toString(16).toUpperCase(),
      value: exactDecimal(bits, f),
    };
    if (p.kind === 'normal') {
      out.implicit = 1;
      out.expUsed = p.expRaw;
      out.expUnbiased = p.expRaw - f.bias;
      out.significand = scaledToDecimal((1n << BigInt(f.manBits)) | p.mantissa, -f.manBits);
    } else if (p.kind === 'subnormal' || p.kind === 'zero') {
      out.implicit = 0;
      out.expUsed = 1; // 비정규수는 지수 필드 0이지만 실제 지수는 1−bias
      out.expUnbiased = 1 - f.bias;
      out.significand = scaledToDecimal(p.mantissa, -f.manBits);
    } else if (p.kind === 'nan') {
      out.quiet = p.quiet;
      out.payload = p.payload;
    }
    return out;
  }

  // ───────────────────────── 정밀도 변환 ─────────────────────────
  /** float32 ↔ float64 변환. NaN은 비트로 직접 옮긴다(페이로드 상위 비트 유지, quiet 설정). */
  function convertBits(bits, from, to) {
    from = fmtOf(from); to = fmtOf(to);
    if (from === to) return bits;
    const p = decompose(bits, from);
    if (p.kind === 'nan') {
      const shift = BigInt(Math.abs(to.manBits - from.manBits));
      const mant = to.manBits > from.manBits ? p.mantissa << shift : p.mantissa >> shift;
      return quietNaN(compose(p.sign, Number(mask(to.expBits)), mant, to), to);
    }
    const x = bitsToNumber(bits, from);
    return numberToBits(to.bits === 32 ? Math.fround(x) : x, to);
  }

  // ───────────────────────── 산술 ─────────────────────────
  const OPS = {
    '+': { fn: (x, y) => x + y, rat: ratAdd },
    '-': { fn: (x, y) => x - y, rat: ratSub },
    '*': { fn: (x, y) => x * y, rat: ratMul },
    '/': { fn: (x, y) => x / y, rat: ratDiv },
  };

  /**
   * a op b 를 형식 f로 계산.
   * float32: 두 float32 값을 double로 계산한 뒤 Math.fround. (+ − × ÷ 는 double 정밀도가
   * 2p+2 비트 이상이므로 이중 반올림 문제가 생기지 않는다.)
   *
   * @param aIntended,bIntended 선택. 사용자가 10진으로 입력한 "의도된" 정확값(유리수).
   * @returns {{
   *   bits, kind, note?:string,
   *   exactStored:({n,d}|null), errorStored:({n,d}|null),      // 저장된 피연산자 기준
   *   exactIntended:({n,d}|null), errorIntended:({n,d}|null),  // 입력한 10진 값 기준
   *   ulp:({n,d}|null)
   * }}
   */
  function compute(aBits, bBits, op, f, aIntended, bIntended) {
    f = fmtOf(f);
    const o = OPS[op];
    if (!o) throw new Error('알 수 없는 연산자: ' + op);
    const pa = decompose(aBits, f), pb = decompose(bBits, f);
    const res = { exactStored: null, errorStored: null, exactIntended: null, errorIntended: null, ulp: null };

    // NaN 전파: Number를 거치면 페이로드가 사라질 수 있으므로 비트로 직접 처리
    if (pa.kind === 'nan' || pb.kind === 'nan') {
      res.bits = quietNaN(pa.kind === 'nan' ? aBits : bBits, f);
      res.kind = 'nan';
      res.note = 'NaN 피연산자 → NaN 전파 (첫 NaN의 부호·페이로드 유지, quiet 비트 설정)';
      return res;
    }

    const x = bitsToNumber(aBits, f), y = bitsToNumber(bBits, f);
    let r = o.fn(x, y);
    if (f.bits === 32) r = Math.fround(r);
    if (Number.isNaN(r)) {
      res.bits = canonicalNaN(f, 0);
      res.kind = 'nan';
      res.note = '무효 연산(invalid operation) → 기본 quiet NaN';
      return res;
    }
    res.bits = numberToBits(r, f);
    res.kind = decompose(res.bits, f).kind;

    const finiteOperands = pa.kind !== 'infinity' && pb.kind !== 'infinity';
    if (!finiteOperands) {
      res.note = '무한대 피연산자: 수학적 정확값(실수)이 정의되지 않아 오차를 계산하지 않습니다.';
      return res;
    }
    const ra = toRational(aBits, f), rb = toRational(bBits, f);
    if (op === '/' && ratIsZero(rb)) {
      res.note = '0으로 나누기 → ±Infinity (division by zero). 정확값이 정의되지 않습니다.';
      return res;
    }
    res.exactStored = o.rat(ra, rb);
    if (aIntended && bIntended && !(op === '/' && ratIsZero(bIntended))) {
      res.exactIntended = o.rat(aIntended, bIntended);
    }
    if (res.kind === 'infinity') {
      res.note = '오버플로: 정확값은 유한하지만 형식의 최대값을 넘어 ±Infinity로 반올림되었습니다.';
      return res;
    }
    const rr = toRational(res.bits, f);
    res.errorStored = ratSub(rr, res.exactStored);
    if (res.exactIntended) res.errorIntended = ratSub(rr, res.exactIntended);
    const s = toScaled(res.bits, f);
    // 결과 위치에서의 ULP (정규수: 2^(e-bias-m), 비정규수/0: 2^(1-bias-m))
    res.ulp = s.E >= 0 ? rat(1n << BigInt(s.E)) : rat(1n, 1n << BigInt(-s.E));
    if (res.kind === 'zero' && !ratIsZero(res.exactStored)) res.note = '언더플로: 0으로 반올림되었습니다.';
    else if (res.kind === 'subnormal') res.note = '결과가 비정규수 범위입니다 (점진적 언더플로).';
    return res;
  }

  // ───────────────────────── 정수 비트 패턴 / 바이트 순서 ─────────────────────────
  /** n비트 정수 범위. signedness: 'signed' | 'unsigned' | 생략(둘 다 허용: −2^(n−1) … 2^n−1) */
  function intRange(f, signedness) {
    f = fmtOf(f);
    const n = BigInt(f.bits);
    if (signedness === 'signed') return { min: -(1n << (n - 1n)), max: (1n << (n - 1n)) - 1n };
    if (signedness === 'unsigned') return { min: 0n, max: (1n << n) - 1n };
    return { min: -(1n << (n - 1n)), max: (1n << n) - 1n };
  }

  /**
   * 10진 정수를 비트 패턴으로 파싱 (예: 1159220176 → 0x45184BD0). 음수는 2의 보수.
   * signedness: 'signed'(int32/int64) | 'unsigned'(uint32/uint64) | 생략(둘 다 허용)
   */
  function parseIntegerBits(str, f, signedness) {
    f = fmtOf(f);
    const t = String(str).replace(/[\s_,]/g, '');
    if (t === '') return { ok: false, error: '값을 입력하세요.' };
    if (!/^[+-]?\d+$/.test(t)) return { ok: false, error: '10진 정수만 입력하세요 (예: 1159220176). 소수점·지수는 쓸 수 없습니다.' };
    let v = BigInt(t);
    const { min, max } = intRange(f, signedness);
    if (v > max || v < min) {
      const name = signedness === 'signed' ? `Signed int${f.bits}` : signedness === 'unsigned' ? `Unsigned uint${f.bits}` : `${f.name}(${f.bits}비트)`;
      return { ok: false, error: `${name} 범위를 벗어났습니다: ${min} ~ ${max}` };
    }
    if (v < 0n) v += 1n << BigInt(f.bits); // 2의 보수
    return { ok: true, bits: v };
  }

  /** 16진 비트 패턴 (짧으면 앞을 0으로 채움). 0x, 공백, 언더스코어 허용 */
  function parseHexLoose(str, f) {
    f = fmtOf(f);
    let t = String(str).replace(/[\s_]/g, '');
    if (/^0x/i.test(t)) t = t.slice(2);
    if (t === '') return { ok: false, error: '16진 값을 입력하세요.' };
    const bad = t.match(/[^0-9a-f]/i);
    if (bad) return { ok: false, error: `16진수가 아닌 문자가 있습니다: "${bad[0]}"` };
    if (t.length > f.hexDigits) return { ok: false, error: `${f.name}는 16진 최대 ${f.hexDigits}자리입니다 (현재 ${t.length}자리).` };
    return { ok: true, bits: BigInt('0x' + t) };
  }

  /**
   * 일반적인 계산기 표기: 값을 double(Number)로 바꿔 JS 최단 표기로 출력.
   * float32도 double로 넓혀 출력하므로 0x45184BD0 → "2436.73828125", 0x3DCCCCCD → "0.10000000149011612".
   */
  function displayString(bits, f) {
    f = fmtOf(f);
    const p = decompose(bits, f);
    if (p.kind === 'nan') return 'NaN';
    if (p.kind === 'zero') return p.sign ? '-0' : '0';
    return String(bitsToNumber(bits, f));
  }

  /** 비트 패턴을 부호 없는 정수로: 0xFFFFFFFF → "4294967295" */
  function bitsToUnsignedString(bits, f) {
    f = fmtOf(f);
    return (bits & mask(f.bits)).toString();
  }

  /** 비트 패턴을 부호 있는 정수(2의 보수)로: 0xF03D303D303D303D → "-1135698491667042243" */
  function bitsToSignedString(bits, f) {
    f = fmtOf(f);
    const top = 1n << BigInt(f.bits - 1);
    return (bits & top ? bits - (top << 1n) : bits).toString();
  }

  // ───── 입력 길이 기준 정수 해석 (Signed / Unsigned) ─────
  const INT_WIDTHS = [8, 16, 32, 64];

  /**
   * 입력한 텍스트가 뜻하는 정수 비트 폭.
   *  16진: 자릿수로 정한다 (2자리 → 8, 4자리 → 16, 8자리 → 32, 16자리 → 64비트; 사이 값은 올림)
   *  10진: 값이 Signed 또는 Unsigned 범위에 들어가는 가장 작은 폭 (-4035 → 16, 61501 → 16, 70000 → 32)
   * 해석할 수 없으면 null.
   */
  function intWidthOf(str, mode) {
    if (mode === 'hex') {
      let t = String(str).replace(/[\s_]/g, '');
      if (/^0x/i.test(t)) t = t.slice(2);
      if (!/^[0-9a-f]+$/i.test(t) || t.length > 16) return null;
      return INT_WIDTHS.find((w) => t.length * 4 <= w);
    }
    const t = String(str).replace(/[\s_,]/g, '');
    if (!/^[+-]?\d+$/.test(t)) return null;
    const v = BigInt(t);
    const w = INT_WIDTHS.find((n) => v >= -(1n << BigInt(n - 1)) && v <= (1n << BigInt(n)) - 1n);
    return w === undefined ? null : w;
  }

  /** 비트 패턴의 하위 width비트를 부호 없는 정수로 */
  function unsignedAt(bits, width) {
    return bits & mask(width);
  }
  /** 비트 패턴의 하위 width비트를 부호 있는 정수(2의 보수)로: F03D, 16 → -4035 */
  function signedAt(bits, width) {
    const u = bits & mask(width);
    const top = 1n << BigInt(width - 1);
    return u & top ? u - (top << 1n) : u;
  }

  /** 자동 정밀도: 16진 9자리 이상 또는 32비트 정수 범위를 넘는 10진이면 float64 */
  function autoFormat(str, mode, signedness) {
    if (mode === 'hex') {
      let t = String(str).replace(/[\s_]/g, '');
      if (/^0x/i.test(t)) t = t.slice(2);
      return t.length > 8 ? FORMATS.float64 : FORMATS.float32;
    }
    const t = String(str).replace(/[\s_,]/g, '');
    if (!/^[+-]?\d+$/.test(t)) return FORMATS.float32;
    const v = BigInt(t);
    const { min, max } = intRange(FORMATS.float32, signedness);
    // 32비트 범위를 넘으면 64비트 (음수 Unsigned처럼 어디에도 맞지 않으면 32비트로 두어 오류를 보여준다)
    if (v >= min && v <= max) return FORMATS.float32;
    const r64 = intRange(FORMATS.float64, signedness);
    return v >= r64.min && v <= r64.max ? FORMATS.float64 : FORMATS.float32;
  }

  const BYTE_ORDERS = [
    { id: 'ABCD', label: 'ABCD (그대로)' },
    { id: 'CDAB', label: 'CDAB (워드 교환)' },
    { id: 'BADC', label: 'BADC (바이트 교환)' },
    { id: 'DCBA', label: 'DCBA (리틀 엔디언)' },
  ];

  /**
   * 바이트 순서 재배열. 입력이 장비(PLC/Modbus 등)의 레지스터 순서일 때 IEEE-754 순서로 되돌린다.
   *  ABCD: 그대로 / CDAB: 16비트 워드 순서 반전 / BADC: 워드 안의 두 바이트 교환 / DCBA: 바이트 전체 반전
   * float64에서도 같은 규칙(16비트 워드 단위)으로 적용된다.
   */
  function reorderBytes(bits, f, order) {
    f = fmtOf(f);
    const n = f.bits / 8;
    const bytes = [];
    for (let i = n - 1; i >= 0; i--) bytes.push(Number((bits >> BigInt(i * 8)) & 0xFFn));
    let out;
    switch (order) {
      case 'ABCD': case undefined: out = bytes; break;
      case 'DCBA': out = bytes.slice().reverse(); break;
      case 'CDAB': {
        out = [];
        for (let w = n / 2 - 1; w >= 0; w--) out.push(bytes[2 * w], bytes[2 * w + 1]);
        break;
      }
      case 'BADC': {
        out = [];
        for (let w = 0; w < n / 2; w++) out.push(bytes[2 * w + 1], bytes[2 * w]);
        break;
      }
      default: throw new Error('알 수 없는 바이트 순서: ' + order);
    }
    return out.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
  }

  return {
    FORMATS, SPECIALS, OPS: Object.keys(OPS), BYTE_ORDERS,
    parseIntegerBits, parseHexLoose, reorderBytes, displayString, bitsToSignedString, bitsToUnsignedString, autoFormat, intRange, intWidthOf, signedAt, unsignedAt,
    numberToBits, bitsToNumber, decompose, compose, toScaled, toRational,
    exactDecimal, scaledToDecimal, shortestDecimal,
    parseHex, parseDecimal, parseDecimalExact,
    bitsToHex, bitsToHexGrouped, bitsToBinary,
    roundRationalToBits, convertBits, specialBits, canonicalNaN, quietNaN,
    formulaParts, compute,
    rat, ratAdd, ratSub, ratMul, ratDiv, rationalToDecimal, rationalToSci, powerOfTwoExponent,
  };
});
