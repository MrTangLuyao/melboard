import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { PLANA_ROOT } from './infrastructure/const';
import treeholeLogo from './infrastructure/appicon/melbourne-treehole.svg';
import './MelbourneLoginModal.css';

const AUTH_API = PLANA_ROOT + 'api';
const NATURE_RESET_URL =
  'https://mts-spd.nature.com/apps/spd.plex?form_type=forgot_password&j_id=18';
const OUTLOOK_HEADER_GUIDE =
  'https://public.wallesspku.org/static/outlook_header.png';
const DEFAULT_REGISTRATION_CONFIG = {
  methods: {
    emailCode: { enabled: true },
    emailHeader: { enabled: true },
  },
  natureResetUrl: NATURE_RESET_URL,
  emailHeaderMaxAgeHours: 48,
};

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
  const [emailHeader, setEmailHeader] = useState('');
  const [registrationMethod, setRegistrationMethod] = useState('email-code');
  const [registrationConfig, setRegistrationConfig] = useState(
    DEFAULT_REGISTRATION_CONFIG,
  );
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  const [notice, setNotice] = useState('');
  const [codeNotice, setCodeNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);
  const backdropPressedRef = useRef(false);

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

  useEffect(() => {
    if (mode !== 'register' && mode !== 'forgot') return undefined;
    const controller = new AbortController();
    fetch(`${AUTH_API}/registration-methods`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('注册方式读取失败');
        return response.json();
      })
      .then((data) => {
        const nextConfig = {
          ...DEFAULT_REGISTRATION_CONFIG,
          ...data,
          methods: {
            ...DEFAULT_REGISTRATION_CONFIG.methods,
            ...(data.methods || {}),
          },
        };
        setRegistrationConfig(nextConfig);
        setRegistrationMethod(
          nextConfig.methods.emailCode.enabled ? 'email-code' : 'email-header',
        );
      })
      .catch((error) => {
        if (error.name !== 'AbortError') {
          setRegistrationConfig(DEFAULT_REGISTRATION_CONFIG);
        }
      });
    return () => controller.abort();
  }, [mode]);

  const go = (m) => {
    setStatus('');
    setNotice('');
    setCodeNotice('');
    if (m === 'register' || m === 'forgot') setRegistrationMethod('email-code');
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
    forgot: ['重置密码', '验证教育邮箱后设置一个新密码。', '确认重置密码'],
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
        body: JSON.stringify({
          email: targetEmail,
          purpose: mode === 'forgot' ? 'reset' : 'register',
        }),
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
    setLoading(true);
    try {
      let endpoint = mode;
      let body;
      if (mode === 'forgot') {
        endpoint = 'reset-password';
        body = {
          verificationMethod: registrationMethod,
          email,
          verificationCode,
          emailHeader,
          newPassword,
        };
      } else if (mode === 'token') body = { token };
      else if (mode === 'change') {
        endpoint = 'change-password';
        body = { token: currentToken, currentPassword: password, newPassword };
      } else if (mode === 'register') {
        body =
          registrationMethod === 'email-header'
            ? {
                password,
                verificationMethod: 'email-header',
                emailHeader,
              }
            : {
                email,
                password,
                verificationMethod: registrationMethod,
                verificationCode,
              };
      } else body = { email, password };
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

  const verificationMethods = (
    <div className="mel-register-methods" aria-label="选择验证方式">
      <button
        type="button"
        className={`mel-register-method${
          registrationMethod === 'email-code' ? ' is-selected' : ''
        }`}
        disabled={!registrationConfig.methods.emailCode.enabled}
        onClick={() => setRegistrationMethod('email-code')}
      >
        <span>
          <strong>邮箱验证（推荐）</strong>
          <small>接收一次性验证码完成验证</small>
        </span>
      </button>
      <button
        type="button"
        className={`mel-register-method${
          registrationMethod === 'email-header' ? ' is-selected' : ''
        }`}
        disabled={!registrationConfig.methods.emailHeader.enabled}
        onClick={() => setRegistrationMethod('email-header')}
      >
        <span>
          <strong>邮箱信头验证（备用）</strong>
          <small>使用 Nature 邮件信头确认教育邮箱</small>
        </span>
      </button>
    </div>
  );

  return ReactDOM.createPortal(
    <div
      className="mel-login-mask"
      role="dialog"
      aria-modal="true"
      onPointerDown={(event) => {
        backdropPressedRef.current = event.target === event.currentTarget;
      }}
      onPointerUp={(event) => {
        const shouldClose =
          closable &&
          backdropPressedRef.current &&
          event.target === event.currentTarget;
        backdropPressedRef.current = false;
        if (shouldClose && onClose) onClose();
      }}
      onPointerCancel={() => {
        backdropPressedRef.current = false;
      }}
    >
      <div
        className={`mel-login-card${
          mode === 'register' || mode === 'forgot' ? ' mel-login-card-register' : ''
        }`}
      >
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
                {verificationMethods}
                {registrationMethod === 'email-code' && (
                  <>
                    <label>墨大邮箱</label>
                    <input
                      type="email"
                      value={email}
                      placeholder="name@student.unimelb.edu.au"
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                    <label>邮箱验证码</label>
                    <div className="mel-login-code-row">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        value={verificationCode}
                        placeholder="输入邮件中的验证码"
                        onChange={(e) => setVerificationCode(e.target.value)}
                        required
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
                  </>
                )}
                {registrationMethod === 'email-header' && (
                  <section className="mel-header-guide">
                  <div className="mel-header-step">
                    <span>1</span>
                    <p>
                      打开
                      <a
                        href={registrationConfig.natureResetUrl || NATURE_RESET_URL}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Nature 账号重置页面
                      </a>
                      ，输入你的墨大邮箱并等待 Nature 邮件。
                    </p>
                  </div>
                  <div className="mel-header-step">
                    <span>2</span>
                    <p>
                      在 Outlook 中选择“更多”、“查看”和“查看邮件详细信息”，复制完整内容并粘贴到下方。
                    </p>
                  </div>
                  <details className="mel-header-example">
                    <summary>查看 Outlook 操作图示</summary>
                    <img
                      src={OUTLOOK_HEADER_GUIDE}
                      alt="Outlook 中查看邮件详细信息的位置"
                      loading="lazy"
                    />
                  </details>
                  <label>邮件信头</label>
                  <textarea
                    className="mel-header-input"
                    rows="7"
                    value={emailHeader}
                    maxLength={524288}
                    placeholder="在这里粘贴邮件详细信息，不要只粘贴邮箱地址"
                    onChange={(e) => setEmailHeader(e.target.value)}
                    required
                  />
                  <p className="mel-header-hint">
                    仅接受最近 {registrationConfig.emailHeaderMaxAgeHours || 48}{' '}
                    小时内由 Nature 签名的邮件，信头不会被保存。
                  </p>
                  </section>
                )}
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
            {mode === 'login' && (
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
                  placeholder="输入密码"
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </>
            )}
            {mode === 'register' && (
              <>
                {verificationMethods}

                {registrationMethod === 'email-header' && (
                  <section className="mel-header-guide">
                    <div className="mel-header-step">
                      <span>1</span>
                      <p>
                        打开
                        <a
                          href={registrationConfig.natureResetUrl || NATURE_RESET_URL}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Nature 账号重置页面
                        </a>
                        ，输入你的墨大邮箱。无需注册 Nature，我们只需要它向该邮箱发送一封邮件。
                      </p>
                    </div>
                    <div className="mel-header-step">
                      <span>2</span>
                      <p>
                        在 Outlook 中打开邮件，依次选择“更多”、“查看”和“查看邮件详细信息”，复制其中的完整内容。
                      </p>
                    </div>
                    <details className="mel-header-example">
                      <summary>查看 Outlook 操作图示</summary>
                      <img
                        src={OUTLOOK_HEADER_GUIDE}
                        alt="Outlook 中查看邮件详细信息的位置"
                        loading="lazy"
                      />
                      <a
                        href="https://register.wallesspku.space/verify"
                        target="_blank"
                        rel="noreferrer"
                      >
                        图示来源：Walless 邮箱验证教程
                      </a>
                    </details>
                    <label>邮件信头</label>
                    <textarea
                      className="mel-header-input"
                      rows="7"
                      value={emailHeader}
                      maxLength={524288}
                      placeholder="在这里粘贴邮件详细信息，不要只粘贴邮箱地址"
                      onChange={(e) => setEmailHeader(e.target.value)}
                      required
                    />
                    <p className="mel-header-hint">
                      仅接受最近 {registrationConfig.emailHeaderMaxAgeHours || 48}{' '}
                      小时内由 Nature 签名的邮件。信头只用于本次校验，不会被保存。
                    </p>
                  </section>
                )}

                {registrationMethod === 'email-code' && (
                  <>
                    <label>墨大邮箱</label>
                    <input
                      type="email"
                      value={email}
                      placeholder="name@student.unimelb.edu.au"
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                    <label>邮箱验证码</label>
                    <div className="mel-login-code-row">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        value={verificationCode}
                        placeholder="输入邮件中的验证码"
                        onChange={(e) => setVerificationCode(e.target.value)}
                        required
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
                  </>
                )}

                <label>设置密码</label>
                <input
                  type="password"
                  value={password}
                  placeholder="至少 8 位，含大写、小写、数字"
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <p className="mel-login-privacy">
                  我们希望在不远的将来抛弃邮箱注册，从而更彻底地保证树洞的匿名性。当前验证完成后，系统只保存不可逆的邮箱标识；邮件信头不会保存，管理员也看不到邮箱地址。
                </p>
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
