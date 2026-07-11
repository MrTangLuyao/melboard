const BUILD_ID = __APP_BUILD_ID__;
const CHECK_INTERVAL = 60 * 1000;
const CACHE_PREFIX = 'PKUHoleCE';

let updatePromise = null;
let checksInstalled = false;

async function clearOldAppCaches() {
  if (!('caches' in window)) return;
  const names = await window.caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) || name.includes('workbox-precache'))
      .map((name) => window.caches.delete(name)),
  );
}

async function fetchRemoteBuildId() {
  const response = await fetch(`/version.json?t=${Date.now()}`, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
  });
  if (!response.ok) throw new Error('无法获取版本信息');
  const data = await response.json();
  return data.buildId || '';
}

export function forceAppUpdate() {
  if (updatePromise) return updatePromise;
  updatePromise = (async () => {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    await clearOldAppCaches();
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('_update', Date.now());
    window.location.replace(nextUrl.toString());
  })().catch((error) => {
    updatePromise = null;
    throw error;
  });
  return updatePromise;
}

export async function checkForAppUpdate({ automatic = false } = {}) {
  try {
    const remoteBuildId = await fetchRemoteBuildId();
    if (remoteBuildId && remoteBuildId !== BUILD_ID) {
      await forceAppUpdate();
      return true;
    }
    if (!automatic) await forceAppUpdate();
    return false;
  } catch (error) {
    if (!automatic) throw error;
    console.warn('自动更新检查失败', error);
    return false;
  }
}

export function installAppUpdateChecks() {
  if (checksInstalled) return;
  checksInstalled = true;
  const currentUrl = new URL(window.location.href);
  if (currentUrl.searchParams.has('_update')) {
    currentUrl.searchParams.delete('_update');
    window.history.replaceState(null, '', currentUrl.toString());
  }
  const check = () => checkForAppUpdate({ automatic: true });
  window.setTimeout(check, 1500);
  window.setInterval(check, CHECK_INTERVAL);
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
}
