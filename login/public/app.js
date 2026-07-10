const updateAdvancedAuthVisibility = (event) => {
  document.body.classList.toggle('show-advanced-auth', !!(event && event.altKey));
};

const frontendUrl = String(
  (window.PLANA_LOGIN_CONFIG && window.PLANA_LOGIN_CONFIG.frontendUrl) ||
    'http://127.0.0.1:3001',
).replace(/\/$/, '');

document.addEventListener('keydown', updateAdvancedAuthVisibility);
document.addEventListener('keyup', updateAdvancedAuthVisibility);
window.addEventListener('blur', () => {
  document.body.classList.remove('show-advanced-auth');
});

document.querySelectorAll('[data-auth]').forEach((form) => form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const mode = form.dataset.auth;
  const message = form.querySelector('.form-message');
  const button = form.querySelector('button[type="submit"]');
  const payload = Object.fromEntries(new FormData(form));
  button.disabled = true; message.className = 'form-message'; message.textContent = '正在验证…';
  try {
    const response = await fetch(`/api/${mode}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '验证失败，请稍后重试。');
    message.className = 'form-message success'; message.textContent = '验证成功，正在进入墨大树洞…';
    window.setTimeout(() => {
      window.location.assign(`${frontendUrl}/#token=${encodeURIComponent(data.token)}`);
    }, 450);
  } catch (error) { message.textContent = error.message; button.disabled = false; }
}));

document.querySelectorAll('[data-send-code]').forEach((button) => button.addEventListener('click', async () => {
  const form = button.closest('form');
  const message = form.querySelector('.form-message');
  const email = form.querySelector('input[name="email"]').value.trim();
  if (!email) {
    message.className = 'form-message';
    message.textContent = '请先输入邮箱。';
    return;
  }
  button.disabled = true;
  message.className = 'form-message';
  message.textContent = '正在生成验证码…';
  try {
    const response = await fetch('/api/send-verification-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, purpose: button.dataset.sendCode || 'register' }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '验证码发送失败。');
    message.className = 'form-message success';
    message.textContent = data.devCode
      ? `验证码已生成：${data.devCode}。调试阶段也可以留空。`
      : (data.message || '验证码已发送。');
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}));

/* 全站「涟漪」效果（移植自个人主页 MrTangLuyao/homepage）。
   覆盖所有可点元素（按钮 + 链接 + cursor:pointer），按需临时裁剪宿主，
   并在 visibilitychange/pagehide/pageshow 清空涟漪，
   防止离开页面再回来时被冻结的动画继续。 */
(function () {
  const INTERACTIVE = 'a, button, .button, [role="button"], summary, .clickable';
  const DURATION = 600;
  const reduceMotion = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function findHost(start) {
    if (!start || typeof start.closest !== 'function') return null;
    const explicit = start.closest(INTERACTIVE);
    if (explicit) return explicit;
    let el = start, host = null;
    for (let d = 0; el && el.nodeType === 1 && el !== document.body && d < 12; d++) {
      let cursor = '';
      try { cursor = window.getComputedStyle(el).cursor; } catch (e) {}
      if (cursor === 'pointer') host = el; else if (host) break;
      el = el.parentElement;
    }
    return host;
  }

  const VOID_TAGS = { INPUT: 1, IMG: 1, TEXTAREA: 1, SELECT: 1, BR: 1, HR: 1, VIDEO: 1, AUDIO: 1 };

  function removeLayerIfEmpty(layer) {
    if (!layer || !layer._host) return;
    if (layer.querySelector('.lui-ripple')) return;
    const host = layer._host;
    layer.remove();
    if (host.style) host.style.position = layer._savedPosition;
  }

  function removeCircle(circle) {
    if (circle._fallback) { clearTimeout(circle._fallback); circle._fallback = null; }
    const layer = circle.parentElement;
    circle.remove();
    removeLayerIfEmpty(layer);
  }

  function spawnRipple(host, clientX, clientY) {
    if (reduceMotion() || host.disabled) return;
    if (VOID_TAGS[host.tagName]) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (host.scrollHeight - host.clientHeight > 2 || host.scrollWidth - host.clientWidth > 2) return;
    const cs = window.getComputedStyle(host);
    // 只动 position，不改 overflow / display：避免 inline-block 因 overflow:hidden 改基线而「按下变高」
    let layer = host.querySelector(':scope > .lui-ripple-layer');
    if (!layer) {
      layer = document.createElement('span');
      layer.className = 'lui-ripple-layer';
      layer._host = host;
      layer._savedPosition = host.style.position;
      if (cs.position === 'static') host.style.position = 'relative';
      host.appendChild(layer);
    } else {
      const prev = layer.querySelector('.lui-ripple');
      if (prev) removeCircle(prev);
    }
    const diameter = Math.max(rect.width, rect.height);
    const radius = diameter / 2;
    const cx = clientX == null ? rect.left + radius : clientX;
    const cy = clientY == null ? rect.top + radius : clientY;
    const circle = document.createElement('span');
    circle.className = 'lui-ripple';
    circle.style.width = circle.style.height = diameter + 'px';
    circle.style.left = (cx - rect.left - radius) + 'px';
    circle.style.top = (cy - rect.top - radius) + 'px';
    const cleanup = () => removeCircle(circle);
    circle.addEventListener('animationend', cleanup);
    circle._fallback = window.setTimeout(cleanup, DURATION + 150);
    layer.appendChild(circle);
  }

  function clearAllRipples() {
    document.querySelectorAll('.lui-ripple-layer').forEach((layer) => {
      const host = layer._host;
      layer.remove();
      if (host && host.style) host.style.position = layer._savedPosition;
    });
    document.querySelectorAll('.lui-ripple').forEach((c) => c.remove());
  }

  document.addEventListener('pointerdown', (event) => {
    if (event.button != null && event.button !== 0) return;
    const host = findHost(event.target);
    if (host) spawnRipple(host, event.clientX, event.clientY);
  }, true);

  document.addEventListener('visibilitychange', clearAllRipples);
  window.addEventListener('pagehide', clearAllRipples);
  window.addEventListener('pageshow', clearAllRipples);
})();
