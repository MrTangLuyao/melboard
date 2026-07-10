import { get_json, API_VERSION_PARAM } from './infrastructure/functions';
import { PLANA_ROOT } from './infrastructure/const';
import { API_BASE } from './Common';
import { cache } from './cache';

export { PLANA_ROOT, API_VERSION_PARAM };

export function token_param(token) {
  return API_VERSION_PARAM() + (token ? '&user_token=' + token : '');
}

// 解码（不验签）JWT，判断是否为管理员，仅用于决定前端是否显示管理员 UI。
// 真正的权限校验在后端完成。
export function is_admin_token(token) {
  if (!token) return false;
  try {
    const seg = token.split('.')[1];
    const payload = JSON.parse(
      atob(seg.replace(/-/g, '+').replace(/_/g, '/')),
    );
    return payload.admin === true;
  } catch (e) {
    return false;
  }
}

export { get_json };

const SEARCH_PAGESIZE = 50;

// 分区（移植自新T树洞 rooms）：按 window.config.room 过滤；'all' 表示不限分区。
const room_param = () => {
  const room = window.config && window.config.room;
  return room === undefined || room === 'all' || room === '' ? '' : '&room_id=' + room;
};

const handle_response = async (response, notify = false) => {
  const json = await get_json(response);
  if (json.code !== 0) {
    if (json.msg) {
      if (notify) alert(json.msg);
      else throw new Error(json.msg);
    } else throw new Error(JSON.stringify(json));
  }
  return json;
};

const parse_replies = (replies, color_picker) =>
  replies
    .sort((a, b) => parseInt(a.cid, 10) - parseInt(b.cid, 10))
    .map((info) => {
      if (info.name) info._display_color = color_picker.get(info.name);
      info.variant = {};
      return info;
    });

export const API = {
  load_replies: async (pid, token, color_picker, cache_version) => {
    pid = parseInt(pid);
    const response = await fetch(
      API_BASE + '/api.php?action=getcomment&pid=' + pid + token_param(token),
    );
    const json = await handle_response(response);
    cache().put(pid, cache_version, json);
    json.data = parse_replies(json.data, color_picker);
    return json;
  },

  load_replies_with_cache: async (pid, token, color_picker, cache_version) => {
    pid = parseInt(pid);
    let json = await cache().get(pid, cache_version);
    if (json) {
      json.data = parse_replies(json.data, color_picker);
      return { data: json, cached: true };
    } else {
      json = await API.load_replies(pid, token, color_picker, cache_version);
      return { data: json, cached: !json };
    }
  },

  set_attention: async (pid, attention, token) => {
    const data = new URLSearchParams();
    data.append('user_token', token);
    data.append('pid', pid);
    data.append('switch', attention ? '1' : '0');
    const response = await fetch(
      API_BASE + '/api.php?action=attention' + token_param(token),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: data,
      },
    );
    // Delete cache to update `attention` on next reload
    cache().delete(pid);
    return handle_response(response, true);
  },

  set_reaction: async (pid, status, token) => {
    const data = new URLSearchParams();
    data.append('pid', pid);
    data.append('status', status);
    const response = await fetch(
      API_BASE + '/api.php?action=reaction' + token_param(token),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: data,
      },
    );
    return handle_response(response, true);
  },

  delete_post: async (pid, token) => {
    const data = new URLSearchParams();
    data.append('user_token', token);
    data.append('pid', pid);
    const response = await fetch(
      API_BASE + '/api.php?action=dodelete' + token_param(token),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: data,
      },
    );
    // 帖子已删除，清掉它的回复缓存
    cache().delete(parseInt(pid));
    return handle_response(response, true);
  },

  report: async (pid, reason, token) => {
    const data = new URLSearchParams();
    data.append('user_token', token);
    data.append('pid', pid);
    data.append('reason', reason);
    const response = await fetch(
      API_BASE + '/api.php?action=report' + token_param(token),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: data,
      },
    );
    return handle_response(response, true);
  },

  admin_ban_user: async (userId, reason, durationDays, token, postId = null) => {
    const response = await fetch(PLANA_ROOT + 'api/admin/ban-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        userId,
        reason,
        durationDays: Number(durationDays || 0),
        postId,
      }),
    });
    const json = await get_json(response);
    if (!response.ok || json.error) throw new Error(json.error || '封禁失败');
    return json;
  },

  get_list: async (page, token) => {
    const response = await fetch(
      API_BASE +
        '/api.php?action=getlist' +
        '&p=' +
        page +
        room_param() +
        token_param(token),
    );
    return await handle_response(response);
  },

  get_search: async (page, keyword, token, tag = '') => {
    const response = await fetch(
      API_BASE +
        '/api.php?action=search' +
        '&pagesize=' +
        SEARCH_PAGESIZE +
        '&page=' +
        page +
        '&keywords=' +
        encodeURIComponent(keyword || '') +
        (tag ? '&tag=' + encodeURIComponent(tag) : '') +
        room_param() +
        token_param(token),
    );
    return handle_response(response);
  },

  get_single: async (pid, token) => {
    const response = await fetch(
      API_BASE + '/api.php?action=getone' + '&pid=' + pid + token_param(token),
    );
    return handle_response(response);
  },

  get_attention: async (token) => {
    const response = await fetch(
      API_BASE + '/api.php?action=getattention' + token_param(token),
    );
    return handle_response(response);
  },

  get_announcements: async (token) => {
    const response = await fetch(
      API_BASE + '/api.php?action=getannouncement' + token_param(token),
    );
    return handle_response(response);
  },

  post_announcement: async (text, token) => {
    const data = new URLSearchParams();
    data.append('user_token', token);
    data.append('text', text);
    const response = await fetch(
      API_BASE + '/api.php?action=doannounce' + token_param(token),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: data,
      },
    );
    return handle_response(response, true);
  },

  delete_announcement: async (id, token) => {
    const data = new URLSearchParams();
    data.append('user_token', token);
    data.append('id', id);
    const response = await fetch(
      API_BASE + '/api.php?action=delannounce' + token_param(token),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: data,
      },
    );
    return handle_response(response, true);
  },
};
