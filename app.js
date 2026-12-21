/* app.js — UI. 계산 로직은 모두 ieee754.js(IEEE754)에 있다. */
(function () {
  'use strict';
  const I = window.IEEE754;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MINUS = '\u2212';
  const num = (n) => String(n).replace(/^-/, MINUS); // 표시용 마이너스 기호

  const state = { fmt: I.FORMATS.float32 };
  const inputs = []; // 모든 NumberInput (정밀도 전환 시 일괄 변환)

  // ───────────────────────── 비트 표시 ─────────────────────────
  function renderBits(container, bits, f, onFlip) {
    const bin = I.bitsToBinary(bits, f);
    const groups = [
      { cls: 's', name: '부호', from: 0, len: 1 },
      { cls: 'e', name: '지수', from: 1, len: f.expBits },
      { cls: 'm', name: '가수', from: 1 + f.expBits, len: f.manBits },
    ];
    const fieldName = { s: '부호', e: '지수', m: '가수' };
    let html = '';
    for (const g of groups) {
      html += `<div class="bit-group ${g.cls}"><span class="bit-label"><b>${g.name}</b> ${g.len}비트</span><div class="bit-cells">`;
      for (let k = 0; k < g.len; k++) {
        const idx = g.from + k;          // 왼쪽(MSB)부터의 위치
        const pos = f.bits - 1 - idx;    // 비트 번호 (LSB = 0)
        const v = bin[idx];
        const nib = k > 0 && (g.len - k) % 4 === 0 ? ' nib' : ''; // 필드 오른쪽 기준 4비트 간격
        html += `<button type="button" class="bit ${g.cls}${v === '1' ? ' on' : ''}${nib}" data-pos="${pos}"` +
          ` title="비트 ${pos} (${fieldName[g.cls]})" aria-label="비트 ${pos} ${fieldName[g.cls]} ${v}"` +
          `${onFlip ? '' : ' tabindex="-1" aria-disabled="true"'}>${v}</button>`;
      }
      html += '</div></div>';
    }
    container.innerHTML = html;
    container.classList.toggle('readonly', !onFlip);
    container.onclick = onFlip
      ? (ev) => {
        const b = ev.target.closest('.bit');
        if (b) onFlip(Number(b.dataset.pos));
      }
      : null;
  }

  // ───────────────────────── 값 정보 ─────────────────────────
  const KIND_LABEL = { normal: '정규수', subnormal: '비정규수', zero: '0', infinity: '무한대', nan: 'NaN' };

  function kindBadge(bits, f) {
    const p = I.decompose(bits, f);
    let label = KIND_LABEL[p.kind];
    if (p.kind === 'zero') label = p.sign ? '−0' : '+0';
    if (p.kind === 'infinity') label = p.sign ? '−∞' : '+∞';
    if (p.kind === 'nan') label = `NaN (${p.quiet ? 'quiet' : 'signaling'}, 페이로드 0x${p.payload.toString(16).toUpperCase()})`;
    const cls = p.kind === 'normal' ? '' : p.kind === 'subnormal' ? ' sub' : ' special';
    return `<span class="badge${cls}">${esc(label)}</span>`;
  }

  function copyBtn(text) {
    return `<button type="button" class="btn small" data-copy="${esc(text)}" title="복사">복사</button>`;
  }

  /** 결과: 정확한 값(주), 간단 표기, 16진, 10진 정수(부호 있음) */
  function valueRows(bits, f) {
    const exact = I.exactDecimal(bits, f);
    const approx = I.displayString(bits, f);
    const hex = '0x' + I.bitsToHex(bits, f);
    const int = I.bitsToSignedString(bits, f);
    return `
      <dt>분류</dt><dd>${kindBadge(bits, f)}</dd>
      <dt>값 (정확)</dt><dd><span data-out="exact" class="value-main">${esc(exact)}</span>${copyBtn(exact)}</dd>
      <dt>간단 표기</dt><dd><span data-out="dec">${esc(approx)}</span>${copyBtn(approx)}</dd>
      <dt>16진</dt><dd><span data-out="hex">0x${esc(I.bitsToHexGrouped(bits, f))}</span>${copyBtn(hex)}</dd>
      <dt>10진 정수</dt><dd><span data-out="int">${esc(int)}</span>${copyBtn(int)}</dd>`;
  }

  function fieldRows(bits, f) {
    const p = I.decompose(bits, f);
    const eBin = p.expRaw.toString(2).padStart(f.expBits, '0');
    const eNote = p.kind === 'normal' ? ` → e − bias = ${p.expRaw} − ${f.bias} = ${num(p.expRaw - f.bias)}`
      : p.kind === 'subnormal' || p.kind === 'zero' ? ` → 비정규: 실제 지수 1 − ${f.bias} = ${num(1 - f.bias)}`
        : ' → 모두 1 (특수값)';
    return `
      <dt>필드</dt><dd>
        <span class="c-s">s = ${p.sign}</span><br>
        <span class="c-e">e = ${p.expRaw} (0b${eBin}, 0x${p.expRaw.toString(16).toUpperCase()})</span>${esc(eNote)}<br>
        <span class="c-m">m = 0x${p.mantissa.toString(16).toUpperCase()}</span></dd>`;
  }

  function formulaHTML(bits, f) {
    const p = I.formulaParts(bits, f);
    const signStr = `(−1)<sup class="c-s">${p.sign}</sup>`;
    const signVal = p.sign ? '(−1)' : '(+1)';
    if (p.kind === 'infinity') {
      return `<div class="note">지수 필드가 모두 1이고 가수가 0 → ${p.sign ? '−' : '+'}∞. (−1)<sup>s</sup> × 1.m × 2<sup>e−bias</sup> 계산식은 적용되지 않습니다.</div>
        <div class="line">= ${p.sign ? '−' : '+'}Infinity</div>`;
    }
    if (p.kind === 'nan') {
      return `<div class="note">지수 필드가 모두 1이고 가수 ≠ 0 → NaN. 가수의 최상위 비트(quiet 비트)가 ${p.quiet ? '1 → quiet NaN' : '0 → signaling NaN'}이고,
        나머지 ${f.manBits - 1}비트가 페이로드(0x${p.payload.toString(16).toUpperCase()})입니다. 계산식은 적용되지 않습니다.</div>
        <div class="line">= NaN</div>`;
    }
    const mant = `<span class="c-m">${p.mantBin}</span><sub>2</sub>`;
    if (p.kind === 'normal') {
      return `<div class="note">정규수: 암묵적 선행 비트 1 (1.m), 지수 = e − bias</div>
        <div class="line">${signStr} × 1.${mant} × 2<sup>(<span class="c-e">${p.expRaw}</span> − ${p.bias})</sup></div>
        <div class="line">= ${signVal} × ${esc(p.significand)} × 2<sup>${num(p.expUnbiased)}</sup></div>
        <div class="line">= ${esc(p.value)}</div>`;
    }
    // 비정규수 / 0
    const note = p.kind === 'zero'
      ? '0: 지수·가수 필드가 모두 0. 비정규수 규칙(0.m × 2<sup>1−bias</sup>)으로 해석하면 값은 0이며 부호만 남습니다.'
      : `비정규수: 지수 필드 = 0 → <b>암묵적 1이 없음</b> (0.m), 지수는 1 − bias = ${num(1 - p.bias)} 으로 고정`;
    return `<div class="note">${note}</div>
      <div class="line">${signStr} × <b>0</b>.${mant} × 2<sup>(1 − ${p.bias})</sup></div>
      <div class="line">= ${signVal} × ${esc(p.significand)} × 2<sup>${num(p.expUnbiased)}</sup></div>
      <div class="line">= ${esc(p.value)}</div>`;
  }

  // ───────────────────────── 입력 컴포넌트 ─────────────────────────
  /**
   * 형식 토글(10진 정수 / 16진 / 실수) + 입력창 + 인라인 오류 + 클릭 가능한 비트.
   *  - 10진: 비트 패턴을 정수로 쓴 값 (간단 변환기와 같은 규칙, 음수는 2의 보수)
   *  - 16진: 비트 패턴 (짧으면 앞을 0으로 채움)
   *  - 실수: 0.1 같은 실수 값을 가장 가까운 부동소수점으로 반올림
   * 상태의 원본은 bits(BigInt, 입력 전에는 null). intended는 실수 모드에서 입력한 텍스트의 정확한 유리수.
   */
  class NumberInput {
    constructor(root, opts) {
      this.root = root;
      this.opts = opts || {};
      this.mode = this.opts.mode || 'hex';
      this.bits = this.opts.bits !== undefined ? this.opts.bits : null;
      this.intended = null;
      this.valid = true;
      this.input = $('.num-input', root);
      this.errEl = $('.input-error', root);
      this.noteEl = $('.input-note', root);
      this.bitsEl = $('.bits', root);
      this.modeBtns = $$('[data-mode]', root);
      this.modeBtns.forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
      this.input.addEventListener('input', () => this.parse());
      inputs.push(this);
      this.refill();
      this.update(false);
    }
    get f() { return state.fmt; }

    parse() {
      const text = this.input.value;
      if (text.trim() === '') {
        // 빈 입력: 오류 없이 값을 비운다
        this.bits = null;
        this.intended = null;
        this.clearError();
        this.update();
        return;
      }
      let note = '';
      // 64비트가 필요한 입력(16진 9자리 이상, 32비트 범위를 넘는 정수)이면 float64로 자동 전환
      if (this.mode !== 'real' && this.f.bits === 32 && I.autoFormat(text, this.mode).bits === 64) {
        switchPrecision(I.FORMATS.float64, this);
        note = '64비트 값이라 정밀도를 float64로 자동 전환했습니다.';
      }
      const f = this.f;
      const r = this.mode === 'hex' ? I.parseHexLoose(text, f)
        : this.mode === 'dec' ? I.parseIntegerBits(text, f)
          : I.parseDecimal(text, f);
      if (!r.ok) {
        // 잘못된 입력: 인라인 오류만 표시하고 이전 결과(bits)는 그대로 둔다
        this.valid = false;
        this.errEl.textContent = r.error;
        this.input.setAttribute('aria-invalid', 'true');
        this.root.classList.add('has-error');
        this.opts.onInvalid && this.opts.onInvalid(this);
        return;
      }
      this.bits = r.bits;
      this.intended = this.mode === 'real' ? r.rational : null;
      this.clearError();
      this.update(true, note);
    }

    clearError() {
      this.valid = true;
      this.errEl.textContent = '';
      this.input.removeAttribute('aria-invalid');
      this.root.classList.remove('has-error');
    }

    /** 현재 bits를 현재 형식의 텍스트로 입력창에 채운다 */
    refill() {
      this.intended = null;
      this.input.placeholder = { dec: '10진 정수 입력', hex: '16진 입력', real: '실수 입력 (예: 0.1)' }[this.mode];
      if (this.bits === null) { this.input.value = ''; return; }
      if (this.mode === 'hex') {
        this.input.value = I.bitsToHex(this.bits, this.f);
      } else if (this.mode === 'dec') {
        this.input.value = I.bitsToSignedString(this.bits, this.f);
      } else {
        const s = I.shortestDecimal(this.bits, this.f);
        this.input.value = s;
        const r = I.parseDecimal(s, this.f);
        this.intended = r.ok ? r.rational : null;
      }
    }

    setBits(bits) {
      this.bits = bits;
      this.refill();
      this.clearError();
      this.update();
    }

    setMode(mode) {
      this.modeBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
      if (mode === this.mode) return;
      this.mode = mode;
      this.refill(); // 마지막으로 유효했던 값을 새 형식으로 변환해서 채운다
      this.clearError();
      this.update();
    }

    /** 정밀도 전환: 값을 새 형식으로 변환 (float64→float32는 반올림, NaN은 비트로 직접 이동) */
    convertFormat(from, to) {
      if (this.bits !== null) this.bits = I.convertBits(this.bits, from, to);
      this.refill();
      this.clearError();
      this.update(false);
    }

    flip(pos) {
      if (this.bits !== null) this.setBits(this.bits ^ (1n << BigInt(pos)));
    }

    update(notify, note) {
      if (this.bits === null) {
        this.bitsEl.innerHTML = '';
        this.noteEl.textContent = '';
      } else {
        renderBits(this.bitsEl, this.bits, this.f, (pos) => this.flip(pos));
        const p = I.decompose(this.bits, this.f);
        this.noteEl.textContent = note || (this.mode === 'real' && p.kind === 'nan' && this.bits !== I.canonicalNaN(this.f, p.sign)
          ? '실수 표기로는 NaN의 signaling/페이로드 비트를 표현할 수 없어 "NaN"으로 표시합니다 (비트는 그대로 유지).'
          : '');
      }
      this.opts.onChange && this.opts.onChange(this, notify !== false);
    }
  }

  // ───────────────────────── 변환기 ─────────────────────────
  function renderConverterDetails(ni) {
    const f = state.fmt;
    if (ni.bits === null) {
      $('#converter .details').innerHTML = '<p class="hint">값을 입력하세요.</p>';
      return;
    }
    $('#converter .details').innerHTML =
      `<dl class="kv">${valueRows(ni.bits, f)}${fieldRows(ni.bits, f)}</dl>` +
      `<div class="formula" aria-label="계산식">${formulaHTML(ni.bits, f)}</div>`;
  }
  const conv = new NumberInput($('#converter'), { mode: 'hex', onChange: (ni) => renderConverterDetails(ni) });

  // ───────────────────────── 연산 ─────────────────────────
  const OP_SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷' };
  const calc = { op: '+', A: null, B: null };

  function operandSummary(ni) {
    const f = state.fmt;
    $('.summary-line', ni.root).innerHTML = ni.bits === null ? '' :
      `값 ${esc(I.exactDecimal(ni.bits, f))} · 16진 0x${esc(I.bitsToHexGrouped(ni.bits, f))} · ` +
      `10진 정수 ${esc(I.bitsToSignedString(ni.bits, f))}`;
  }

  const signed = (r) => (r.n > 0n ? '+' : '');

  /** 오차 상자: 정확값, 오차(결과 − 정확값), 상대 오차, ULP */
  function errorBox(cls, title, exact, error, ulp) {
    const ex = I.rationalToDecimal(exact, 80);
    let rows = `<dt>정확값</dt><dd data-out="${cls}-exact">${esc(ex.text)}${ex.exact ? '' : ' <span class="hint">(무한소수, 80자리에서 자름)</span>'}</dd>`;
    if (error) {
      const ed = I.rationalToDecimal(error, 60);
      const p2 = I.powerOfTwoExponent(error);
      rows += `<dt>오차<br><span class="hint">결과 − 정확값</span></dt><dd>` +
        `<span data-out="${cls}-err-sci">${error.n === 0n ? '0 (정확함)' : esc(signed(error) + I.rationalToSci(error))}</span>` +
        (p2 !== null ? ` = ${error.n < 0n ? MINUS : '+'}2<sup>${num(p2)}</sup>` : '') +
        (error.n !== 0n ? `<br><span data-out="${cls}-err">${esc(signed(error) + ed.text)}</span>` : '') + '</dd>';
      if (error.n !== 0n && exact.n !== 0n) {
        rows += `<dt>상대 오차</dt><dd>${esc(I.rationalToSci(I.ratDiv(error, exact), 6))}</dd>`;
      }
      if (ulp) {
        const u = I.rationalToDecimal(I.ratDiv(error, ulp), 10);
        rows += `<dt>ULP 단위</dt><dd data-out="${cls}-ulp">${esc(signed(error) + u.text)} ULP</dd>`;
      }
    }
    return `<div class="err-box ${cls}"><h4>${title}</h4><dl class="kv">${rows}</dl></div>`;
  }

  function recompute() {
    const { A, B, op } = calc;
    if (!A || !B) return;
    const f = state.fmt;
    const res = $('#result');
    $('#result-op').textContent = OP_SYMBOL[op];
    operandSummary(A);
    operandSummary(B);
    if (A.bits === null || B.bits === null) {
      $('.bits', res).innerHTML = '';
      $('.result-values', res).innerHTML = '';
      $('.calc-note', res).innerHTML = 'A와 B를 입력하세요.';
      $('.errors', res).innerHTML = '';
      res.classList.remove('stale');
      return;
    }
    const r = I.compute(A.bits, B.bits, op, f, A.intended, B.intended);
    renderBits($('.bits', res), r.bits, f, null);
    $('.result-values', res).innerHTML = valueRows(r.bits, f);

    const notes = [];
    if (r.note) notes.push(esc(r.note));
    const bad = [A, B].filter((x) => !x.valid).map((x) => (x === A ? 'A' : 'B'));
    if (bad.length) notes.push(`<b>${bad.join(', ')} 입력 오류</b> — 마지막으로 유효했던 값으로 계산한 결과입니다.`);
    $('.calc-note', res).innerHTML = notes.join('<br>');
    res.classList.toggle('stale', bad.length > 0);

    let html = '';
    if (r.exactIntended) {
      const sameAsStored = I.ratSub(r.exactIntended, r.exactStored).n === 0n;
      html += errorBox('intended', '입력한 실수 값 기준 오차 (수학적 정확값과 비교)', r.exactIntended, r.errorIntended, null);
      if (sameAsStored) html += '<p class="hint">입력한 실수 값이 정확히 저장되어 아래 기준과 정확값이 같습니다.</p>';
    }
    if (r.exactStored) {
      html += errorBox('stored', '저장된 피연산자 기준 오차 (이 연산의 반올림 오차)', r.exactStored, r.errorStored, r.ulp);
    }
    if (!r.exactIntended && r.exactStored && (A.mode !== 'real' || B.mode !== 'real')) {
      html += '<p class="hint">A와 B를 모두 "실수"로 입력하면, 입력한 값(예: 0.1, 0.2) 그대로의 수학적 정확값과의 오차도 표시합니다.</p>';
    }
    $('.errors', res).innerHTML = html;
  }

  calc.A = new NumberInput($('#opA'), { mode: 'hex', onChange: recompute, onInvalid: recompute });
  calc.B = new NumberInput($('#opB'), { mode: 'hex', onChange: recompute, onInvalid: recompute });

  function setOperator(op) {
    calc.op = op;
    $$('#operator [data-op]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.op === op)));
    recompute();
  }
  $$('#operator [data-op]').forEach((b) => b.addEventListener('click', () => setOperator(b.dataset.op)));

  function setPrecision(name) {
    const btn = $(`#precision [data-prec="${name}"]`);
    if (btn) btn.click();
  }
  function typeInto(ni, mode, text) {
    ni.setMode(mode);
    ni.input.value = text;
    ni.parse();
  }
  $('#example-01-02').addEventListener('click', () => {
    setPrecision('float64');
    typeInto(calc.A, 'real', '0.1');
    typeInto(calc.B, 'real', '0.2');
    setOperator('+');
  });
  recompute();

  // ───────────────────────── 특수값 ─────────────────────────
  const special = { target: 'conv' };
  const targetInput = () => (special.target === 'A' ? calc.A : special.target === 'B' ? calc.B : conv);

  function renderSpecialButtons() {
    const f = state.fmt;
    $('#specials .special-buttons').innerHTML = I.SPECIALS.map((s) => {
      const b = I.specialBits(s.id, f);
      const tip = `0x${I.bitsToHexGrouped(b, f)} = ${I.shortestDecimal(b, f)}`;
      return `<button type="button" class="btn" data-special="${s.id}" title="${esc(tip)}">${esc(s.label)}</button>`;
    }).join('');
  }
  $('#specials .special-buttons').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-special]');
    if (!b) return;
    // 비트를 직접 조립해서 넣는다 (Number 경유 없음 → NaN 비트 보존)
    targetInput().setBits(I.specialBits(b.dataset.special, state.fmt));
  });
  $$('#special-target [data-target]').forEach((btn) => btn.addEventListener('click', () => {
    special.target = btn.dataset.target;
    $$('#special-target [data-target]').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
  }));
  renderSpecialButtons();

  // ───────────────────────── 정밀도 전환 ─────────────────────────
  const listeners = { precision: [recompute, renderSpecialButtons] };
  /** 정밀도 전환. skip: 지금 입력 중인 칸(값을 변환하지 않고 새 정밀도로 다시 파싱한다) */
  function switchPrecision(to, skip) {
    $$('#precision [data-prec]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.prec === to.name)));
    if (to === state.fmt) return;
    const from = state.fmt;
    state.fmt = to;
    inputs.forEach((ni) => { if (ni !== skip) ni.convertFormat(from, to); });
    listeners.precision.forEach((fn) => fn(from, to));
  }
  $$('#precision [data-prec]').forEach((btn) => {
    btn.addEventListener('click', () => switchPrecision(I.FORMATS[btn.dataset.prec]));
  });

  // 복사 버튼 (이벤트 위임)
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-copy]');
    if (!b) return;
    const text = b.dataset.copy;
    const done = () => { const old = b.textContent; b.textContent = '복사됨'; setTimeout(() => { b.textContent = old; }, 900); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => {});
    else {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { /* 무시 */ }
      ta.remove();
    }
  });

  // 디버깅/테스트용 노출
  window.IEEE754App = { state, inputs, conv, calc, recompute, setOperator, setPrecision, switchPrecision, typeInto, NumberInput, renderBits, valueRows, kindBadge, formulaHTML, listeners, esc, num };
})();
