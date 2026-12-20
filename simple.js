/* simple.js — 간단 변환기: 10진 정수 / 16진 비트 패턴 → IEEE-754 부동소수점 값 */
(function () {
  'use strict';
  const I = window.IEEE754;
  const $ = (id) => document.getElementById(id);

  // prec: 'auto' | 'float32' | 'float64'. fmt: 마지막으로 해석에 쓴 실제 형식
  const state = { mode: 'hex', prec: 'auto', fmt: I.FORMATS.float32, order: 'ABCD', raw: null }; // raw: 입력한 비트 패턴 (아직 없으면 null)
  const input = $('s-input'), errEl = $('s-error'), hintEl = $('s-hint');
  const result = document.querySelector('.simple-result');

  $('s-order').innerHTML = I.BYTE_ORDERS.map((o) => `<option value="${o.id}">${o.label}</option>`).join('');

  const fmtFor = (text) => (state.prec === 'auto' ? I.autoFormat(text, state.mode) : I.FORMATS[state.prec]);
  const rawText = () => (state.raw === null ? '' : state.mode === 'hex' ? I.bitsToHex(state.raw, state.fmt) : I.bitsToSignedString(state.raw, state.fmt));

  function updateHint() {
    input.placeholder = state.mode === 'dec' ? '10진 정수 입력' : '16진 입력';
    const auto = state.prec === 'auto';
    if (state.mode === 'dec') {
      hintEl.textContent = '비트 패턴을 10진 정수로 쓴 값을 입력하세요 (예: 1159220176 = 0x45184BD0). 음수는 2의 보수로 처리합니다.' +
        (auto ? ' 자동: 32비트 정수 범위를 넘으면 float64로 읽습니다.' : '');
    } else {
      hintEl.textContent = auto
        ? '자동: 16진 8자리까지는 float32, 9~16자리는 float64로 읽습니다. 짧으면 앞을 0으로 채웁니다.'
        : `${state.prec}는 16진 최대 ${I.FORMATS[state.prec].hexDigits}자리입니다. 짧으면 앞을 0으로 채웁니다.`;
    }
  }

  function render() {
    const f = state.fmt;
    const bits = I.reorderBytes(state.raw, f, state.order);
    // 결과는 항상 정확한 저장값 (BigInt로 계산, float64 최대 수백 자리)
    const shown = I.exactDecimal(bits, f);
    // 길이가 긴 값을 읽기 쉽도록 일반 표기(예: -4.53155713452461e+232)를 보조로 보여준다
    const approx = I.displayString(bits, f);
    $('s-fmt').textContent = `(${f.name}${state.prec === 'auto' ? ', 자동' : ''})`;
    $('s-value').textContent = shown;
    const hex = '0x' + I.bitsToHex(bits, f);
    $('s-hex').textContent = state.order === 'ABCD'
      ? hex
      : `${hex}  (입력 ${I.bitsToHex(state.raw, f)}을 ${state.order} 순서로 재배열)`;
    $('s-int').textContent = I.bitsToSignedString(bits, f);
    const showApprox = approx !== shown && shown !== 'NaN' && !/Infinity/.test(shown);
    $('s-exact').textContent = showApprox ? approx : '';
    $('s-exact').hidden = $('s-exact-dt').hidden = !showApprox;
    $('s-value').classList.toggle('long', shown.length > 40);
    result.classList.remove('stale');
  }

  function clearResult() {
    for (const id of ['s-value', 's-hex', 's-int']) $(id).textContent = '—';
    $('s-value').classList.remove('long');
    result.classList.remove('stale');
    $('s-exact').hidden = $('s-exact-dt').hidden = true;
    $('s-fmt').textContent = '';
  }

  function parse() {
    if (input.value.trim() === '') {
      // 빈 입력: 오류 없이 결과만 비운다
      errEl.textContent = '';
      input.removeAttribute('aria-invalid');
      state.raw = null;
      clearResult();
      return true;
    }
    const f = fmtFor(input.value);
    const r = state.mode === 'dec' ? I.parseIntegerBits(input.value, f) : I.parseHexLoose(input.value, f);
    if (!r.ok) {
      // 잘못된 입력: 오류만 표시하고 이전 결과는 흐리게 유지
      errEl.textContent = r.error;
      input.setAttribute('aria-invalid', 'true');
      result.classList.add('stale');
      return false;
    }
    errEl.textContent = '';
    input.removeAttribute('aria-invalid');
    state.fmt = f;
    state.raw = r.bits;
    render();
    return true;
  }

  function pressed(groupId, attr, value) {
    document.querySelectorAll(`#${groupId} [${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)));
  }

  // 입력 형식 전환: 마지막으로 유효했던 값을 새 형식으로 바꿔서 채운다
  document.querySelectorAll('#s-mode [data-mode]').forEach((btn) => btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    pressed('s-mode', 'data-mode', mode);
    if (mode === state.mode) return;
    state.mode = mode;
    input.value = rawText();
    updateHint();
    parse();
  }));

  // 정밀도 전환: 입력한 비트 패턴을 새 길이로 다시 해석한다
  document.querySelectorAll('#s-prec [data-prec]').forEach((btn) => btn.addEventListener('click', () => {
    const prec = btn.dataset.prec;
    pressed('s-prec', 'data-prec', prec);
    if (prec === state.prec) return;
    state.prec = prec;
    updateHint();
    if (!parse()) clearResult();
  }));

  $('s-order').addEventListener('change', (ev) => {
    state.order = ev.target.value;
    if (!errEl.textContent && state.raw !== null) render();
  });

  input.addEventListener('input', parse);

  updateHint();
  input.value = rawText();
  parse();

  window.IEEE754Simple = { state };
})();
