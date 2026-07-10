import { PLANA_ROOT } from '../infrastructure/const';

export const API_BASE = PLANA_ROOT + 'services/hole/api.php';
export const IMAGE_BASE = PLANA_ROOT + 'services/hole/images/';

function debugLatency() {
  if (!import.meta.env.DEV || typeof window === 'undefined') return 0;
  const raw = new URLSearchParams(window.location.search).get('slow');
  if (raw === null) return 0;
  const parsed = Number(raw || 1400);
  return Number.isFinite(parsed) ? Math.max(300, Math.min(parsed, 5000)) : 1400;
}

async function request(input, init) {
  const response = await fetch(input, init);
  const latency = debugLatency();
  if (latency) {
    await new Promise((resolve) => window.setTimeout(resolve, latency));
  }
  return response;
}

export function decodeToken(token) {
  if (!token) return null;
  try {
    const payload = token.split('.')[1];
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
  } catch (error) {
    return null;
  }
}

export function isAdminToken(token) {
  const payload = decodeToken(token);
  return !!(payload && payload.admin);
}

async function readJson(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || data.msg || '请求失败');
  return data;
}

function formBody(fields) {
  const data = new URLSearchParams();
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null) data.append(key, value);
  });
  return data;
}

async function hole(action, token, { params = {}, body = null } = {}) {
  const url = new URL(API_BASE);
  url.searchParams.set('action', action);
  url.searchParams.set('v', Date.now());
  if (token) url.searchParams.set('user_token', token);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  });
  const response = await request(url.toString(), {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
    body,
  });
  const data = await response.json();
  if (data.code !== 0) throw new Error(data.msg || '请求失败');
  return data;
}

export const RedesignAPI = {
  async login(email, password) {
    return readJson(
      await request(PLANA_ROOT + 'api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }),
    );
  },

  async register(email, password, verificationCode = '') {
    return readJson(
      await request(PLANA_ROOT + 'api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, verificationCode }),
      }),
    );
  },

  async sendCode(email, purpose = 'register') {
    return readJson(
      await request(PLANA_ROOT + 'api/send-verification-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, purpose }),
      }),
    );
  },

  async me(token) {
    return readJson(
      await request(PLANA_ROOT + 'api/me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
  },

  async changePassword(token, currentPassword, newPassword) {
    return readJson(
      await request(PLANA_ROOT + 'api/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, currentPassword, newPassword }),
      }),
    );
  },

  list(page, token, room = '') {
    return hole('getlist', token, { params: { p: page, room_id: room } });
  },

  search(page, keyword, tag, token, room = '') {
    return hole('search', token, {
      params: { page, keywords: keyword || '', tag: tag || '', room_id: room },
    });
  },

  single(pid, token) {
    return hole('getone', token, { params: { pid } });
  },

  comments(pid, token) {
    return hole('getcomment', token, { params: { pid } });
  },

  attention(token) {
    return hole('getattention', token);
  },

  setAttention(pid, enabled, token) {
    return hole('attention', token, {
      body: formBody({ user_token: token, pid, switch: enabled ? '1' : '0' }),
    });
  },

  react(pid, status, token) {
    return hole('reaction', token, {
      body: formBody({ pid, status }),
    });
  },

  report(pid, reason, token) {
    return hole('report', token, {
      body: formBody({ user_token: token, pid, reason }),
    });
  },

  deletePost(pid, token) {
    return hole('dodelete', token, {
      body: formBody({ user_token: token, pid }),
    });
  },

  comment(pid, text, token) {
    return hole('docomment', token, {
      body: formBody({ user_token: token, pid, text }),
    });
  },

  validateRefs(text, token) {
    return hole('validaterefs', token, {
      body: formBody({ user_token: token, text }),
    });
  },

  post({ text, tag, imageBase64, room }, token) {
    return hole('dopost', token, {
      body: formBody({
        user_token: token,
        text,
        tag,
        room_id: room || 0,
        type: imageBase64 ? 'image' : 'text',
        data: imageBase64 || undefined,
      }),
    });
  },

  announcements(token) {
    return hole('getannouncement', token);
  },

  postAnnouncement(text, token) {
    return hole('doannounce', token, {
      body: formBody({ user_token: token, text }),
    });
  },

  editAnnouncement(id, text, token) {
    return hole('editannounce', token, {
      body: formBody({ user_token: token, id, text }),
    });
  },

  deleteAnnouncement(id, token) {
    return hole('delannounce', token, {
      body: formBody({ user_token: token, id }),
    });
  },

  async messages(token) {
    return readJson(
      await request(
        PLANA_ROOT +
          'api_xmcp/hole/system_msg?user_token=' +
          encodeURIComponent(token),
      ),
    );
  },

  async admin(endpoint, token, body = {}) {
    return readJson(
      await request(PLANA_ROOT + 'api/admin/' + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, token }),
      }),
    );
  },
};
