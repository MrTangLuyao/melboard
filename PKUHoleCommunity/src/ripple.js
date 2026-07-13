/*
 * 全站「涟漪」效果（取自个人主页 MrTangLuyao/homepage 的 ripple，做了适配）。
 *
 * 目标：所有「能点的」元素都有涟漪 —— 不只是 <button>，还包括链接 <a>、
 * 角标 .clickable、可点的帖子卡片 .flow-item-row-with-prompt，以及任何
 * cursor:pointer 的元素。
 *
 * 适配点：
 * - 事件委托：记录 pointerdown，并在 pointerup 时确认它是点击而不是滑动。
 *   因此 React 重渲染、portal 弹窗、动态出现的元素都自动生效，无需逐个绑定。
 * - 不修改任何元素内容；只在宿主里临时插一个 <span> 动画节点，结束即移除。
 * - 裁剪是「按需、临时」的：按下时才把宿主临时设为 position:relative + overflow:hidden
 *   （行内元素临时改 inline-block 以便裁剪），涟漪结束立刻还原，避免永久改动布局。
 *
 * 重点处理「离开页面再回来动画继续」：
 *   CSS 动画在标签页隐藏 / 进入 bfcache 时会被冻结，回到页面会从冻结处继续，
 *   导致本该结束的涟漪又动起来。这里在 visibilitychange / pagehide / pageshow
 *   时清空所有涟漪并还原宿主，保证回到页面时没有任何残留动画。
 */
const INTERACTIVE =
  'a, button, .button, [role="button"], summary, .clickable, .flow-item-row-with-prompt, .r-post, .r-message.clickable, [data-ripple]';
const DURATION = 1000;
const TAP_MOVE_TOLERANCE = 10;
const TAP_MAX_DURATION = 700;

function prefersReducedMotion() {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// 找到最近的「可点宿主」：先按显式选择器，再退而求其次找 cursor:pointer 链的最外层
function findHost(start) {
  if (!start || typeof start.closest !== 'function') return null;
  const explicit = start.closest(INTERACTIVE);
  if (explicit) return explicit;
  let el = start;
  let host = null;
  for (let depth = 0; el && el.nodeType === 1 && el !== document.body && depth < 12; depth++) {
    let cursor = '';
    try {
      cursor = window.getComputedStyle(el).cursor;
    } catch (e) {
      cursor = '';
    }
    if (cursor === 'pointer') host = el; // 一直往上取连续 pointer 链的最外层
    else if (host) break; // 离开了 pointer 链
    el = el.parentElement;
  }
  return host;
}

// 无法容纳子节点的元素（void / 替换元素），跳过以免 appendChild 失败
const VOID_TAGS = { INPUT: 1, IMG: 1, TEXTAREA: 1, SELECT: 1, BR: 1, HR: 1, VIDEO: 1, AUDIO: 1 };

// 涟漪结束后：若该宿主已无涟漪层，移除层并还原 position（唯一改动过的属性）
function removeLayerIfEmpty(layer) {
  if (!layer || !layer._host) return;
  if (layer.querySelector('.lui-ripple')) return; // 还有圈在跑，先别拆
  const host = layer._host;
  layer.remove();
  if (host.style) host.style.position = layer._savedPosition;
}

function removeCircle(circle) {
  if (circle._fallback) {
    clearTimeout(circle._fallback);
    circle._fallback = null;
  }
  const layer = circle.parentElement;
  circle.remove();
  removeLayerIfEmpty(layer);
}

function spawnRipple(host, clientX, clientY) {
  if (prefersReducedMotion() || host.disabled) return;
  if (VOID_TAGS[host.tagName]) return;
  const rect = host.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  // 滚动容器跳过：在可滚动元素上铺裁剪层意义不大，且定位不准
  if (host.scrollHeight - host.clientHeight > 2 || host.scrollWidth - host.clientWidth > 2)
    return;

  const cs = window.getComputedStyle(host);
  // 关键：只把宿主变成定位上下文，绝不改 overflow / display。
  // 改 overflow 会让 inline-block（按钮）的基线翻到底边 → 按下时整块「变高」再弹回；
  // 改 display 会让 hover 的纵向 padding 突然生效 → 同样跳动。只动 position 则完全无重排。
  let layer = host.querySelector(':scope > .lui-ripple-layer');
  if (!layer) {
    layer = document.createElement('span');
    layer.className = 'lui-ripple-layer';
    layer._host = host;
    layer._savedPosition = host.style.position; // 还原用
    if (cs.position === 'static') host.style.position = 'relative';
    host.appendChild(layer);
  } else {
    // 复用裁剪层：同一宿主一次只保留一个涟漪
    const prev = layer.querySelector('.lui-ripple');
    if (prev) removeCircle(prev);
  }

  const diameter = Math.max(rect.width, rect.height);
  const radius = diameter / 2;
  const cx = clientX == null ? rect.left + radius : clientX;
  const cy = clientY == null ? rect.top + radius : clientY;

  const circle = document.createElement('span');
  circle.className = 'lui-ripple';
  circle.style.width = circle.style.height = `${diameter}px`;
  circle.style.left = `${cx - rect.left - radius}px`;
  circle.style.top = `${cy - rect.top - radius}px`;

  const cleanup = () => removeCircle(circle);
  circle.addEventListener('animationend', cleanup);
  // 兜底：animationend 没触发（后台标签页等）时也能清掉
  circle._fallback = window.setTimeout(cleanup, DURATION + 150);

  layer.appendChild(circle);
}

function clearAllRipples() {
  document.querySelectorAll('.lui-ripple-layer').forEach((layer) => {
    const host = layer._host;
    layer.remove();
    if (host && host.style) host.style.position = layer._savedPosition;
  });
  // 兜底清掉任何游离的圈
  document.querySelectorAll('.lui-ripple').forEach((c) => c.remove());
}

function init() {
  if (window.__luiRippleBound) return; // 防止 HMR / 重复引入时重复绑定
  window.__luiRippleBound = true;

  let pendingTap = null;

  const clearPendingTap = () => {
    pendingTap = null;
  };

  document.addEventListener(
    'pointerdown',
    (event) => {
      if ((event.button != null && event.button !== 0) || event.isPrimary === false) return;
      const host = findHost(event.target);
      pendingTap = host
        ? {
            pointerId: event.pointerId,
            host,
            x: event.clientX,
            y: event.clientY,
            startedAt: performance.now(),
            moved: false,
          }
        : null;
    },
    true,
  );

  document.addEventListener(
    'pointermove',
    (event) => {
      if (!pendingTap || pendingTap.pointerId !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - pendingTap.x, event.clientY - pendingTap.y);
      if (distance > TAP_MOVE_TOLERANCE) pendingTap.moved = true;
    },
    true,
  );

  document.addEventListener(
    'pointerup',
    (event) => {
      if (!pendingTap || pendingTap.pointerId !== event.pointerId) return;
      const tap = pendingTap;
      clearPendingTap();

      const distance = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
      const elapsed = performance.now() - tap.startedAt;
      const releaseHost = findHost(event.target);
      const releasedInside = releaseHost === tap.host || tap.host.contains(event.target);
      if (
        !tap.moved &&
        distance <= TAP_MOVE_TOLERANCE &&
        elapsed <= TAP_MAX_DURATION &&
        releasedInside
      ) {
        spawnRipple(tap.host, tap.x, tap.y);
      }
    },
    true,
  );

  document.addEventListener('pointercancel', clearPendingTap, true);

  // 键盘触发的 click 没有 pointer 序列，在控件中心补一个涟漪。
  document.addEventListener(
    'click',
    (event) => {
      if (event.detail !== 0) return;
      const host = findHost(event.target);
      if (host) spawnRipple(host, null, null);
    },
    true,
  );

  // 关键：离开 / 回到页面时清空涟漪，避免被冻结的动画在返回时继续
  const clearInteractionState = () => {
    clearPendingTap();
    clearAllRipples();
  };
  document.addEventListener('visibilitychange', clearInteractionState);
  window.addEventListener('blur', clearPendingTap);
  window.addEventListener('pagehide', clearInteractionState);
  window.addEventListener('pageshow', clearInteractionState);
}

init();
