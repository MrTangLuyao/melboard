import React, { useEffect, useRef, useState } from 'react';
import { Markdown } from '../Markdown';
import { MelbourneLoginModal } from '../MelbourneLoginModal';
import treeholeLogo from '../infrastructure/appicon/melbourne-treehole.svg';
import { RedesignAPI } from './api';
import { ToggleSwitch } from './ToggleSwitch';
import './redesign.css';

const TOKEN_KEY = 'TOKEN';

function formatTime(ts) {
  if (!ts) return '-';
  return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false });
}

function AdminLogin({ onDone }) {
  const [loginOpen, setLoginOpen] = useState(true);
  const [status, setStatus] = useState('');

  const enterAdmin = async (nextToken) => {
    setStatus('');
    try {
      if (!nextToken) throw new Error('请输入管理员账号');
      const overview = await RedesignAPI.admin('overview', nextToken);
      localStorage.setItem('PLANA_ADMIN_TOKEN', nextToken);
      localStorage.setItem(TOKEN_KEY, nextToken);
      onDone(nextToken, overview);
    } catch (error) {
      setStatus(error.message);
      throw error;
    }
  };

  return (
    <main className="r-auth r-auth-gate r-admin-login">
      <section className="r-auth-copy">
        <div className="r-mark"><img src={treeholeLogo} alt="" /></div>
        <h1>墨大树洞管理</h1>
        <p>管理员使用同一套登录入口进入管理页。</p>
        <button className="r-primary" onClick={() => setLoginOpen(true)}>管理登录</button>
        {!!status && <p className="r-status">{status}</p>}
      </section>
      {loginOpen && (
        <MelbourneLoginModal
          onSuccess={enterAdmin}
          onClose={() => setLoginOpen(false)}
        />
      )}
    </main>
  );
}

function AdminShell({ tab, setTab, data, reload, logout, children }) {
  const tabs = [
    ['announcements', '公告'],
    ['reports', '举报'],
    ['pid', 'PID'],
    ['users', '用户'],
    ['events', '事件'],
  ];
  const stats = data.stats || {};
  return (
    <main className="r-admin">
      <header className="r-admin-head">
        <div>
          <h1>管理台</h1>
          <p>{stats.openReports || 0} 个待处理举报 · {stats.bannedUsers || 0} 个封禁账号 · {stats.posts || 0} 条可见帖子</p>
        </div>
        <div className="r-admin-actions">
          <button className="r-soft" onClick={reload}>刷新</button>
          <button className="r-soft" onClick={logout}>退出</button>
        </div>
      </header>
      <nav className="r-admin-tabs">
        {tabs.map(([key, label]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      {children}
    </main>
  );
}

function AnnouncementsPane({ token }) {
  const [items, setItems] = useState([]);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editingText, setEditingText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const data = await RedesignAPI.announcements(token);
    setItems(data.data || []);
  };

  useEffect(() => {
    load().catch((error) => alert(error.message));
  }, [token]);

  const submit = async (event) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await RedesignAPI.postAnnouncement(text, token);
      setDraft('');
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (item) => {
    setEditingId(item.id);
    setEditingText(item.text || '');
  };

  const saveEdit = async (id) => {
    const text = editingText.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await RedesignAPI.editAnnouncement(id, text, token);
      setEditingId(null);
      setEditingText('');
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    if (!window.confirm('删除这条公告？')) return;
    setBusy(true);
    try {
      await RedesignAPI.deleteAnnouncement(id, token);
      await load();
    } catch (error) {
      alert(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="r-admin-announcements">
      <form className="r-admin-announcement-compose" onSubmit={submit}>
        <textarea
          value={draft}
          maxLength={1000}
          placeholder="写一条公告，发布后会出现在新版和经典版首页"
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="r-admin-row">
          <button className="r-primary" disabled={busy || !draft.trim()}>发布公告</button>
        </div>
      </form>
      <div className="r-admin-list">
        {items.map((item) => (
          <article className="r-admin-report r-admin-announcement" key={item.id}>
            <header>
              <span className="r-pid">公告 #{item.id}</span>
              <time>{formatTime(item.timestamp)}</time>
            </header>
            {editingId === item.id ? (
              <div className="r-admin-announcement-edit">
                <textarea value={editingText} maxLength={1000} onChange={(event) => setEditingText(event.target.value)} />
                <div className="r-admin-row">
                  <button className="r-primary" disabled={busy || !editingText.trim()} onClick={() => saveEdit(item.id)}>保存</button>
                  <button type="button" className="r-soft" onClick={() => setEditingId(null)}>取消</button>
                </div>
              </div>
            ) : (
              <>
                <p className="r-admin-announcement-text">{item.text}</p>
                <div className="r-admin-row">
                  <button className="r-soft" onClick={() => startEdit(item)}>编辑</button>
                  <button className="r-soft danger" onClick={() => remove(item.id)}>删除</button>
                </div>
              </>
            )}
          </article>
        ))}
        {!items.length && <div className="r-empty">暂无公告</div>}
      </div>
    </section>
  );
}

function ReportItem({ report, token, reload, openPid }) {
  const [note, setNote] = useState(report.resolution_note || '');
  const [deletePost, setDeletePost] = useState(true);
  const [durationDays, setDurationDays] = useState('');
  const [reason, setReason] = useState('');
  const isOpen = report.status === 'open';

  const act = async (accepted) => {
    try {
      await RedesignAPI.admin('report-action', token, {
        reportId: report.id,
        action: accepted ? 'accept' : 'reject',
        note,
        deletePost,
        banAuthor: accepted,
        durationDays: Number(durationDays || 0),
        banReason: reason,
      });
      await reload();
    } catch (error) {
      alert(error.message);
    }
  };

  return (
    <article className="r-admin-report">
      <header>
        <button className="r-pid" onClick={() => openPid(report.post_id)}>#{report.post_id}</button>
        <span className={'r-state ' + report.status}>{report.status === 'accepted' ? '已接受' : report.status === 'rejected' ? '已驳回' : '待处理'}</span>
        {report.post_deleted_at && <span className="r-state rejected">已删帖</span>}
        {report.author_banned_active && <span className="r-state rejected">作者已封禁</span>}
        <time>{formatTime(report.created_at)}</time>
      </header>
      <p className="r-muted">举报人 {report.reporter_label} · 作者 {report.author_label} · 标签 {report.post_tag || '无'}</p>
      <p><b>理由：</b>{report.reason}</p>
      <div className="r-preview"><Markdown text={report.post_text} /></div>
      {isOpen && (
        <div className="r-report-form">
          <textarea value={note} placeholder="处理备注" onChange={(event) => setNote(event.target.value)} />
          <div className="r-report-controls">
            <div className="r-setting-switch r-report-delete-setting">
              <span>
                <b>删除被举报帖子</b>
                <small>接受举报后同时删除帖子</small>
              </span>
              <ToggleSwitch checked={deletePost} label="删除被举报帖子" onChange={setDeletePost} />
            </div>
            <input type="number" min="0" value={durationDays} placeholder="封禁天数，0 为永久" onChange={(event) => setDurationDays(event.target.value)} />
            <input value={reason} placeholder="封禁原因，默认使用举报理由" onChange={(event) => setReason(event.target.value)} />
          </div>
          <div className="r-admin-row">
            <button className="r-primary danger" onClick={() => act(true)}>接受并封禁</button>
            <button className="r-soft" onClick={() => act(false)}>驳回</button>
          </div>
        </div>
      )}
    </article>
  );
}

function ReportsPane({ data, token, reload, openPid }) {
  const open = (data.reports || []).filter((report) => report.status === 'open');
  const done = (data.reports || []).filter((report) => report.status !== 'open');
  const reports = open.concat(done);
  return (
    <section className="r-admin-list">
      {reports.map((report) => <ReportItem key={report.id} report={report} token={token} reload={reload} openPid={openPid} />)}
      {!reports.length && <div className="r-empty">暂无举报</div>}
    </section>
  );
}

function PidPane({ token, initialPid }) {
  const [pid, setPid] = useState(initialPid || '');
  const [detail, setDetail] = useState(null);
  const inputRef = useRef(null);

  const load = async (target = pid) => {
    const current = String(target || inputRef.current?.value || '').trim();
    if (!current) return;
    try {
      setPid(current);
      setDetail(await RedesignAPI.admin('post-detail', token, { pid: Number(current) }));
    } catch (error) {
      alert(error.message);
    }
  };

  useEffect(() => {
    if (initialPid) load(initialPid);
  }, [initialPid]);

  const ban = async (userId, postId) => {
    const reason = window.prompt('封禁原因', '违反社区规范');
    if (reason === null) return;
    const days = window.prompt('封禁天数，留空或 0 为永久', '');
    if (days === null) return;
    try {
      await RedesignAPI.admin('ban-user', token, { userId, reason, durationDays: Number(days || 0), postId });
      alert('已封禁');
      await load(pid);
    } catch (error) {
      alert(error.message);
    }
  };

  return (
    <section className="r-admin-pid">
      <div className="r-search">
        <input ref={inputRef} value={pid} placeholder="输入 PID" onChange={(event) => setPid(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && load(event.currentTarget.value)} />
        <button className="r-primary" onClick={() => load()}>查询</button>
        <button className="r-soft" onClick={() => pid && window.open('/?pid=' + encodeURIComponent(pid), '_blank')}>前台打开</button>
      </div>
      {detail && detail.post && (
        <article className="r-admin-report">
          <header>
            <span className="r-pid">#{detail.post.pid}</span>
            <span>{detail.post.author_label}</span>
            <time>{formatTime(detail.post.timestamp)}</time>
          </header>
          <div className="r-preview"><Markdown text={detail.post.text} /></div>
          {detail.post.can_ban_author && <button className="r-primary danger" onClick={() => ban(detail.post.author_user_id, detail.post.pid)}>封禁作者</button>}
          <h2>回复</h2>
          {(detail.comments || []).map((comment) => (
            <article className="r-admin-comment" key={comment.cid}>
              <header>
                <span>#{comment.cid}</span>
                <span>{comment.author_label || '回复者'}</span>
                <time>{formatTime(comment.timestamp)}</time>
              </header>
              <Markdown text={comment.text} />
              {comment.can_ban_author && <button className="r-soft danger" onClick={() => ban(comment.author_user_id, detail.post.pid)}>封禁该回复者</button>}
            </article>
          ))}
        </article>
      )}
    </section>
  );
}

function UsersPane({ data, token, reload }) {
  const [query, setQuery] = useState('');
  const users = (data.users || []).filter((user) => {
    const q = query.trim().toLowerCase();
    return !q || String(user.id).includes(q) || String(user.label).toLowerCase().includes(q);
  });

  const ban = async (userId) => {
    const reason = window.prompt('封禁原因', '违反社区规范');
    if (reason === null) return;
    const days = window.prompt('封禁天数，留空或 0 为永久', '');
    if (days === null) return;
    await RedesignAPI.admin('ban-user', token, { userId, reason, durationDays: Number(days || 0) });
    await reload();
  };

  const unban = async (userId) => {
    if (!window.confirm('解除封禁？')) return;
    await RedesignAPI.admin('unban-user', token, { userId });
    await reload();
  };

  return (
    <section>
      <div className="r-search"><input value={query} placeholder="搜索匿名编号或 ID" onChange={(event) => setQuery(event.target.value)} /></div>
      <div className="r-users">
        {users.map((user) => (
          <article className="r-user" key={user.id}>
            <header>
              <b>{user.label}</b>
              <span className={user.admin ? 'r-state accepted' : user.banned_active ? 'r-state rejected' : 'r-state accepted'}>{user.admin ? '管理员' : user.banned_active ? '已封禁' : '正常'}</span>
            </header>
            <p>ID {user.id} · 发帖 {user.post_count} · 举报 {user.report_count} · {formatTime(user.created_at)}</p>
            {user.banned_reason && <p>{user.banned_reason}</p>}
            {!user.admin && <button className={user.banned_active ? 'r-soft' : 'r-soft danger'} onClick={() => user.banned_active ? unban(user.id) : ban(user.id)}>{user.banned_active ? '解封' : '封禁'}</button>}
          </article>
        ))}
      </div>
    </section>
  );
}

function EventsPane({ data }) {
  return (
    <section className="r-admin-list">
      {(data.events || []).map((event) => (
        <article className="r-event" key={event.id}>
          <header>
            <b>{event.title}</b>
            <time>{formatTime(event.created_at)}</time>
          </header>
          <p>{event.type}</p>
          {event.details && <p>{event.details}</p>}
        </article>
      ))}
      {!(data.events || []).length && <div className="r-empty">暂无事件</div>}
    </section>
  );
}

export function RedesignAdmin() {
  const [token, setToken] = useState(localStorage.getItem('PLANA_ADMIN_TOKEN') || localStorage.getItem(TOKEN_KEY) || '');
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('announcements');
  const [lookupPid, setLookupPid] = useState('');

  const reload = async (nextToken = token) => {
    if (!nextToken) return;
    const overview = await RedesignAPI.admin('overview', nextToken);
    setData(overview);
  };

  useEffect(() => {
    if (token) reload().catch(() => setData(null));
  }, []);

  if (!data) {
    return <AdminLogin onDone={(nextToken, overview) => { setToken(nextToken); setData(overview); }} />;
  }

  return (
    <AdminShell
      tab={tab}
      setTab={setTab}
      data={data}
      reload={() => reload()}
      logout={() => {
        localStorage.removeItem('PLANA_ADMIN_TOKEN');
        localStorage.removeItem(TOKEN_KEY);
        setToken('');
        setData(null);
      }}
    >
      {tab === 'announcements' && <AnnouncementsPane token={token} />}
      {tab === 'reports' && <ReportsPane data={data} token={token} reload={reload} openPid={(pid) => { setLookupPid(String(pid)); setTab('pid'); }} />}
      {tab === 'pid' && <PidPane token={token} initialPid={lookupPid} />}
      {tab === 'users' && <UsersPane data={data} token={token} reload={reload} />}
      {tab === 'events' && <EventsPane data={data} />}
    </AdminShell>
  );
}
