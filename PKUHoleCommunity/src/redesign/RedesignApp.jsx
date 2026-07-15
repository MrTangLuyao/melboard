import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import copy from 'copy-to-clipboard';
import { Markdown } from '../Markdown';
import { load_config, save_config } from '../Config';
import { checkForAppUpdate } from '../appUpdate';
import { MelbourneLoginModal } from '../MelbourneLoginModal';
import treeholeLogo from '../infrastructure/appicon/melbourne-treehole.svg';
import { RedesignAPI, IMAGE_BASE, isAdminToken } from './api';
import { CampusMap } from './CampusMap';
import { ToggleSwitch } from './ToggleSwitch';
import './redesign.css';

const TOKEN_KEY = 'TOKEN';
const COMMON_TAGS = ['选课', '求助', '吐槽', '租房', '二手', '失物招领', '经验贴'];
const ROOMS = ['all', '0', '1', '2', '3', '4', '5'];

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts * 1000).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function cleanTag(tag) {
  return String(tag || '').trim().replace(/^#+/, '').slice(0, 16);
}

function escapeMarkdownText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/([`*_{}\[\]()>\-+.!|])/g, '\\$1')
    .replace(/^([ \t]{0,3})(#{1,6})(?=\s)/gm, '$1\\$2');
}

function prepareBodyText(text, markdownEnabled) {
  const trimmed = String(text || '').trim();
  return markdownEnabled ? trimmed : escapeMarkdownText(trimmed);
}

function LoadingIndicator({ label = '加载中', compact = false }) {
  return (
    <span className={`r-loading${compact ? ' r-loading-compact' : ''}`} role="status" aria-live="polite">
      <span className="r-loading-ring" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function DetailSkeleton() {
  return (
    <div className="r-detail-skeleton" aria-hidden="true">
      <div className="r-skeleton r-skeleton-post">
        <span />
        <span />
        <span />
      </div>
      <div className="r-skeleton r-skeleton-comment"><span /><span /></div>
      <div className="r-skeleton r-skeleton-comment"><span /><span /></div>
      <div className="r-skeleton r-skeleton-comment"><span /><span /></div>
    </div>
  );
}

function FeedSkeleton() {
  return (
    <div className="r-feed-skeleton" aria-hidden="true">
      <div className="r-skeleton r-skeleton-post"><span /><span /><span /></div>
      <div className="r-skeleton r-skeleton-post"><span /><span /><span /></div>
      <div className="r-skeleton r-skeleton-post"><span /><span /><span /></div>
    </div>
  );
}

function PullToRefresh({ onRefresh, disabled = false }) {
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const distanceRef = useRef(0);
  const gestureRef = useRef(null);
  const refreshRef = useRef(onRefresh);
  const refreshingRef = useRef(false);
  const threshold = 72;

  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const isMobile = () => window.matchMedia('(max-width: 820px), (max-aspect-ratio: 4 / 5)').matches;
    const updateDistance = (value) => {
      distanceRef.current = value;
      setDistance(value);
    };
    const resetGesture = () => {
      gestureRef.current = null;
      if (!refreshingRef.current) updateDistance(0);
    };
    const start = (event) => {
      const target = event.target;
      const isBlockedTarget =
        target &&
        typeof target.closest === 'function' &&
        target.closest('input, textarea, select, [contenteditable="true"], .r-overlay');
      if (
        disabled ||
        refreshingRef.current ||
        !isMobile() ||
        window.scrollY > 0 ||
        event.touches.length !== 1 ||
        isBlockedTarget
      ) return;
      const touch = event.touches[0];
      gestureRef.current = { x: touch.clientX, y: touch.clientY, pulling: false };
    };
    const move = (event) => {
      const gesture = gestureRef.current;
      if (!gesture || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - gesture.x;
      const dy = touch.clientY - gesture.y;
      if (!gesture.pulling) {
        if (Math.abs(dx) > Math.abs(dy) || dy <= 4) return;
        gesture.pulling = true;
      }
      if (dy <= 0 || window.scrollY > 0) {
        resetGesture();
        return;
      }
      event.preventDefault();
      updateDistance(Math.min(104, dy * 0.46));
    };
    const finish = () => {
      const gesture = gestureRef.current;
      gestureRef.current = null;
      if (!gesture || !gesture.pulling || refreshingRef.current) {
        updateDistance(0);
        return;
      }
      if (distanceRef.current < threshold) {
        updateDistance(0);
        return;
      }
      refreshingRef.current = true;
      setRefreshing(true);
      updateDistance(64);
      Promise.resolve(refreshRef.current && refreshRef.current())
        .finally(() => {
          refreshingRef.current = false;
          setRefreshing(false);
          updateDistance(0);
        });
    };

    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', finish, { passive: true });
    document.addEventListener('touchcancel', resetGesture, { passive: true });
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', finish);
      document.removeEventListener('touchcancel', resetGesture);
    };
  }, [disabled]);

  const progress = Math.min(1, distance / threshold);
  return (
    <div
      className={`r-pull-refresh${refreshing ? ' is-refreshing' : ''}${distance > 0 ? ' is-visible' : ''}`}
      style={{
        '--r-pull-distance': `${distance}px`,
        '--r-pull-progress': progress,
        '--r-pull-scale': 0.72 + progress * 0.28,
        '--r-pull-rotation': `${progress * 240}deg`,
        '--r-pull-dash': 100.54 - 78 * progress,
      }}
      role="status"
      aria-label={refreshing ? '正在刷新' : '下拉刷新'}
      aria-hidden={!refreshing && distance === 0}
    >
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r="16" />
      </svg>
    </div>
  );
}

function pidFromQuery(query) {
  const match = String(query || '').trim().match(/^#?(\d+)$/);
  return match ? Number(match[1]) : null;
}

function loadLocalConfig() {
  load_config();
  return { ...window.config };
}

function prefersDark() {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

function applyRedesignTheme(config) {
  const scheme = (config && config.color_scheme) || 'light';
  document.body.classList.toggle(
    'root-dark-mode',
    scheme === 'dark' || (scheme === 'default' && prefersDark()),
  );
}

function useAltVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = (event) => setVisible(!!(event && event.altKey));
    const hide = () => setVisible(false);
    window.addEventListener('keydown', update);
    window.addEventListener('keyup', update);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('keydown', update);
      window.removeEventListener('keyup', update);
      window.removeEventListener('blur', hide);
    };
  }, []);
  return visible;
}

function Dialog({ title, children, onClose, wide = false, className = '' }) {
  const overlayRef = useRef(null);
  const backdropPressedRef = useRef(false);

  useEffect(() => {
    const overlay = overlayRef.current;
    const viewport = window.visualViewport;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const syncViewport = () => {
      if (!overlay) return;
      const height = viewport ? viewport.height : window.innerHeight;
      const top = viewport ? viewport.offsetTop : 0;
      overlay.style.setProperty('--r-viewport-height', `${height}px`);
      overlay.style.setProperty('--r-viewport-top', `${top}px`);
    };

    syncViewport();
    if (viewport) {
      viewport.addEventListener('resize', syncViewport);
      viewport.addEventListener('scroll', syncViewport);
    }
    window.addEventListener('orientationchange', syncViewport);

    return () => {
      document.body.style.overflow = previousOverflow;
      if (viewport) {
        viewport.removeEventListener('resize', syncViewport);
        viewport.removeEventListener('scroll', syncViewport);
      }
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  return (
    <div
      ref={overlayRef}
      className="r-overlay"
      role="dialog"
      aria-modal="true"
      onPointerDown={(event) => {
        backdropPressedRef.current = event.target === event.currentTarget;
      }}
      onPointerUp={(event) => {
        const shouldClose =
          backdropPressedRef.current && event.target === event.currentTarget;
        backdropPressedRef.current = false;
        if (shouldClose) onClose();
      }}
      onPointerCancel={() => {
        backdropPressedRef.current = false;
      }}
    >
      <section className={`r-dialog${wide ? ' r-dialog-wide' : ''}${className ? ` ${className}` : ''}`}>
        <div className="r-dialog-head">
          <h2>{title}</h2>
          <button className="r-icon-button r-dialog-close" onClick={onClose}>×</button>
        </div>
        {children}
      </section>
    </div>
  );
}

function LoginGate({ onDone }) {
  const [loginOpen, setLoginOpen] = useState(false);
  return (
    <main className="r-auth r-auth-gate">
      <section className="r-auth-copy">
        <div className="r-mark"><img src={treeholeLogo} alt="" /></div>
        <h1>欢迎来到墨大树洞</h1>
        <p>登录后即可查看、发布和关注树洞。</p>
        <div className="r-auth-actions">
          <button className="r-primary" onClick={() => setLoginOpen(true)}>登录 / 注册</button>
          <button className="r-soft" onClick={() => { window.location.href = '/classic'; }}>前往经典版</button>
        </div>
      </section>
      {loginOpen && (
        <MelbourneLoginModal
          onSuccess={(nextToken, nextUser) => onDone(nextToken, nextUser)}
          onClose={() => setLoginOpen(false)}
        />
      )}
    </main>
  );
}

function Shell({ tab, setTab, user, onCompose, onAdmin, onSearchOpen, onRefresh, refreshDisabled, children }) {
  const nav = [
    ['latest', '树洞'],
    ['map', '地图'],
    ['following', '关注'],
    ['messages', '消息'],
    ['account', '账户'],
  ];
  return (
    <div className={`r-app${tab === 'map' ? ' r-app-map' : ''}`}>
      <PullToRefresh onRefresh={onRefresh} disabled={refreshDisabled} />
      <header className="r-top">
        <button className="r-brand" onClick={() => setTab('latest')}>
          <img className="r-logo" src={treeholeLogo} alt="" />
          <b>墨大树洞</b>
        </button>
        <nav className="r-nav">
          {nav.map(([key, label]) => (
            <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
          ))}
        </nav>
        <div className="r-top-actions">
          <button className="r-soft r-top-search" onClick={onSearchOpen}>搜索</button>
          {user && user.admin && <button className="r-soft" onClick={onAdmin}>管理</button>}
          <button className="r-primary" onClick={onCompose}>发布</button>
        </div>
      </header>
      <main className={`r-main${tab === 'map' ? ' r-main-map' : ''}`}>{children}</main>
      <nav className="r-mobile-nav">
        {nav.map(([key, label]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
    </div>
  );
}

function SearchLine({ query, setQuery, tag, setTag, onSearch, onReset }) {
  const chooseTag = (value) => {
    if (value === '__custom__') {
      const next = cleanTag(window.prompt('输入标签') || '');
      if (next) setTag(next);
      return;
    }
    setTag(value);
  };
  return (
    <section className="r-search">
      <input
        value={query}
        placeholder="搜索内容或 PID"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && onSearch()}
      />
      <select value={tag} onChange={(event) => chooseTag(event.target.value)}>
        <option value="">全部标签</option>
        {COMMON_TAGS.map((item) => <option key={item} value={item}>{item}</option>)}
        {tag && !COMMON_TAGS.includes(tag) && <option value={tag}>{tag}</option>}
        <option value="__custom__">自定义</option>
      </select>
      <button className="r-primary" onClick={onSearch}>搜索</button>
      <button className="r-soft" onClick={onReset}>树洞</button>
    </section>
  );
}

function SearchDialog({ query, setQuery, tag, setTag, onSearch, onReset, onClose }) {
  return (
    <Dialog title="搜索" onClose={onClose}>
      <SearchLine
        query={query}
        setQuery={setQuery}
        tag={tag}
        setTag={setTag}
        onSearch={() => {
          onSearch();
          onClose();
        }}
        onReset={() => {
          onReset();
          onClose();
        }}
      />
    </Dialog>
  );
}

function AnnouncementStrip({ token }) {
  const [items, setItems] = useState([]);
  useEffect(() => {
    RedesignAPI.announcements(token)
      .then((data) => setItems(data.data || []))
      .catch(() => {});
  }, [token]);
  if (!items.length) return null;
  return (
    <section className="r-announcements">
      {items.map((item) => (
        <article key={item.id} className="r-announcement">
          <b>公告</b>
          <span>{item.text}</span>
          <small>{formatTime(item.timestamp)}</small>
        </article>
      ))}
    </section>
  );
}

function PostCard({ post, token, admin, onOpen, onRefresh, onTag, onExpandedChange }) {
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [needsExpand, setNeedsExpand] = useState(false);
  const articleRef = useRef(null);
  const bodyRef = useRef(null);
  const score = (Number(post.up_votes) || 0) - (Number(post.down_votes) || 0);

  useEffect(() => {
    setExpanded(false);
    setNeedsExpand(false);
    if (onExpandedChange) onExpandedChange(false);
  }, [post.pid]);

  useLayoutEffect(() => {
    if (expanded || !bodyRef.current) return undefined;
    const body = bodyRef.current;
    const measure = () => setNeedsExpand(body.scrollHeight > body.clientHeight + 2);
    measure();
    const frame = window.requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (observer) observer.observe(body);
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(frame);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [expanded, post.text, post.type, post.url]);

  const toggleExpanded = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const next = !expanded;
    setExpanded(next);
    if (onExpandedChange) onExpandedChange(next);
    if (!next) {
      window.requestAnimationFrame(() => {
        articleRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  };

  const react = async (status, event) => {
    event.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await RedesignAPI.react(post.pid, Number(post.reaction_status) === status ? 0 : status, token);
      await onRefresh();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const attention = async (event) => {
    event.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await RedesignAPI.setAttention(post.pid, !post.likenum, token);
      await onRefresh();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const report = async (event) => {
    event.stopPropagation();
    const reason = window.prompt(`举报 #${post.pid} 的理由`);
    if (reason === null) return;
    setBusy(true);
    try {
      await RedesignAPI.report(post.pid, reason, token);
      alert('已提交举报');
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const ban = async (event) => {
    event.stopPropagation();
    const reason = window.prompt('封禁作者的原因', '违反社区规范');
    if (reason === null) return;
    const days = window.prompt('封禁天数，留空或 0 为永久', '');
    if (days === null) return;
    setBusy(true);
    try {
      await RedesignAPI.admin('ban-user', token, {
        userId: post.author_user_id,
        reason,
        durationDays: Number(days || 0),
        postId: post.pid,
      });
      alert('已封禁');
      await onRefresh();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const copyPost = (event) => {
    event.stopPropagation();
    copy(`#${post.pid}${post.tag ? ' #' + post.tag : ''}\n${post.text}`);
  };

  return (
    <article
      ref={articleRef}
      className={`r-post${busy ? ' is-busy' : ''}${needsExpand ? ' is-collapsible' : ''}${expanded ? ' is-expanded' : ''}`}
      aria-busy={busy}
      onClick={() => !busy && onOpen(post.pid)}
    >
      {busy && <div className="r-post-pending"><LoadingIndicator label="同步中" compact /></div>}
      <header className="r-post-head">
        <button className="r-pid" disabled={busy} onClick={(event) => { event.stopPropagation(); onOpen(post.pid); }}>#{post.pid}</button>
        {post.tag && <button className="r-tag" disabled={busy} onClick={(event) => { event.stopPropagation(); onTag(post.tag); }}>#{post.tag}</button>}
        {!!post.room_id && <span>{post.room_id}区</span>}
        <time>{formatTime(post.timestamp)}</time>
      </header>
      <div className="r-post-content">
        <div ref={bodyRef} className="r-post-body">
          <Markdown text={post.text} />
          {post.type === 'image' && post.url && <img className="r-post-image" src={IMAGE_BASE + post.url} alt="" />}
        </div>
        {needsExpand && (
          <button
            type="button"
            className="r-post-expand"
            aria-expanded={expanded}
            onClick={toggleExpanded}
          >
            {expanded ? '收起' : '展开'}
          </button>
        )}
      </div>
      <footer className="r-post-actions">
        <button disabled={busy} className={Number(post.reaction_status) === 1 ? 'active' : ''} onClick={(event) => react(1, event)}>▲ {score}</button>
        <button disabled={busy} className={Number(post.reaction_status) === -1 ? 'active' : ''} onClick={(event) => react(-1, event)}>▼</button>
        <button disabled={busy} onClick={attention}>{post.likenum ? '已关注' : '关注'} {post.likenum || ''}</button>
        <button disabled={busy} onClick={(event) => { event.stopPropagation(); onOpen(post.pid); }}>{post.reply || 0} 回复</button>
        <button disabled={busy} onClick={copyPost}>复制</button>
        {admin && post.can_ban_author ? <button disabled={busy} className="danger" onClick={ban}>封禁</button> : <button disabled={busy} onClick={report}>举报</button>}
      </footer>
    </article>
  );
}

function Composer({ token, config, onClose, onDone }) {
  const [text, setText] = useState('');
  const [tag, setTag] = useState('');
  const [imageBase64, setImageBase64] = useState('');
  const [imageName, setImageName] = useState('');
  const [busy, setBusy] = useState(false);

  const readImage = (file) => {
    if (!file) {
      setImageBase64('');
      setImageName('');
      return;
    }
    setImageName(file.name);
    const reader = new FileReader();
    reader.onload = () => setImageBase64(String(reader.result || '').split(',')[1] || '');
    reader.readAsDataURL(file);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const preparedText = prepareBodyText(text, !!config.markdown_enabled);
      const refs = await RedesignAPI.validateRefs(preparedText, token);
      if ((refs.invalid || []).length) {
        alert(`将发送一条包含不生效空降树洞的内容：${refs.invalid.map((item) => item.raw).join('、')}`);
      }
      await RedesignAPI.post({
        text: preparedText,
        tag: cleanTag(tag),
        imageBase64,
        room: config.room && config.room !== 'all' ? config.room : 0,
      }, token);
      await onDone();
      onClose();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="发布树洞" onClose={onClose} wide>
      <form className="r-compose" onSubmit={submit}>
        <textarea value={text} placeholder="说点什么" onChange={(event) => setText(event.target.value)} autoFocus />
        <div className="r-tag-row">
          <input value={tag} maxLength={16} placeholder="标签，可留空" onChange={(event) => setTag(event.target.value)} />
          {COMMON_TAGS.map((item) => (
            <button type="button" key={item} className={tag === item ? 'active' : ''} onClick={() => setTag(tag === item ? '' : item)}>#{item}</button>
          ))}
        </div>
        <div className="r-compose-actions">
          <label className="r-file">
            图片
            <input type="file" accept="image/*" onChange={(event) => readImage(event.target.files[0])} />
          </label>
          {imageName && <span className="r-note">{imageName}</span>}
          <button className="r-primary" disabled={busy}>
            {busy ? <LoadingIndicator label="发布中" compact /> : '发布'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Detail({ pid, focusFloor, token, admin, config, onClose, onChanged, onTag }) {
  const [post, setPost] = useState(null);
  const [comments, setComments] = useState([]);
  const [reversed, setReversed] = useState(false);
  const [reply, setReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [postExpanded, setPostExpanded] = useState(false);
  const replyRef = useRef(null);
  const replyFormRef = useRef(null);
  const loadedRef = useRef(false);

  const load = async ({ preserve = false } = {}) => {
    if (loadedRef.current || preserve) setRefreshing(true);
    else setLoading(true);
    try {
      const [single, replies] = await Promise.all([
        RedesignAPI.single(pid, token),
        RedesignAPI.comments(pid, token),
      ]);
      setPost(single.data);
      setComments(replies.data || []);
      loadedRef.current = true;
    } catch (error) {
      alert(error.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadedRef.current = false;
    setPost(null);
    setComments([]);
    setPostExpanded(false);
    setLoading(true);
    load();
  }, [pid]);

  useLayoutEffect(() => {
    if (!focusFloor || loading) return undefined;
    const target = document.getElementById(`r-comment-${pid}-${focusFloor}`);
    if (target) target.scrollIntoView({ block: 'center', behavior: 'auto' });
    return undefined;
  }, [focusFloor, loading, comments, pid]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const keepReplyVisible = () => {
      if (document.activeElement !== replyRef.current || !replyFormRef.current) return;
      window.requestAnimationFrame(() => {
        replyFormRef.current.scrollIntoView({ block: 'end', behavior: 'auto' });
      });
    };
    viewport.addEventListener('resize', keepReplyVisible);
    viewport.addEventListener('scroll', keepReplyVisible);
    return () => {
      viewport.removeEventListener('resize', keepReplyVisible);
      viewport.removeEventListener('scroll', keepReplyVisible);
    };
  }, []);

  const visibleComments = comments.slice();
  if (reversed) visibleComments.reverse();

  const sendReply = async (event) => {
    event.preventDefault();
    if (!reply.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const preparedReply = prepareBodyText(reply, !!config.markdown_enabled);
      const refs = await RedesignAPI.validateRefs(preparedReply, token);
      if ((refs.invalid || []).length) {
        alert(`将发送一条包含不生效空降树洞的回复：${refs.invalid.map((item) => item.raw).join('、')}`);
      }
      await RedesignAPI.comment(pid, preparedReply, token);
      setReply('');
      await load({ preserve: true });
      await onChanged();
    } catch (error) {
      alert(error.message);
    } finally {
      setReplyBusy(false);
    }
  };

  const revealReplyEditor = (behavior = 'smooth') => {
    window.requestAnimationFrame(() => {
      if (replyFormRef.current) {
        replyFormRef.current.scrollIntoView({ block: 'end', behavior });
      }
    });
  };

  const focusReplyEditor = () => {
    if (!replyRef.current) return;
    try {
      replyRef.current.focus({ preventScroll: true });
    } catch (error) {
      replyRef.current.focus();
    }
    revealReplyEditor();
  };

  const insertReplyRef = (floor) => {
    focusReplyEditor();
    const ref = `RE: #${pid}##${floor} `;
    setReply((current) => {
      if (!current.trim()) return ref;
      return `${current.trimEnd()}\n${ref}`;
    });
    revealReplyEditor();
  };

  const deletePost = async () => {
    if (!window.confirm(`确定删除 #${pid}？`)) return;
    try {
      await RedesignAPI.deletePost(pid, token);
      await onChanged();
      onClose();
    } catch (error) {
      alert(error.message);
    }
  };

  return (
    <Dialog title={post ? `#${post.pid}` : `#${pid}`} onClose={onClose} wide className="r-detail-dialog">
      {loading && <DetailSkeleton />}
      {post && (
        <div className={`r-detail${postExpanded ? ' is-post-expanded' : ''}`}>
          {refreshing && <div className="r-detail-refresh"><LoadingIndicator label="同步中" compact /></div>}
          <PostCard post={post} token={token} admin={admin} onOpen={() => {}} onRefresh={load} onExpandedChange={setPostExpanded} onTag={(nextTag) => { onTag(nextTag); onClose(); }} />
          <div className="r-toolbar">
            <button className="r-soft" onClick={() => setReversed(!reversed)}>{reversed ? '正序' : '倒序'}</button>
            {post.can_delete && <button className="r-soft danger" onClick={deletePost}>删除</button>}
          </div>
          <section className="r-comments">
            {visibleComments.map((comment, index) => {
              const floor = comment.floor || index + 1;
              return (
                <article
                  className={'r-comment' + (Number(focusFloor) === floor ? ' r-comment-focus' : '')}
                  id={`r-comment-${pid}-${floor}`}
                  key={comment.cid}
                >
                  <div className="r-comment-main">
                    <header>
                      <span>#{floor}</span>
                      <time>{formatTime(comment.timestamp)}</time>
                    </header>
                    <div onClick={focusReplyEditor}>
                      <Markdown text={comment.text} />
                    </div>
                  </div>
                  <button
                    type="button"
                    className="r-comment-reply"
                    onClick={(event) => {
                      event.stopPropagation();
                      insertReplyRef(floor);
                    }}
                  >
                    回复
                  </button>
                </article>
              );
            })}
            {!visibleComments.length && <div className="r-empty">暂无回复</div>}
          </section>
          <form ref={replyFormRef} className="r-reply" onSubmit={sendReply}>
            <div className="r-reply-main">
              <textarea
                ref={replyRef}
                value={reply}
                placeholder="回复这条树洞"
                onChange={(event) => setReply(event.target.value)}
                onFocus={() => revealReplyEditor('auto')}
              />
            </div>
            <button className="r-primary" disabled={replyBusy}>
              {replyBusy ? <LoadingIndicator label="发送中" compact /> : '回复'}
            </button>
          </form>
        </div>
      )}
    </Dialog>
  );
}

function MessagesView({ token, onOpenPost }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    RedesignAPI.messages(token)
      .then((data) => setMessages(data.result || []))
      .catch((error) => alert(error.message))
      .finally(() => setLoading(false));
  }, [token]);
  if (loading) return <div className="r-page-loading"><LoadingIndicator label="加载消息" /></div>;
  return (
    <section className="r-list">
      {messages.map((message) => (
        <article
          className={'r-message' + (message.postId ? ' clickable' : '')}
          key={message.id || message.timestamp}
          onClick={() => message.postId && onOpenPost(message.postId)}
        >
          <header>
            <b>{message.title}</b>
            <time>{formatTime(message.timestamp)}</time>
            {message.postId && <span>#{message.postId}</span>}
          </header>
          <p>{message.content}</p>
        </article>
      ))}
      {!messages.length && <div className="r-empty">暂无消息</div>}
    </section>
  );
}

function AccountView({ token, user, setToken, refreshUser, config, setConfig }) {
  const altVisible = useAltVisible();
  const [oldPass, setOldPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const banText = user && user.bannedAt
    ? user.bannedUntil ? `账号封禁至 ${formatTime(user.bannedUntil)}` : '账号已被永久封禁'
    : '账号状态正常';

  const updateConfig = (patch) => {
    window.config = { ...window.config, ...patch };
    save_config();
    const nextConfig = { ...window.config };
    applyRedesignTheme(nextConfig);
    setConfig(nextConfig);
  };

  const changePassword = async (event) => {
    event.preventDefault();
    if (passwordBusy) return;
    setPasswordBusy(true);
    try {
      const data = await RedesignAPI.changePassword(token, oldPass, newPass);
      localStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setOldPass('');
      setNewPass('');
      await refreshUser(data.token);
      alert('密码已更新');
    } catch (error) {
      alert(error.message);
    } finally {
      setPasswordBusy(false);
    }
  };

  const updateApp = async () => {
    if (updateBusy) return;
    setUpdateBusy(true);
    try {
      await checkForAppUpdate();
    } catch (error) {
      setUpdateBusy(false);
      alert(`更新失败：${error.message}`);
    }
  };

  return (
    <section className="r-account">
      <article className="r-panel">
        <h2>账户</h2>
        <p>{banText}</p>
        {user && user.bannedReason && <p className="r-status">{user.bannedReason}</p>}
        <button className="r-soft danger" onClick={() => { localStorage.removeItem(TOKEN_KEY); setToken(''); }}>注销</button>
        {altVisible && <button className="r-soft" onClick={() => copy(token)}>复制登录令牌</button>}
      </article>
      <form className="r-panel" onSubmit={changePassword}>
        <h2>修改密码</h2>
        <label>当前密码<input type="password" value={oldPass} onChange={(event) => setOldPass(event.target.value)} /></label>
        <label>新密码<input type="password" value={newPass} onChange={(event) => setNewPass(event.target.value)} /></label>
        <button className="r-primary" disabled={passwordBusy}>
          {passwordBusy ? <LoadingIndicator label="保存中" compact /> : '保存'}
        </button>
      </form>
      <article className="r-panel r-settings">
        <h2>设置</h2>
        <label>
          深色模式
          <select value={config.color_scheme || 'light'} onChange={(event) => updateConfig({ color_scheme: event.target.value })}>
            <option value="default">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label>
          分区
          <select value={config.room || 'all'} onChange={(event) => updateConfig({ room: event.target.value })}>
            {ROOMS.map((room) => <option key={room} value={room}>{room === 'all' ? '全部分区' : `${room} 区`}</option>)}
          </select>
        </label>
        <label>
          时间线图片
          <select value={config.flow_image || 'default'} onChange={(event) => updateConfig({ flow_image: event.target.value })}>
            <option value="default">直接显示</option>
            <option value="hidden">默认隐藏</option>
            <option value="thumbnail">缩略图</option>
          </select>
        </label>
        <div className="r-setting-switch">
          <span>
            <b>Markdown</b>
            <small>发布和回复时启用 Markdown 语法</small>
          </span>
          <ToggleSwitch
            checked={!!config.markdown_enabled}
            label="Markdown"
            onChange={(enabled) => updateConfig({ markdown_enabled: enabled })}
          />
        </div>
        <div className="r-setting-update">
          <span>
            <b>网页更新</b>
            <small>清理旧缓存并获取最新版本</small>
          </span>
          <button className="r-soft" disabled={updateBusy} onClick={updateApp}>
            {updateBusy ? <LoadingIndicator label="更新中" compact /> : '检查并更新'}
          </button>
        </div>
      </article>
    </section>
  );
}

export function RedesignApp() {
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = window.location.hash.startsWith('#token=')
    ? new URLSearchParams(window.location.hash.slice(1))
    : null;
  const transferredToken =
    searchParams.get('token') || (hashParams && hashParams.get('token'));
  const initialPid = pidFromQuery(searchParams.get('pid'));
  if (transferredToken) {
    localStorage.setItem(TOKEN_KEY, transferredToken);
    searchParams.delete('token');
    const nextSearch = searchParams.toString();
    window.history.replaceState(
      {},
      document.title,
      window.location.pathname + (nextSearch ? `?${nextSearch}` : ''),
    );
  }
  const [token, setToken] = useState(transferredToken || localStorage.getItem(TOKEN_KEY) || '');
  const [user, setUser] = useState(null);
  const [config, setConfig] = useState(loadLocalConfig);
  const [tab, setTab] = useState('latest');
  const [mode, setMode] = useState(initialPid ? 'single' : 'latest');
  const [query, setQuery] = useState(initialPid ? String(initialPid) : '');
  const [tag, setTag] = useState('');
  const [posts, setPosts] = useState([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [detailPid, setDetailPid] = useState(initialPid || null);
  const [detailFloor, setDetailFloor] = useState(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mapSearchRef = useRef(null);
  const admin = isAdminToken(token);

  const refreshUser = async (nextToken = token) => {
    if (!nextToken) return;
    try {
      const data = await RedesignAPI.me(nextToken);
      setUser(data.user);
    } catch (error) {
      localStorage.removeItem(TOKEN_KEY);
      setToken('');
    }
  };

  const load = async ({ reset = true, preserve = false, nextPage = 1, nextMode = mode, nextQuery = query, nextTag = tag } = {}) => {
    if (!token) return;
    if (reset && !preserve) setPosts([]);
    setLoading(true);
    try {
      let data;
      if (nextMode === 'following') data = await RedesignAPI.attention(token);
      else if (nextMode === 'single') {
        const pid = pidFromQuery(nextQuery);
        data = pid ? await RedesignAPI.single(pid, token) : { data: [] };
        data.data = data.data ? [data.data] : [];
      } else if (nextMode === 'search') {
        data = await RedesignAPI.search(nextPage, nextQuery, nextTag, token, config.room);
      } else {
        data = await RedesignAPI.list(nextPage, token, config.room);
      }
      const nextPosts = data.data || [];
      setPosts((current) => reset ? nextPosts : current.concat(nextPosts));
      setPage(nextPage);
    } catch (error) {
      alert(error.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refreshUser(); }, [token]);

  useEffect(() => {
    if (!token) return;
    if (tab === 'latest') load({ reset: true, nextMode: mode });
    if (tab === 'following') load({ reset: true, nextMode: 'following' });
  }, [token, tab]);

  useEffect(() => {
    applyRedesignTheme(config);
    if ((config.color_scheme || 'light') !== 'default' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => applyRedesignTheme(config);
    if (typeof media.addEventListener === 'function') media.addEventListener('change', update);
    else if (typeof media.addListener === 'function') media.addListener(update);
    return () => {
      if (typeof media.removeEventListener === 'function') media.removeEventListener('change', update);
      else if (typeof media.removeListener === 'function') media.removeListener(update);
    };
  }, [config]);

  const searchByTag = (rawTag) => {
    const nextTag = cleanTag(rawTag);
    const nextMode = nextTag ? 'search' : 'latest';
    setTag(nextTag);
    setQuery('');
    setMode(nextMode);
    setTab('latest');
    load({ reset: true, nextMode, nextQuery: '', nextTag });
  };

  useEffect(() => {
    window.__hole_search = searchByTag;
    return () => {
      if (window.__hole_search === searchByTag) delete window.__hole_search;
    };
  });

  useEffect(() => {
    window.__hole_open_ref = (nextPid, nextFloor) => {
      setDetailPid(Number(nextPid));
      setDetailFloor(nextFloor ? Number(nextFloor) : null);
    };
    return () => {
      delete window.__hole_open_ref;
    };
  }, []);

  const doSearch = () => {
    const pid = pidFromQuery(query);
    const nextMode = pid ? 'single' : query.trim() || tag ? 'search' : 'latest';
    setMode(nextMode);
    setTab('latest');
    load({ reset: true, nextPage: 1, nextMode, nextQuery: query, nextTag: tag });
  };

  const resetFeed = () => {
    setMode('latest');
    setQuery('');
    setTag('');
    setTab('latest');
    load({ reset: true, nextMode: 'latest', nextQuery: '', nextTag: '' });
  };

  const refreshCurrentFeed = () => {
    if (tab === 'following') {
      return load({ reset: true, preserve: true, nextMode: 'following' });
    }
    return load({
      reset: true,
      preserve: true,
      nextPage: 1,
      nextMode: mode,
      nextQuery: query,
      nextTag: tag,
    });
  };

  if (!token) {
    return <LoginGate onDone={(nextToken, nextUser) => { setToken(nextToken); setUser(nextUser); }} />;
  }

  return (
    <Shell
      tab={tab}
      setTab={(next) => {
        setTab(next);
        if (next === 'latest') resetFeed();
      }}
      user={user}
      onCompose={() => setComposerOpen(true)}
      onAdmin={() => { window.location.href = '/admin-modern'; }}
      onSearchOpen={() => {
        if (tab === 'map') {
          mapSearchRef.current?.focus();
          mapSearchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        setSearchOpen(true);
      }}
      onRefresh={refreshCurrentFeed}
      refreshDisabled={
        loading ||
        !!detailPid ||
        composerOpen ||
        searchOpen ||
        (tab !== 'latest' && tab !== 'following')
      }
    >
      {tab === 'latest' && (
        <>
          <AnnouncementStrip token={token} />
          <div className="r-desktop-search">
            <SearchLine query={query} setQuery={setQuery} tag={tag} setTag={setTag} onSearch={doSearch} onReset={resetFeed} />
          </div>
          <section className="r-list">
            {posts.map((post) => (
              <PostCard key={post.pid} post={post} token={token} admin={admin} onOpen={(pid) => { setDetailPid(pid); setDetailFloor(null); }} onRefresh={() => load({ reset: true, preserve: true, nextMode: mode })} onTag={searchByTag} />
            ))}
            {loading && !posts.length && <FeedSkeleton />}
            {loading && posts.length > 0 && <div className="r-page-loading"><LoadingIndicator label="加载中" compact /></div>}
            {!loading && !posts.length && <div className="r-empty">暂无内容</div>}
            {!loading && mode !== 'single' && posts.length > 0 && (
              <button className="r-soft r-more" onClick={() => load({ reset: false, nextPage: page + 1, nextMode: mode })}>加载更多</button>
            )}
          </section>
        </>
      )}
      {tab === 'following' && (
        <section className="r-list">
          {posts.map((post) => (
            <PostCard key={post.pid} post={post} token={token} admin={admin} onOpen={(pid) => { setDetailPid(pid); setDetailFloor(null); }} onRefresh={() => load({ reset: true, preserve: true, nextMode: 'following' })} onTag={searchByTag} />
          ))}
          {loading && !posts.length && <FeedSkeleton />}
          {loading && posts.length > 0 && <div className="r-page-loading"><LoadingIndicator label="加载中" compact /></div>}
          {!loading && !posts.length && <div className="r-empty">还没有关注</div>}
        </section>
      )}
      {tab === 'map' && <CampusMap searchInputRef={mapSearchRef} />}
      {tab === 'messages' && <MessagesView token={token} onOpenPost={(pid) => { setDetailPid(pid); setDetailFloor(null); }} />}
      {tab === 'account' && <AccountView token={token} user={user} setToken={setToken} refreshUser={refreshUser} config={config} setConfig={setConfig} />}
      {searchOpen && <SearchDialog query={query} setQuery={setQuery} tag={tag} setTag={setTag} onSearch={doSearch} onReset={resetFeed} onClose={() => setSearchOpen(false)} />}
      {composerOpen && <Composer token={token} config={config} onClose={() => setComposerOpen(false)} onDone={() => load({ reset: true, preserve: true, nextMode: 'latest' })} />}
      {detailPid && <Detail pid={detailPid} focusFloor={detailFloor} token={token} admin={admin} config={config} onClose={() => { setDetailPid(null); setDetailFloor(null); }} onChanged={() => load({ reset: true, preserve: true, nextMode: mode })} onTag={searchByTag} />}
    </Shell>
  );
}
