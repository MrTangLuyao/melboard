const API_ROOT_STORAGE_KEY = 'PLANA_DEVELOPER_API_ROOT';
const REQUEST_DELAY_STORAGE_KEY = 'PLANA_DEVELOPER_REQUEST_DELAY';

function browserStorage() {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

export function normalizePlanaRoot(value) {
  let input = String(value || '').trim();
  if (!input) return '';

  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(input)) {
    const localAddress = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i;
    input = `${localAddress.test(input) ? 'http' : 'https'}://${input}`;
  }

  let url;
  try {
    url = new URL(input);
  } catch (error) {
    throw new Error('请输入有效的请求地址，例如 api.melboard.org');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('请求地址仅支持 HTTP 或 HTTPS');
  }
  if (url.username || url.password) {
    throw new Error('请求地址不能包含用户名或密码');
  }
  if (url.search || url.hash) {
    throw new Error('请求地址不能包含查询参数或 # 片段');
  }
  return url.toString().replace(/\/?$/, '/');
}

const pageIsLocal =
  typeof window !== 'undefined' &&
  /^(localhost|127\.0\.0\.1|::1)$/i.test(window.location.hostname);
const runtimeDefaultRoot = pageIsLocal
  ? 'http://localhost:8000/'
  : 'https://api.melboard.org/';
const configuredRoot = normalizePlanaRoot(
  import.meta.env.VITE_PLANA_ROOT || runtimeDefaultRoot,
);

function storedApiRoot() {
  try {
    const normalized = normalizePlanaRoot(
      browserStorage()?.getItem(API_ROOT_STORAGE_KEY) || '',
    );
    if (!normalized || typeof window === 'undefined') return normalized;
    const storedHost = new URL(normalized).hostname;
    const storedIsLocal = /^(localhost|127\.0\.0\.1|::1)$/i.test(storedHost);
    if (!pageIsLocal && storedIsLocal) {
      browserStorage()?.removeItem(API_ROOT_STORAGE_KEY);
      return '';
    }
    return normalized;
  } catch (error) {
    browserStorage()?.removeItem(API_ROOT_STORAGE_KEY);
    return '';
  }
}

export const PLANA_DEFAULT_ROOT = configuredRoot;
export const PLANA_ROOT = storedApiRoot() || PLANA_DEFAULT_ROOT;

export function savePlanaRoot(value) {
  const normalized = normalizePlanaRoot(value);
  const storage = browserStorage();
  if (!storage) return normalized || PLANA_DEFAULT_ROOT;
  if (!normalized || normalized === PLANA_DEFAULT_ROOT) {
    storage.removeItem(API_ROOT_STORAGE_KEY);
    return PLANA_DEFAULT_ROOT;
  }
  storage.setItem(API_ROOT_STORAGE_KEY, normalized);
  return normalized;
}

export function getDeveloperRequestDelay() {
  const raw = Number(browserStorage()?.getItem(REQUEST_DELAY_STORAGE_KEY) || 0);
  return Number.isFinite(raw) ? Math.max(0, Math.min(Math.round(raw), 5000)) : 0;
}

export function saveDeveloperRequestDelay(value) {
  const delay = Math.max(0, Math.min(Math.round(Number(value) || 0), 5000));
  const storage = browserStorage();
  if (storage) {
    if (delay) storage.setItem(REQUEST_DELAY_STORAGE_KEY, String(delay));
    else storage.removeItem(REQUEST_DELAY_STORAGE_KEY);
  }
  return delay;
}

export function installDeveloperRequestDelay() {
  if (typeof window === 'undefined' || window.__planaDeveloperFetchInstalled) return;
  const originalFetch = window.fetch.bind(window);
  window.__planaDeveloperFetchInstalled = true;
  window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    const delay = getDeveloperRequestDelay();
    if (delay) {
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
    return response;
  };
}
