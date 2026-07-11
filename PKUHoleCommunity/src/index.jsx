import ReactDOM from 'react-dom';
import './index.css';
import './ripple.css';
import './ripple';
import App from './App';
import { RedesignApp } from './redesign/RedesignApp';
import { RedesignAdmin } from './redesign/RedesignAdmin';
import { DeveloperSettings } from './DeveloperSettings';
import { installDeveloperRequestDelay } from './infrastructure/const';
import { registerSW } from 'virtual:pwa-register';
import { forceAppUpdate, installAppUpdateChecks } from './appUpdate';

const path = window.location.pathname;
const isRedesignAdmin = path.startsWith('/admin-modern');
const isClassic = path.startsWith('/classic');
const isRedesign = !isClassic;
const Root = isRedesignAdmin ? RedesignAdmin : isClassic ? App : RedesignApp;

document.body.classList.toggle('redesign-ui', isRedesign);
document.body.classList.toggle('legacy-ui', !isRedesign);
if (isRedesign) {
  let scheme = 'light';
  try {
    scheme = JSON.parse(localStorage.hole_config || '{}').color_scheme || 'light';
  } catch (error) {
    scheme = 'light';
  }
  const systemDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.body.classList.toggle(
    'root-dark-mode',
    scheme === 'dark' || (scheme === 'default' && systemDark),
  );
}

installDeveloperRequestDelay();
ReactDOM.render(
  <>
    <Root />
    <DeveloperSettings />
  </>,
  document.getElementById('root'),
);
registerSW({
  immediate: true,
  onNeedRefresh() {
    forceAppUpdate().catch((error) => console.warn('自动更新失败', error));
  },
});
installAppUpdateChecks();
