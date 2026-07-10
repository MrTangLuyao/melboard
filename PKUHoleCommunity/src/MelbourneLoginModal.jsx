import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import { PLANA_ROOT } from './infrastructure/const';
import treeholeLogo from './infrastructure/appicon/melbourne-treehole.svg';
import './MelbourneLoginModal.css';

const AUTH_API = PLANA_ROOT + 'api';

export function MelbourneLoginModal({
  onSuccess,
  onClose,
  initialMode,
  currentToken,
  closable = true,
}) {
  const [mode, setMode] = useState(initialMode || 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  const [notice, setNotice] = useState('');
  const [codeNotice, setCodeNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);

  useEffect(() => {
    const updateAdvancedAuth = (event) => {
      setShowAdvancedAuth(!!(event && event.altKey));
    };
    const hideAdvancedAuth = () => setShowAdvancedAuth(false);
    window.addEventListener('keydown', updateAdvancedAuth);
    window.addEventListener('keyup', updateAdvancedAuth);
    window.addEventListener('blur', hideAdvancedAuth);
    return () => {
      window.removeEventListener('keydown', updateAdvancedAuth);
      window.removeEventListener('keyup', updateAdvancedAuth);
      window.removeEventListener('blur', hideAdvancedAuth);
    };
  }, []);

  const go = (m) => {
    setStatus('');
    setNotice('');
    setCodeNotice('');
    setMode(m);
  };

  const copy = {
    login: ['欢迎来到墨大树洞', '登录以继续浏览和参与讨论。', '登录'],
    register: [
      '创建账户',
      '使用墨大邮箱，或管理员批准的白名单邮箱完成注册。',
      '注册并进入树洞',
    ],
    token: ['导入登录令牌', '从已有设备导入登录状态。', '导入并进入树洞'],
    change: ['修改密码', '请输入当前密码与新密码。', '保存新密码'],
    forgot: ['找回密码', '输入注册邮箱，我们会发送重置链接。', '发送重置链接'],
  }[mode];

  const sendVerificationCode = async () => {
    const targetEmail = email.trim();
    if (!targetEmail) {
      setStatus('请先输入邮箱');
      return;
    }
    setStatus('');
    setCodeNotice('');
    setSendingCode(true);
    try {
      const response = await fetch(`${AUTH_API}/send-verification-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail, purpose: 'register' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '验证码发送失败。');
      setCodeNotice(
        data.devCode
          ? `验证码已生成：${data.devCode}。调试阶段也可以留空。`
          : data.message || '验证码已发送。',
      );
    } catch (error) {
      setStatus(error.message);
    } finally {
      setSendingCode(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setStatus('');
    setNotice('');
    if (mode === 'forgot') {
      if (!email.trim()) {
        setStatus('请输入邮箱');
        return;
      }
      setNotice(
        `若 ${email.trim()} 已注册，重置链接稍后会发送到该邮箱。（演示：邮件功能即将上线，暂请联系管理员重置）`,
      );
      return;
    }
    setLoading(true);
    try {
      let endpoint = mode;
      let body;
      if (mode === 'token') body = { token };
      else if (mode === 'change') {
        endpoint = 'change-password';
        body = { token: currentToken, currentPassword: password, newPassword };
      } else body = { email, password, verificationCode };
      const response = await fetch(`${AUTH_API}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '验证失败，请重试。');
      if (data.token) localStorage.setItem('TOKEN', data.token);
      if (onSuccess) await onSuccess(data.token, data.user);
      if (mode === 'change') alert('密码修改成功！');
      if (onClose) onClose();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setLoading(false);
    }
  };

  return ReactDOM.createPortal(
    <div className="mel-login-mask" role="dialog" aria-modal="true">
      <div className="mel-login-card">
        <section className="mel-login-main">
          {closable && (
            <button
              className="mel-login-close"
              onClick={onClose}
              aria-label="关闭"
            >
              ×
            </button>
          )}
          <div className="mel-login-brand">
            <img src={treeholeLogo} alt="" />
            <span>墨大树洞</span>
          </div>
          <h1>{copy[0]}</h1>
          <p className="mel-login-sub">{copy[1]}</p>
          <form onSubmit={submit}>
            {mode === 'change' && (
              <>
                <label>当前密码</label>
                <input
                  type="password"
                  value={password}
                  placeholder="输入当前密码"
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <label>新密码</label>
                <input
                  type="password"
                  value={newPassword}
                  placeholder="至少 8 位，含大写、小写、数字"
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </>
            )}
            {mode === 'forgot' && (
              <>
                <label>墨大邮箱</label>
                <input
                  type="email"
                  value={email}
                  placeholder="name@student.unimelb.edu.au"
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </>
            )}
            {(mode === 'login' || mode === 'register') && (
              <>
                <label>墨大邮箱</label>
                <input
                  type="email"
                  value={email}
                  placeholder="name@student.unimelb.edu.au"
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <label>密码</label>
                <input
                  type="password"
                  value={password}
                  placeholder={
                    mode === 'register'
                      ? '至少 8 位，含大写、小写、数字'
                      : '输入密码'
                  }
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                {mode === 'register' && (
                  <>
                    <label>邮箱验证码</label>
                    <div className="mel-login-code-row">
                      <input
                        type="text"
                        value={verificationCode}
                        placeholder="输入邮件中的验证码"
                        onChange={(e) => setVerificationCode(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={sendVerificationCode}
                        disabled={sendingCode}
                      >
                        {sendingCode ? '发送中' : '发送'}
                      </button>
                    </div>
                    {codeNotice && (
                      <p className="mel-login-notice">{codeNotice}</p>
                    )}
                    <p className="mel-login-privacy">
                      我们希望在不远的将来抛弃掉邮箱注册，从而彻底保证树洞的匿名性；但是目前这是最好的验证方式。我们承诺绝不会泄露学生邮箱和隐私信息。
                    </p>
                  </>
                )}
              </>
            )}
            {mode === 'token' && (
              <>
                <label>登录令牌</label>
                <textarea
                  rows="4"
                  value={token}
                  placeholder="粘贴已有登录令牌"
                  onChange={(e) => setToken(e.target.value)}
                  required
                />
              </>
            )}
            <button className="mel-login-submit" disabled={loading}>
              {loading ? '正在验证…' : copy[2]}
            </button>
            {status && <p className="mel-login-error">{status}</p>}
            {notice && <p className="mel-login-notice">{notice}</p>}
          </form>
          {mode !== 'change' && (
            <nav className="mel-login-nav">
              <div className="mel-login-nav-row">
                {mode !== 'login' && (
                  <button onClick={() => go('login')}>返回登录</button>
                )}
                {mode === 'login' && <span>还没有账户？</span>}
                {mode !== 'register' && (
                  <button onClick={() => go('register')}>创建账户</button>
                )}
              </div>
              {mode === 'login' && (
                <div className="mel-login-nav-row">
                  <button onClick={() => go('forgot')}>忘记密码？</button>
                </div>
              )}
              {showAdvancedAuth && mode !== 'token' && mode !== 'forgot' && (
                <div className="mel-login-nav-row">
                  <button onClick={() => go('token')}>
                    使用登录令牌登录
                  </button>
                </div>
              )}
            </nav>
          )}
        </section>
      </div>
    </div>,
    document.body,
  );
}
