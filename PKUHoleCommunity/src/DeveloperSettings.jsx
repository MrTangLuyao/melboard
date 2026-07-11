import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import {
  PLANA_DEFAULT_ROOT,
  PLANA_ROOT,
  getDeveloperRequestDelay,
  normalizePlanaRoot,
  saveDeveloperRequestDelay,
  savePlanaRoot,
} from './infrastructure/const';
import './DeveloperSettings.css';

export function DeveloperSettings() {
  const [altVisible, setAltVisible] = useState(false);
  const [open, setOpen] = useState(false);
  const [requestRoot, setRequestRoot] = useState(PLANA_ROOT);
  const [requestDelay, setRequestDelay] = useState(getDeveloperRequestDelay());
  const [status, setStatus] = useState('');
  const backdropPressedRef = useRef(false);

  useEffect(() => {
    const update = (event) => setAltVisible(!!(event && event.altKey));
    const hide = () => setAltVisible(false);
    window.addEventListener('keydown', update);
    window.addEventListener('keyup', update);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('keydown', update);
      window.removeEventListener('keyup', update);
      window.removeEventListener('blur', hide);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const showDialog = () => {
    setRequestRoot(PLANA_ROOT);
    setRequestDelay(getDeveloperRequestDelay());
    setStatus('');
    setOpen(true);
  };

  const restoreDefaults = () => {
    setRequestRoot(PLANA_DEFAULT_ROOT);
    setRequestDelay(0);
    setStatus('已恢复为默认值，保存后生效');
  };

  const save = (event) => {
    event.preventDefault();
    setStatus('');
    try {
      const normalizedRoot = normalizePlanaRoot(requestRoot) || PLANA_DEFAULT_ROOT;
      if (
        normalizedRoot !== PLANA_DEFAULT_ROOT &&
        !window.confirm(
          `确定将请求发送到 ${normalizedRoot} 吗？\n\n该服务器将接收到你的登录令牌和请求内容。`,
        )
      ) {
        return;
      }
      savePlanaRoot(normalizedRoot);
      saveDeveloperRequestDelay(requestDelay);
      window.location.reload();
    } catch (error) {
      setStatus(error.message);
    }
  };

  return ReactDOM.createPortal(
    <>
      {altVisible && !open && (
        <button
          type="button"
          className="plana-developer-trigger"
          onClick={showDialog}
          aria-haspopup="dialog"
        >
          开发者设置
        </button>
      )}
      {open && (
        <div
          className="plana-developer-overlay"
          role="presentation"
          onPointerDown={(event) => {
            backdropPressedRef.current = event.target === event.currentTarget;
          }}
          onPointerUp={(event) => {
            const shouldClose =
              backdropPressedRef.current && event.target === event.currentTarget;
            backdropPressedRef.current = false;
            if (shouldClose) setOpen(false);
          }}
          onPointerCancel={() => {
            backdropPressedRef.current = false;
          }}
        >
          <section
            className="plana-developer-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="plana-developer-title"
          >
            <button
              type="button"
              className="plana-developer-close"
              onClick={() => setOpen(false)}
              aria-label="关闭开发者设置"
            >
              ×
            </button>
            <header>
              <h2 id="plana-developer-title">开发者设置</h2>
              <p>这些设置只保存在当前浏览器中。</p>
            </header>
            <form onSubmit={save}>
              <label className="plana-developer-field">
                <b>请求地址</b>
                <span>可直接输入域名，系统会自动补全 HTTPS。</span>
                <input
                  type="text"
                  value={requestRoot}
                  onChange={(event) => setRequestRoot(event.target.value)}
                  placeholder="api.melboard.org"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck="false"
                />
              </label>
              <label className="plana-developer-field">
                <b>附加请求延迟</b>
                <span>用于检查慢速网络下的加载状态，范围 0–5000 毫秒。</span>
                <div className="plana-developer-number">
                  <input
                    type="number"
                    min="0"
                    max="5000"
                    step="100"
                    value={requestDelay}
                    onChange={(event) => setRequestDelay(event.target.value)}
                  />
                  <span>毫秒</span>
                </div>
              </label>
              <div className="plana-developer-current">
                默认地址 <code>{PLANA_DEFAULT_ROOT}</code>
              </div>
              {!!status && <p className="plana-developer-status">{status}</p>}
              <footer>
                <button type="button" className="plana-developer-secondary" onClick={restoreDefaults}>
                  恢复默认
                </button>
                <button type="submit" className="plana-developer-primary">
                  保存并重新加载
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </>,
    document.body,
  );
}
