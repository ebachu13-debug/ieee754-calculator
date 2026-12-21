/*
 * tests.js — ieee754.js 단위 테스트
 *  - Node:    node tests.js
 *  - 브라우저: tests.html 열기 (또는 콘솔에서 IEEE754Tests.run())
 */
(function (root) {
  'use strict';
  const isNode = typeof module === 'object' && module.exports && typeof require === 'function';
  const I = isNode ? require('./ieee754.js') : root.IEEE754;

  const tests = [];
  const test = (group, name, fn) => tests.push({ group, name, fn });

  // ───── 단언 ─────
  const show = (v) => (typeof v === 'bigint' ? '0x' + v.toString(16).toUpperCase() + 'n' : Object.is(v, -0) ? '-0' : JSON.stringify(v));
  function eq(actual, expected, msg) {
    if (!Object.is(actual, expected)) throw new Error(`${msg ? msg + ': ' : ''}기대값 ${show(expected)}, 실제값 ${show(actual)}`);
  }
  function ok(cond, msg) { if (!cond) throw new Error(msg || '조건 불만족'); }
  function hex(str, f) {
    const r = I.parseHex(str, f);
    if (!r.ok) throw new Error(`parseHex("${str}") 실패: ${r.error}`);
    return r.bits;
  }
  function dec(str, f) {
    const r = I.parseDecimal(str, f);
    if (!r.ok) throw new Error(`parseDecimal("${str}") 실패: ${r.error}`);
    return r.bits;
  }
  // 결정적 의사난수 (xorshift32)
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  }
  const F32 = 'float32', F64 = 'float64';

  // ═════════════ 1단계: 비트 변환 / 정확값 ═════════════
  test('비트 변환', '0x40490FDB (float32) ≈ 3.14159', () => {
    const b = hex('0x40490FDB', F32);
    eq(b, 0x40490FDBn);
    ok(Math.abs(I.bitsToNumber(b, F32) - 3.14159265) < 1e-6, '값이 π 근처가 아님');
    eq(I.exactDecimal(b, F32), '3.1415927410125732421875');
    eq(I.shortestDecimal(b, F32), '3.1415927');
    const p = I.formulaParts(b, F32);
    eq(p.kind, 'normal'); eq(p.sign, 0); eq(p.expRaw, 128); eq(p.expUnbiased, 1); eq(p.implicit, 1);
    eq(p.significand, '1.57079637050628662109375');
    eq(dec('3.1415927', F32), b, '10진 → 비트');
  });

  test('비트 변환', '0x3F800000 (float32) = 1.0', () => {
    const b = hex('3F800000', F32);
    eq(I.bitsToNumber(b, F32), 1);
    eq(I.exactDecimal(b, F32), '1');
    eq(I.shortestDecimal(b, F32), '1');
    eq(dec('1', F32), 0x3F800000n);
    eq(dec('1.0', F32), 0x3F800000n);
    const p = I.formulaParts(b, F32);
    eq(p.expRaw, 127); eq(p.expUnbiased, 0); eq(p.significand, '1');
  });

  test('비트 변환', '16진 입력: 0x 접두사·공백·언더스코어·소문자 허용', () => {
    for (const s of ['0x40490FDB', '40490fdb', '0X4049_0FDB', ' 40 49 0f db ', '0x 4049 0FDB', '4049_0fdb']) {
      eq(hex(s, F32), 0x40490FDBn, s);
    }
    eq(hex('0x3FB9_9999_9999_999A', F64), 0x3FB999999999999An);
  });

  test('비트 변환', '0.1의 정확한 저장값 (float32 / float64)', () => {
    const b32 = dec('0.1', F32);
    eq(b32, 0x3DCCCCCDn);
    eq(I.exactDecimal(b32, F32), '0.100000001490116119384765625');
    const b64 = dec('0.1', F64);
    eq(b64, 0x3FB999999999999An);
    eq(I.exactDecimal(b64, F64), '0.1000000000000000055511151231257827021181583404541015625');
    eq(I.shortestDecimal(b64, F64), '0.1');
  });

  test('비트 변환', '64비트 패턴은 BigInt로 파싱되어 손실 없음', () => {
    // 2^53을 넘는 비트 패턴: Number로 파싱하면 하위 비트가 깨진다
    const b = hex('0x7FEFFFFFFFFFFFFF', F64);
    eq(b, 0x7FEFFFFFFFFFFFFFn);
    eq(I.bitsToHex(b, F64), '7FEFFFFFFFFFFFFF');
    eq(I.bitsToNumber(b, F64), Number.MAX_VALUE);
    eq(I.bitsToHex(hex('0000000000000001', F64), F64), '0000000000000001');
    eq(I.bitsToHex(hex('FFFFFFFFFFFFFFFF', F64), F64), 'FFFFFFFFFFFFFFFF');
  });

  test('비정규수', 'float32 최소 비정규수 0x00000001 = 2^-149', () => {
    const b = hex('00000001', F32);
    eq(I.bitsToNumber(b, F32), 2 ** -149);
    const p = I.formulaParts(b, F32);
    eq(p.kind, 'subnormal'); eq(p.implicit, 0); eq(p.expUnbiased, -126);
    // 독립 계산: 2^-149 = 5^149 / 10^149
    const digits = (5n ** 149n).toString();
    eq(I.exactDecimal(b, F32), '0.' + '0'.repeat(149 - digits.length) + digits);
    ok(I.exactDecimal(b, F32).startsWith('0.00000000000000000000000000000000000000000000140129846432481707'));
    eq(dec('1e-45', F32), 1n, '1e-45 → 최소 비정규수로 반올림');
    eq(dec('7e-46', F32), 0n, '7e-46 (절반 미만) → 0');
    eq(dec('8e-46', F32), 1n, '8e-46 (절반 초과) → 최소 비정규수');
  });

  test('비정규수', 'float32 최대 비정규수 0x007FFFFF', () => {
    const b = hex('007FFFFF', F32);
    eq(I.decompose(b, F32).kind, 'subnormal');
    eq(I.bitsToNumber(b, F32), (2 ** 23 - 1) * 2 ** -149);
    eq(I.formulaParts(b, F32).significand, '0.99999988079071044921875');
  });

  test('비정규수', 'float64 비정규수 경계', () => {
    eq(dec('5e-324', F64), 1n);
    eq(dec('4.9406564584124654e-324', F64), 1n);
    eq(dec('2e-324', F64), 0n);
    eq(dec('3e-324', F64), 1n);
    eq(I.bitsToNumber(1n, F64), Number.MIN_VALUE);
    eq(I.decompose(0x000FFFFFFFFFFFFFn, F64).kind, 'subnormal');
    eq(I.decompose(0x0010000000000000n, F64).kind, 'normal');
    ok(I.exactDecimal(1n, F64).length > 750, '최소 비정규수의 정확한 10진 표현은 750자리 이상');
  });

  test('±0', '+0 / −0 구분', () => {
    eq(dec('0', F32), 0n);
    eq(dec('-0', F32), 0x80000000n);
    eq(dec('-0.0e5', F64), 0x8000000000000000n);
    const nz = hex('80000000', F32);
    ok(Object.is(I.bitsToNumber(nz, F32), -0), '-0 이어야 함');
    eq(I.shortestDecimal(nz, F32), '-0');
    eq(I.exactDecimal(nz, F32), '-0');
    eq(I.decompose(nz, F32).kind, 'zero');
    eq(I.numberToBits(-0, F64), 0x8000000000000000n);
    eq(dec('-1e-50', F32), 0x80000000n, '음수 언더플로 → −0');
  });

  test('Infinity', '±Infinity 파싱과 오버플로', () => {
    eq(dec('Infinity', F32), 0x7F800000n);
    eq(dec('-inf', F32), 0xFF800000n);
    eq(dec('1e39', F32), 0x7F800000n);
    eq(dec('3.4028235e38', F32), 0x7F7FFFFFn);
    eq(dec('3.403e38', F32), 0x7F800000n);
    eq(dec('1.7976931348623157e308', F64), 0x7FEFFFFFFFFFFFFFn);
    eq(dec('1e309', F64), 0x7FF0000000000000n);
    eq(dec('-1e99999', F64), 0xFFF0000000000000n);
    eq(I.decompose(0x7FF0000000000000n, F64).kind, 'infinity');
    eq(I.shortestDecimal(0xFF800000n, F32), '-Infinity');
    eq(I.exactDecimal(0x7F800000n, F32), 'Infinity');
  });

  test('NaN', 'NaN 파싱과 분류', () => {
    eq(dec('NaN', F32), 0x7FC00000n);
    eq(dec('nan', F64), 0x7FF8000000000000n);
    eq(dec('-NaN', F32), 0xFFC00000n);
    const q = I.decompose(0x7FC00000n, F32);
    eq(q.kind, 'nan'); eq(q.quiet, true);
    const s = I.decompose(0x7FA00000n, F32);
    eq(s.kind, 'nan'); eq(s.quiet, false); eq(s.payload, 0x200000n);
    ok(Number.isNaN(I.bitsToNumber(0x7FA00000n, F32)));
    eq(I.shortestDecimal(0x7FC00000n, F32), 'NaN');
    eq(I.exactDecimal(0xFFF8000000000001n, F64), 'NaN');
  });

  test('NaN', 'NaN 페이로드는 비트로 보존 (Number 정규화 우회)', () => {
    // signaling NaN과 임의 페이로드가 16진 왕복에서 그대로 유지되어야 한다
    for (const h of ['7FA00000', '7F800001', 'FFFFFFFF', '7FC12345']) {
      eq(I.bitsToHex(hex(h, F32), F32), h);
    }
    for (const h of ['7FF0000000000001', 'FFF4000000000000', '7FFFFFFFFFFFFFFF']) {
      eq(I.bitsToHex(hex(h, F64), F64), h);
    }
    // 정밀도 변환에서도 페이로드 상위 비트 유지
    eq(I.convertBits(0x7FC00001n, F32, F64), 0x7FF8000020000000n);
    eq(I.convertBits(0x7FF8000020000000n, F64, F32), 0x7FC00001n);
    eq(I.convertBits(0xFFA00000n, F32, F64), 0xFFFC000000000000n, 'sNaN → quiet NaN, 부호 유지');
  });

  test('왕복 변환', '10진 → 16진 → 10진 일치 (대표값)', () => {
    const cases = ['0.1', '-3.5', '1e-7', '3.1415927', '0.3', '100', '-0', '65504', '1.5e-40', '123456.79', '3.4028235e+38', '1.1754944e-38'];
    for (const s of cases) {
      const b = dec(s, F32);
      const h = I.bitsToHex(b, F32);
      const b2 = hex('0x' + h, F32);
      eq(b2, b, s + ' 16진 왕복');
      eq(I.shortestDecimal(b2, F32), s.replace(/^\+/, ''), s + ' 10진 복원');
    }
    for (const s of ['0.1', '-3.5', '1e-7', '0.30000000000000004', '5e-324', '1.7976931348623157e+308', '123.456']) {
      const b = dec(s, F64);
      const b2 = hex(I.bitsToHex(b, F64), F64);
      eq(b2, b);
      eq(I.shortestDecimal(b2, F64), s);
    }
  });

  test('왕복 변환', '무작위 비트 패턴 4000개: 비트 → 최단 10진 → 비트', () => {
    const next = rng(12345);
    for (let i = 0; i < 2000; i++) {
      const b = BigInt(next());
      if (I.decompose(b, F32).kind === 'nan') continue;
      eq(dec(I.shortestDecimal(b, F32), F32), b, 'float32 ' + I.bitsToHex(b, F32));
      eq(hex(I.bitsToHex(b, F32), F32), b);
    }
    for (let i = 0; i < 2000; i++) {
      const b = (BigInt(next()) << 32n) | BigInt(next());
      if (I.decompose(b, F64).kind === 'nan') continue;
      eq(dec(I.shortestDecimal(b, F64), F64), b, 'float64 ' + I.bitsToHex(b, F64));
      eq(hex(I.bitsToHex(b, F64), F64), b);
    }
  });

  test('왕복 변환', 'BigInt 10진 파싱 = Number()/Math.fround 교차 검증', () => {
    const next = rng(777);
    for (let i = 0; i < 2000; i++) {
      const mant = String(next() % 100000000) + '.' + String(next() % 10000);
      const e = (next() % 80) - 40;
      const s = (next() & 1 ? '-' : '') + mant + 'e' + e;
      eq(dec(s, F64), I.numberToBits(Number(s), F64), s + ' (float64)');
      eq(dec(s, F32), I.numberToBits(Math.fround(Number(s)), F32), s + ' (float32)');
    }
  });

  test('왕복 변환', 'float32 10진 파싱은 이중 반올림을 피한다', () => {
    // 1 + 2^-24 + 2^-60: float32 중간점(1+2^-24)보다 아주 조금 크다 → 정답은 1+2^-23 (0x3F800001)
    // Number()가 먼저 1+2^-24로 반올림하면, Math.fround는 짝수 쪽인 1.0으로 간다 (오답)
    const r = I.ratAdd(I.ratAdd(I.rat(1n), I.rat(1n, 1n << 24n)), I.rat(1n, 1n << 60n));
    const s = I.rationalToDecimal(r).text;
    eq(I.numberToBits(Math.fround(Number(s)), F32), 0x3F800000n, 'Math.fround 경로(이중 반올림)');
    eq(dec(s, F32), 0x3F800001n, 'BigInt 정확 반올림');
  });

  test('잘못된 입력', '잘못된 16진 입력은 오류', () => {
    const bad32 = ['', '0x', 'xyz', '0xZZZZZZZZ', '3F80000', '3F8000000', '12g45678', '0x3F80-0000', '3F80.0000', '0x0x3F800000'];
    for (const s of bad32) {
      const r = I.parseHex(s, F32);
      eq(r.ok, false, JSON.stringify(s));
      ok(typeof r.error === 'string' && r.error.length > 0, '오류 메시지 필요');
    }
    eq(I.parseHex('3F800000', F64).ok, false, 'float64에 8자리');
    ok(/16자리/.test(I.parseHex('3F800000', F64).error), '자릿수 안내');
    ok(/"g"/.test(I.parseHex('12g45678', F32).error), '잘못된 문자 안내');
  });

  test('잘못된 입력', '잘못된 10진 입력은 오류', () => {
    for (const s of ['', '   ', 'abc', '1e', '--1', '1.2.3', '0x10', '.', 'e5', '1,5', 'Infinit']) {
      eq(I.parseDecimal(s, F32).ok, false, JSON.stringify(s));
    }
    for (const s of ['.5', '5.', '+2', '1E10', '1_000.5', ' 42 ']) {
      eq(I.parseDecimal(s, F64).ok, true, JSON.stringify(s));
    }
  });

  test('유리수 출력', '정확한/근사 10진 표기', () => {
    eq(I.rationalToDecimal(I.rat(1n, 8n)).text, '0.125');
    eq(I.rationalToDecimal(I.rat(-3n, 40n)).text, '-0.075');
    const third = I.rationalToDecimal(I.rat(1n, 3n), 10);
    eq(third.exact, false); eq(third.text, '0.3333333333…');
    eq(I.rationalToSci(I.rat(1n, 3n), 5), '3.3333e-1');
    eq(I.rationalToSci(I.rat(12345n), 3), '1.23e+4');
    eq(I.rationalToSci(I.rat(-999999n, 1000000n), 3), '-1e+0');
    eq(I.powerOfTwoExponent(I.rat(1n, 1n << 55n)), -55);
    eq(I.powerOfTwoExponent(I.rat(-8n)), 3);
    eq(I.powerOfTwoExponent(I.rat(3n, 8n)), null);
  });

  test('정밀도 변환', 'float64 ↔ float32', () => {
    eq(I.convertBits(0x3FB999999999999An, F64, F32), 0x3DCCCCCDn);
    eq(I.exactDecimal(I.convertBits(0x3DCCCCCDn, F32, F64), F64), '0.100000001490116119384765625');
    eq(I.convertBits(0x7FEFFFFFFFFFFFFFn, F64, F32), 0x7F800000n, '범위 초과 → Infinity');
    eq(I.convertBits(0x8000000000000000n, F64, F32), 0x80000000n);
  });

  // ═════════════ 3단계: 연산 ═════════════
  const R = (s) => I.parseDecimal(s, F64).rational; // 10진 문자열 → 정확한 유리수

  test('연산', '0.1 + 0.2 (float64) = 0.30000000000000004', () => {
    const a = I.parseDecimal('0.1', F64), b = I.parseDecimal('0.2', F64);
    const r = I.compute(a.bits, b.bits, '+', F64, a.rational, b.rational);
    eq(r.bits, 0x3FD3333333333334n);
    eq(I.shortestDecimal(r.bits, F64), '0.30000000000000004');
    ok(r.bits !== dec('0.3', F64), '0.3과 다른 비트');
    eq(I.exactDecimal(r.bits, F64), '0.3000000000000000444089209850062616169452667236328125');
    // 입력한 10진값(0.1 + 0.2 = 0.3) 기준 오차
    eq(I.rationalToDecimal(r.exactIntended).text, '0.3');
    eq(I.rationalToDecimal(r.errorIntended).text, '0.0000000000000000444089209850062616169452667236328125');
    eq(I.rationalToSci(r.errorIntended), '4.4408920985006262e-17');
    // 저장된 피연산자 기준 (이 덧셈 자체의 반올림 오차) = 2^-55 = 0.5 ULP
    eq(I.rationalToDecimal(r.exactStored).text, '0.3000000000000000166533453693773481063544750213623046875');
    eq(I.powerOfTwoExponent(r.errorStored), -55);
    eq(r.errorStored.n > 0n, true);
    eq(I.rationalToDecimal(I.ratDiv(r.errorStored, r.ulp)).text, '0.5');
  });

  test('연산', '0.1 + 0.2 (float32) = 0.3 (float32에서는 같아진다)', () => {
    const a = I.parseDecimal('0.1', F32), b = I.parseDecimal('0.2', F32);
    const r = I.compute(a.bits, b.bits, '+', F32, a.rational, b.rational);
    eq(r.bits, dec('0.3', F32));
    eq(I.shortestDecimal(r.bits, F32), '0.3');
    eq(I.rationalToDecimal(r.errorIntended).text, '0.000000011920928955078125');
  });

  test('연산', '+ − × ÷ 기본 결과와 Math.fround 일치', () => {
    const next = rng(99);
    for (let i = 0; i < 500; i++) {
      const a = BigInt(next()), b = BigInt(next());
      if (I.decompose(a, F32).kind === 'nan' || I.decompose(b, F32).kind === 'nan') continue;
      const x = I.bitsToNumber(a, F32), y = I.bitsToNumber(b, F32);
      for (const [op, v] of [['+', x + y], ['-', x - y], ['*', x * y], ['/', x / y]]) {
        const r = I.compute(a, b, op, F32);
        const want = Math.fround(v);
        if (Number.isNaN(want)) eq(r.kind, 'nan');
        else eq(r.bits, I.numberToBits(want, F32), `${x} ${op} ${y}`);
        // 오차 정의 확인: 결과 = 정확값 + 오차, |오차| ≤ 0.5 ULP
        if (r.errorStored) {
          const half = I.ratDiv(r.ulp, I.rat(2n));
          ok(I.ratSub(half, I.rat(r.errorStored.n < 0n ? -r.errorStored.n : r.errorStored.n, r.errorStored.d)).n >= 0n, '|오차| ≤ 0.5 ULP');
        }
      }
    }
  });

  test('연산', '정확히 표현되는 연산은 오차 0', () => {
    const r = I.compute(dec('3', F64), dec('0.5', F64), '*', F64, R('3'), R('0.5'));
    eq(I.shortestDecimal(r.bits, F64), '1.5');
    eq(r.errorStored.n, 0n);
    eq(r.errorIntended.n, 0n);
  });

  test('연산', '1 / 3: 정확값이 무한소수 → 근사 표기', () => {
    const r = I.compute(dec('1', F64), dec('3', F64), '/', F64, R('1'), R('3'));
    eq(I.shortestDecimal(r.bits, F64), '0.3333333333333333');
    const e = I.rationalToDecimal(r.errorStored);
    eq(e.exact, false);
    ok(e.text.startsWith('-0.0000000000000000185037170770859'), e.text);
  });

  test('연산', '큰 수 흡수: 16777216 + 1 (float32) = 16777216', () => {
    const r = I.compute(dec('16777216', F32), dec('1', F32), '+', F32);
    eq(I.shortestDecimal(r.bits, F32), '16777216');
    eq(I.rationalToDecimal(r.errorStored).text, '-1');
  });

  test('연산', '±0 부호 규칙', () => {
    eq(I.compute(0x80000000n, 0x80000000n, '+', F32).bits, 0x80000000n, '−0 + −0 = −0');
    eq(I.compute(0n, 0x80000000n, '+', F32).bits, 0n, '+0 + −0 = +0');
    eq(I.compute(dec('0.5', F32), dec('0.5', F32), '-', F32).bits, 0n, 'x − x = +0');
    eq(I.compute(dec('-2', F32), 0n, '*', F32).bits, 0x80000000n, '−2 × +0 = −0');
  });

  test('연산', '0으로 나누기와 무한대', () => {
    let r = I.compute(dec('1', F32), 0n, '/', F32);
    eq(r.bits, 0x7F800000n); ok(/0으로 나누기/.test(r.note)); eq(r.exactStored, null);
    eq(I.compute(dec('1', F32), 0x80000000n, '/', F32).bits, 0xFF800000n, '1 / −0 = −∞');
    eq(I.compute(dec('-1', F64), 0n, '/', F64).bits, 0xFFF0000000000000n);
    r = I.compute(0n, 0n, '/', F32);
    eq(r.bits, 0x7FC00000n, '0/0 = NaN'); ok(/무효/.test(r.note));
    r = I.compute(0x7F800000n, 0x7F800000n, '-', F32);
    eq(r.kind, 'nan', '∞ − ∞ = NaN');
    r = I.compute(0x7F800000n, dec('1', F32), '+', F32);
    eq(r.bits, 0x7F800000n); eq(r.errorStored, null);
    eq(I.compute(0x7F800000n, 0n, '*', F32).kind, 'nan', '∞ × 0 = NaN');
  });

  test('연산', '오버플로: 정확값은 유한, 결과는 ∞', () => {
    const max = I.specialBits('maxNormal', F32);
    const r = I.compute(max, dec('2', F32), '*', F32);
    eq(r.bits, 0x7F800000n);
    ok(/오버플로/.test(r.note));
    ok(r.exactStored !== null, '정확값은 존재');
    eq(r.errorStored, null);
    eq(I.compute(dec('1e308', F64), dec('1e308', F64), '+', F64).bits, 0x7FF0000000000000n);
  });

  test('연산', '비정규수 연산과 언더플로', () => {
    const minSub = I.specialBits('minSubnormal', F32), maxSub = I.specialBits('maxSubnormal', F32);
    const minNorm = I.specialBits('minNormal', F32);
    eq(I.compute(minNorm, maxSub, '-', F32).bits, minSub, '최소 정규수 − 최대 비정규수 = 최소 비정규수');
    eq(I.compute(maxSub, minSub, '+', F32).bits, minNorm, '최대 비정규수 + 최소 비정규수 = 최소 정규수');
    const r = I.compute(minSub, dec('2', F32), '/', F32);
    eq(r.bits, 0n, '최소 비정규수 / 2 → 0 (짝수 쪽으로 반올림)');
    ok(/언더플로/.test(r.note));
    eq(I.powerOfTwoExponent(r.errorStored), -150);
    eq(r.errorStored.n < 0n, true);
    const r2 = I.compute(minNorm, dec('0.5', F32), '*', F32);
    eq(r2.kind, 'subnormal'); eq(r2.errorStored.n, 0n);
  });

  test('연산', 'NaN 전파는 비트로 처리 (페이로드 유지)', () => {
    let r = I.compute(0x7FA00001n, dec('1', F32), '+', F32);
    eq(r.bits, 0x7FE00001n, 'sNaN → quiet 비트만 세우고 페이로드 유지');
    r = I.compute(dec('1', F32), 0xFFC00005n, '*', F32);
    eq(r.bits, 0xFFC00005n, '두 번째 피연산자 NaN, 부호·페이로드 유지');
    r = I.compute(0x7FF0000000000ABCn, 0x7FF8000000000001n, '/', F64);
    eq(r.bits, 0x7FF8000000000ABCn, '첫 번째 NaN 우선');
    ok(/NaN/.test(r.note));
  });

  // ═════════════ 4단계: 특수값 ═════════════
  test('특수값', 'float32 특수값 비트', () => {
    const want = {
      posZero: 0x00000000n, negZero: 0x80000000n, posInf: 0x7F800000n, negInf: 0xFF800000n,
      qNaN: 0x7FC00000n, sNaN: 0x7F800001n, minNormal: 0x00800000n, maxNormal: 0x7F7FFFFFn,
      minSubnormal: 0x00000001n, maxSubnormal: 0x007FFFFFn, epsilon: 0x34000000n, one: 0x3F800000n,
    };
    for (const s of I.SPECIALS) eq(I.specialBits(s.id, F32), want[s.id], s.id);
    eq(I.bitsToNumber(want.maxNormal, F32), 3.4028234663852886e38);
    eq(I.bitsToNumber(want.minNormal, F32), 2 ** -126);
    eq(I.bitsToNumber(want.epsilon, F32), 2 ** -23);
    // 엡실론 = 1 다음 수와 1의 차이
    eq(I.bitsToNumber(0x3F800001n, F32) - 1, I.bitsToNumber(want.epsilon, F32));
  });

  test('특수값', 'float64 특수값 비트', () => {
    const want = {
      posZero: 0n, negZero: 0x8000000000000000n, posInf: 0x7FF0000000000000n, negInf: 0xFFF0000000000000n,
      qNaN: 0x7FF8000000000000n, sNaN: 0x7FF0000000000001n, minNormal: 0x0010000000000000n,
      maxNormal: 0x7FEFFFFFFFFFFFFFn, minSubnormal: 1n, maxSubnormal: 0x000FFFFFFFFFFFFFn,
      epsilon: 0x3CB0000000000000n, one: 0x3FF0000000000000n,
    };
    for (const s of I.SPECIALS) eq(I.specialBits(s.id, F64), want[s.id], s.id);
    eq(I.bitsToNumber(want.maxNormal, F64), Number.MAX_VALUE);
    eq(I.bitsToNumber(want.minSubnormal, F64), Number.MIN_VALUE);
    eq(I.bitsToNumber(want.epsilon, F64), Number.EPSILON);
    eq(I.bitsToNumber(want.minNormal, F64), 2 ** -1022);
  });

  test('특수값', '특수값 분류와 표시', () => {
    for (const f of [F32, F64]) {
      eq(I.decompose(I.specialBits('maxSubnormal', f), f).kind, 'subnormal');
      eq(I.decompose(I.specialBits('minNormal', f), f).kind, 'normal');
      eq(I.decompose(I.specialBits('sNaN', f), f).quiet, false);
      eq(I.decompose(I.specialBits('qNaN', f), f).quiet, true);
      eq(I.shortestDecimal(I.specialBits('negZero', f), f), '-0');
      eq(I.shortestDecimal(I.specialBits('negInf', f), f), '-Infinity');
      // sNaN 비트는 Number를 거치지 않으므로 16진 왕복에서 유지된다
      const s = I.specialBits('sNaN', f);
      eq(hex(I.bitsToHex(s, f), f), s);
    }
    eq(I.shortestDecimal(I.specialBits('maxNormal', F32), F32), '3.4028235e+38');
    eq(I.shortestDecimal(I.specialBits('minSubnormal', F32), F32), '1e-45');
    eq(I.shortestDecimal(I.specialBits('epsilon', F64), F64), '2.220446049250313e-16');
    eq(I.exactDecimal(I.specialBits('epsilon', F32), F32), '0.00000011920928955078125');
  });

  // ═════════════ 간단 변환기: 정수 비트 패턴 / 바이트 순서 ═════════════
  test('간단 변환기', '10진 정수 1159220176 → 0x45184BD0 → 2436.73828125', () => {
    const r = I.parseIntegerBits('1159220176', F32);
    eq(r.ok, true);
    eq(r.bits, 0x45184BD0n);
    eq(I.exactDecimal(r.bits, F32), '2436.73828125');
    eq(I.parseIntegerBits('1,159,220,176', F32).bits, 0x45184BD0n, '쉼표 허용');
  });

  test('간단 변환기', '워드 교환된 16진 4BD04518 (CDAB) → 2436.73828125', () => {
    const r = I.parseHexLoose('4BD04518', F32);
    eq(I.reorderBytes(r.bits, F32, 'CDAB'), 0x45184BD0n);
    eq(I.exactDecimal(I.reorderBytes(r.bits, F32, 'CDAB'), F32), '2436.73828125');
    eq(I.exactDecimal(I.reorderBytes(r.bits, F32, 'ABCD'), F32), '27298352', '그대로 읽으면 다른 값');
  });

  test('간단 변환기', '바이트 순서 재배열', () => {
    eq(I.reorderBytes(0x11223344n, F32, 'ABCD'), 0x11223344n);
    eq(I.reorderBytes(0x11223344n, F32, 'CDAB'), 0x33441122n);
    eq(I.reorderBytes(0x11223344n, F32, 'BADC'), 0x22114433n);
    eq(I.reorderBytes(0x11223344n, F32, 'DCBA'), 0x44332211n);
    eq(I.reorderBytes(0x1122334455667788n, F64, 'CDAB'), 0x7788556633441122n);
    eq(I.reorderBytes(0x1122334455667788n, F64, 'BADC'), 0x2211443366558877n);
    eq(I.reorderBytes(0x1122334455667788n, F64, 'DCBA'), 0x8877665544332211n);
    for (const o of ['CDAB', 'BADC', 'DCBA']) {
      eq(I.reorderBytes(I.reorderBytes(0x0123456789ABCDEFn, F64, o), F64, o), 0x0123456789ABCDEFn, o + ' 두 번이면 원래대로');
    }
  });

  test('간단 변환기', '정수 범위와 잘못된 입력', () => {
    eq(I.parseIntegerBits('4294967295', F32).bits, 0xFFFFFFFFn);
    eq(I.parseIntegerBits('-1', F32).bits, 0xFFFFFFFFn, '음수는 2의 보수');
    eq(I.parseIntegerBits('-2147483648', F32).bits, 0x80000000n);
    eq(I.parseIntegerBits('1065353216', F32).bits, 0x3F800000n);
    eq(I.parseIntegerBits('18446744073709551615', F64).bits, 0xFFFFFFFFFFFFFFFFn, '64비트도 BigInt로 손실 없음');
    eq(I.parseIntegerBits('4607182418800017408', F64).bits, 0x3FF0000000000000n);
    for (const s of ['4294967296', '-2147483649', '1.5', '1e5', 'abc', '', '0x10']) {
      eq(I.parseIntegerBits(s, F32).ok, false, JSON.stringify(s));
    }
    eq(I.parseHexLoose('3F8', F32).bits, 0x3F8n, '짧은 16진은 앞을 0으로');
    eq(I.parseHexLoose('0x4518 4BD0', F32).bits, 0x45184BD0n);
    eq(I.parseHexLoose('123456789', F32).ok, false, '9자리');
    eq(I.parseHexLoose('12G4', F32).ok, false);
    eq(I.parseHexLoose('', F32).ok, false);
  });

  test('간단 변환기', '64비트: F03D303D303D303D = -1135698491667042243 → -4.53155713452461e+232', () => {
    const h = I.parseHexLoose('F03D303D303D303D', F64).bits;
    const d = I.parseIntegerBits('-1135698491667042243', F64).bits;
    eq(h, d, '16진과 10진이 같은 비트');
    eq(I.displayString(h, F64), '-4.53155713452461e+232');
    eq(I.bitsToSignedString(h, F64), '-1135698491667042243');
    ok(I.exactDecimal(h, F64).startsWith('-453155713452461'), '정확값');
    eq(I.exactDecimal(h, F64).length, 234, '정확값은 233자리 정수');
  });

  test('간단 변환기', '일반 표기와 부호 있는 정수', () => {
    eq(I.displayString(0x45184BD0n, F32), '2436.73828125');
    eq(I.displayString(0x3DCCCCCDn, F32), '0.10000000149011612', 'float32는 double로 넓혀 표기');
    eq(I.displayString(0x80000000n, F32), '-0');
    eq(I.displayString(0x7FC00000n, F32), 'NaN');
    eq(I.displayString(0xFF800000n, F32), '-Infinity');
    eq(I.displayString(0x400921FB54442D18n, F64), '3.141592653589793');
    eq(I.bitsToSignedString(0x45184BD0n, F32), '1159220176');
    eq(I.bitsToSignedString(0xC0490FDBn, F32), '-1068953637');
    eq(I.bitsToSignedString(0xFFFFFFFFn, F32), '-1');
    eq(I.bitsToSignedString(0x8000000000000000n, F64), '-9223372036854775808');
  });

  test('간단 변환기', '자동 정밀도 판별', () => {
    eq(I.autoFormat('45184BD0', 'hex').name, 'float32');
    eq(I.autoFormat('0x4518_4BD0', 'hex').name, 'float32');
    eq(I.autoFormat('F03D303D303D303D', 'hex').name, 'float64');
    eq(I.autoFormat('F03D 303D 303D 303D', 'hex').name, 'float64');
    eq(I.autoFormat('1159220176', 'dec').name, 'float32');
    eq(I.autoFormat('4294967295', 'dec').name, 'float32');
    eq(I.autoFormat('-2147483648', 'dec').name, 'float32');
    eq(I.autoFormat('4294967296', 'dec').name, 'float64');
    eq(I.autoFormat('-1135698491667042243', 'dec').name, 'float64');
  });

  test('Signed/Unsigned', '10진 정수 파싱: Signed / Unsigned 범위', () => {
    // Signed int32: -2147483648 … 2147483647
    eq(I.parseIntegerBits('-1', F32, 'signed').bits, 0xFFFFFFFFn);
    eq(I.parseIntegerBits('2147483647', F32, 'signed').bits, 0x7FFFFFFFn);
    eq(I.parseIntegerBits('-2147483648', F32, 'signed').bits, 0x80000000n);
    eq(I.parseIntegerBits('2147483648', F32, 'signed').ok, false, 'int32 최대 초과');
    ok(/Signed int32/.test(I.parseIntegerBits('2147483648', F32, 'signed').error), '오류에 형식 이름');
    // Unsigned uint32: 0 … 4294967295
    eq(I.parseIntegerBits('4294967295', F32, 'unsigned').bits, 0xFFFFFFFFn);
    eq(I.parseIntegerBits('2147483648', F32, 'unsigned').bits, 0x80000000n);
    eq(I.parseIntegerBits('-1', F32, 'unsigned').ok, false, '음수는 Unsigned 불가');
    eq(I.parseIntegerBits('4294967296', F32, 'unsigned').ok, false);
    // 64비트
    eq(I.parseIntegerBits('-1135698491667042243', F64, 'signed').bits, 0xF03D303D303D303Dn);
    eq(I.parseIntegerBits('17311045582042509373', F64, 'unsigned').bits, 0xF03D303D303D303Dn);
    eq(I.parseIntegerBits('17311045582042509373', F64, 'signed').ok, false, 'int64 최대 초과');
    eq(I.parseIntegerBits('9223372036854775807', F64, 'signed').bits, 0x7FFFFFFFFFFFFFFFn);
    eq(I.parseIntegerBits('18446744073709551615', F64, 'unsigned').bits, 0xFFFFFFFFFFFFFFFFn);
  });

  test('Signed/Unsigned', '비트 패턴 → Signed / Unsigned 정수', () => {
    eq(I.bitsToSignedString(0xFFFFFFFFn, F32), '-1');
    eq(I.bitsToUnsignedString(0xFFFFFFFFn, F32), '4294967295');
    eq(I.bitsToSignedString(0x45184BD0n, F32), '1159220176');
    eq(I.bitsToUnsignedString(0x45184BD0n, F32), '1159220176', '최상위 비트 0이면 같음');
    eq(I.bitsToSignedString(0xC0490FDBn, F32), '-1068953637');
    eq(I.bitsToUnsignedString(0xC0490FDBn, F32), '3226013659');
    eq(I.bitsToSignedString(0xF03D303D303D303Dn, F64), '-1135698491667042243');
    eq(I.bitsToUnsignedString(0xF03D303D303D303Dn, F64), '17311045582042509373');
    eq(I.bitsToUnsignedString(0x8000000000000000n, F64), '9223372036854775808');
    // 왕복
    const next = rng(4242);
    for (let i = 0; i < 500; i++) {
      const b = BigInt(next());
      eq(I.parseIntegerBits(I.bitsToSignedString(b, F32), F32, 'signed').bits, b);
      eq(I.parseIntegerBits(I.bitsToUnsignedString(b, F32), F32, 'unsigned').bits, b);
    }
  });

  test('Signed/Unsigned', '자동 정밀도: Signed / Unsigned 범위 기준', () => {
    eq(I.autoFormat('3000000000', 'dec', 'unsigned').name, 'float32', 'uint32 범위');
    eq(I.autoFormat('3000000000', 'dec', 'signed').name, 'float64', 'int32 범위 초과');
    eq(I.autoFormat('-5', 'dec', 'signed').name, 'float32');
    eq(I.autoFormat('-5', 'dec', 'unsigned').name, 'float32', '음수 Unsigned는 32비트로 두고 오류 표시');
    eq(I.autoFormat('17311045582042509373', 'dec', 'unsigned').name, 'float64');
    eq(I.autoFormat('-1135698491667042243', 'dec', 'signed').name, 'float64');
  });

  test('Signed/Unsigned', '입력 길이 기준 정수 해석: F03D → Signed -4035 / Unsigned 61501', () => {
    eq(I.intWidthOf('F03D', 'hex'), 16);
    const b = I.parseHexLoose('F03D', F32).bits;
    eq(I.signedAt(b, 16), -4035n);
    eq(I.unsignedAt(b, 16), 61501n);
    eq(I.intWidthOf('F0', 'hex'), 8);
    eq(I.signedAt(0xF0n, 8), -16n); eq(I.unsignedAt(0xF0n, 8), 240n);
    eq(I.intWidthOf('0x7F', 'hex'), 8);
    eq(I.intWidthOf('F03', 'hex'), 16, '3자리 → 16비트로 올림');
    eq(I.intWidthOf('F03D303D', 'hex'), 32);
    eq(I.signedAt(0xF03D303Dn, 32), BigInt(0xF03D303D) - (1n << 32n));
    eq(I.intWidthOf('F03D 303D 303D 303D', 'hex'), 64);
    eq(I.signedAt(0xF03D303D303D303Dn, 64), -1135698491667042243n);
    eq(I.unsignedAt(0xF03D303D303D303Dn, 64), 17311045582042509373n);
    eq(I.intWidthOf('12345', 'hex'), 32, '5자리 → 32비트');
    eq(I.intWidthOf('xyz', 'hex'), null);
  });

  test('Signed/Unsigned', '10진 입력의 정수 폭', () => {
    eq(I.intWidthOf('-4035', 'dec'), 16);
    eq(I.intWidthOf('61501', 'dec'), 16);
    eq(I.intWidthOf('200', 'dec'), 8);
    eq(I.intWidthOf('-129', 'dec'), 16);
    eq(I.intWidthOf('70000', 'dec'), 32);
    eq(I.intWidthOf('1159220176', 'dec'), 32);
    eq(I.intWidthOf('-1135698491667042243', 'dec'), 64);
    eq(I.intWidthOf('18446744073709551616', 'dec'), null, '64비트 초과');
    // -4035를 10진으로 넣으면 하위 16비트는 F03D
    const b = I.parseIntegerBits('-4035', F32).bits;
    eq(I.signedAt(b, 16), -4035n); eq(I.unsignedAt(b, 16), 61501n);
  });

  // ───── 실행기 ─────
  function run() {
    const results = [];
    for (const t of tests) {
      const t0 = Date.now();
      try { t.fn(); results.push({ group: t.group, name: t.name, ok: true, ms: Date.now() - t0 }); }
      catch (e) { results.push({ group: t.group, name: t.name, ok: false, error: e.message, ms: Date.now() - t0 }); }
    }
    const failed = results.filter((r) => !r.ok).length;
    return { results, passed: results.length - failed, failed, total: results.length };
  }

  if (isNode && require.main === module) {
    const r = run();
    for (const x of r.results) {
      console.log(`${x.ok ? '\u2713' : '\u2717'} [${x.group}] ${x.name}${x.ok ? '' : '\n    → ' + x.error}`);
    }
    console.log(`\n${r.passed}/${r.total} 통과${r.failed ? `, ${r.failed} 실패` : ''}`);
    process.exitCode = r.failed ? 1 : 0;
  }
  const api = { run, tests };
  if (isNode) module.exports = api; else root.IEEE754Tests = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
