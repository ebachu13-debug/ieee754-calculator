/* simple.js — 간단 변환기: 10진 정수 / 16진 비트 패턴 → IEEE-754 부동소수점 값 */
(function () {
  'use strict';
  const I = window.IEEE754;
  const $ = (id) => document.getElementById(id);

  const state = { mode: 'hex', fmt: I.FORMATS.float32, order: 'ABCD', raw: 0x45184BD0n };
  const input = $('s-input'), errEl = $('s-error'), hintEl = $('s-hint');
  const result = document.querySelector('.simple-result');

  $('s-order').innerHTML = I.BYTE_ORDERS.map((o) => `<option value="${o.id}">${o.label}</option>`).join('');

  const rawText = () => (state.mode === 'hex' ? I.bitsToHex(state.raw, state.fmt) : state.raw.toString());

  function updateHint() {
    hintEl.textContent = state.mode === 'dec'
      ? `비트 패턴을 10진 정수로 쓴 값을 입력하세요 (예: 1159220176 = 0x45184BD0). 범위 0 ~ ${(1n << BigInt(state.fmt.bits)) - 1n}, 음수는 2의 보수로 처리합니다.`
      : `${state.fmt.name}는 16진 최대 ${state.fmt.hexDigits}자리입니다. 짧으면 앞을 0으로 채웁니다.`;
  }

  function render() {
    const f = state.fmt;
    const bits = I.reorderBytes(state.raw, f, state.order);
    $('s-value').textContent = I.exactDecimal(bits, f);
    const hex = '0x' + I.bitsToHex(bits, f);
    $('s-hex').textContent = state.order === 'ABCD'
      ? hex
      : `${hex}  (입력 ${I.bitsToHex(state.raw, f)}을 ${state.order} 순서로 재배열)`;
    $('s-int').textContent = bits.toString();
    result.classList.remove('stale');
  }

  function parse() {
    const r = state.mode === 'dec' ? I.parseIntegerBits(input.value, state.fmt) : I.parseHexLoose(input.value, state.fmt);
    if (!r.ok) {
      // 잘못된 입력: 오류만 표시하고 이전 결과는 흐리게 유지
      errEl.textContent = r.error;
      input.setAttribute('aria-invalid', 'true');
      result.classList.add('stale');
      return false;
    }
    errEl.textContent = '';
    input.removeAttribute('aria-invalid');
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
    const fmt = I.FORMATS[btn.dataset.prec];
    pressed('s-prec', 'data-prec', fmt.name);
    if (fmt === state.fmt) return;
    state.fmt = fmt;
    updateHint();
    if (!parse()) {
      $('s-value').textContent = '—';
      $('s-hex').textContent = '—';
      $('s-int').textContent = '—';
    }
  }));

  $('s-order').addEventListener('change', (ev) => {
    state.order = ev.target.value;
    if (!errEl.textContent) render();
  });

  input.addEventListener('input', parse);

  updateHint();
  input.value = rawText();
  parse();

  window.IEEE754Simple = { state };
})();
