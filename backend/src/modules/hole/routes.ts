import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool, withTransaction } from '../../db/pool.ts';
import {
  assertWritable,
  authenticate,
  optionalAuthenticate,
  type AuthenticatedUser,
} from '../auth/token-service.ts';
import { saveCompressedImage } from '../images/image-service.ts';

type Row = Record<string, any>;
type ResolvedReference = {
  raw: string;
  pid: number;
  floor: number | null;
  type: string;
  valid: boolean;
  reason?: string;
  targetUserId?: number;
  targetPostId?: number;
  targetCommentId?: number;
};

const PAGE_SIZE = 20;

function now(): number {
  return Math.floor(Date.now() / 1000);
}

function ok(reply: FastifyReply, payload: Row = {}) {
  return reply.send({ code: 0, ...payload });
}

function fail(reply: FastifyReply, message: string, status = 200) {
  return reply.code(status).send({ code: 1, msg: message });
}

function queryOf(request: FastifyRequest): Row {
  return (request.query || {}) as Row;
}

function bodyOf(request: FastifyRequest): Row {
  return (request.body || {}) as Row;
}

function label(id: number): string {
  return `用户 #${Number(id).toString(36).toUpperCase().padStart(4, '0')}`;
}

async function postById(id: unknown, includeDeleted = false): Promise<Row | null> {
  const result = await pool.query(
    `SELECT * FROM posts WHERE id=$1 ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    [Number(id)],
  );
  return result.rows[0] || null;
}

async function counters(postId: number, userId?: number) {
  const result = await pool.query<{
    reply: number; likenum: number; up_votes: number; down_votes: number; reaction_status: number;
  }>(
    `SELECT
      (SELECT count(*) FROM comments WHERE post_id=$1 AND deleted_at IS NULL)::integer AS reply,
      (SELECT count(*) FROM attentions WHERE post_id=$1)::integer AS likenum,
      (SELECT count(*) FROM reactions WHERE post_id=$1 AND status=1)::integer AS up_votes,
      (SELECT count(*) FROM reactions WHERE post_id=$1 AND status=-1)::integer AS down_votes,
      COALESCE((SELECT status FROM reactions WHERE post_id=$1 AND user_id=$2),0)::integer AS reaction_status`,
    [postId, userId || null],
  );
  return result.rows[0]!;
}

async function publicPost(post: Row, viewer: AuthenticatedUser | null) {
  const count = await counters(post.id, viewer?.id);
  const result: Row = {
    pid: post.id,
    text: post.text,
    type: post.type,
    url: post.media_path || undefined,
    timestamp: post.created_at,
    likenum: count.likenum,
    reply: count.reply,
    tag: post.tag || null,
    room_id: post.room_id || 0,
    up_votes: count.up_votes,
    down_votes: count.down_votes,
    reaction_status: count.reaction_status,
    can_delete: Boolean(viewer && (viewer.admin || viewer.id === post.author_user_id)),
  };
  if (viewer?.admin) {
    result.author_user_id = post.author_user_id;
    result.author_label = label(post.author_user_id);
    result.can_ban_author = viewer.id !== post.author_user_id;
  }
  return result;
}

function publicComment(comment: Row, viewer: AuthenticatedUser | null, floor: number) {
  const result: Row = {
    cid: comment.id,
    pid: comment.post_id,
    floor,
    text: comment.text,
    timestamp: comment.created_at,
    tag: comment.tag || null,
    type: comment.type,
  };
  if (viewer?.admin) {
    result.author_user_id = comment.author_user_id;
    result.author_label = label(comment.author_user_id);
    result.can_ban_author = viewer.id !== comment.author_user_id;
  }
  return result;
}

async function mapPosts(rows: Row[], viewer: AuthenticatedUser | null) {
  return Promise.all(rows.map((post) => publicPost(post, viewer)));
}

async function listPosts(viewer: AuthenticatedUser | null, query: Row, followed = false) {
  const page = Math.max(1, Number(query.p || query.page || 1));
  const values: unknown[] = [];
  const filters = ['p.deleted_at IS NULL'];
  if (query.room_id !== undefined && query.room_id !== '' && query.room_id !== 'all') {
    values.push(Number(query.room_id));
    filters.push(`p.room_id=$${values.length}`);
  }
  const cleanTag = String(query.tag || '').trim().replace(/^#+/, '').slice(0, 16);
  if (cleanTag) {
    values.push(cleanTag);
    filters.push(`lower(p.tag)=lower($${values.length})`);
  }
  let join = '';
  if (followed && viewer) {
    values.push(viewer.id);
    join = `JOIN attentions a ON a.post_id=p.id AND a.user_id=$${values.length}`;
  }
  values.push(PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const result = await pool.query(
    `SELECT p.* FROM posts p ${join} WHERE ${filters.join(' AND ')}
     ORDER BY ${followed ? 'a.created_at' : 'p.id'} DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return mapPosts(result.rows, viewer);
}

function parseReferences(text: string) {
  const refs: Array<{ raw: string; pid: number; floor: number | null; type: string }> = [];
  const seen = new Set<string>();
  const re = /(^|[\s(（[【])(#(\d+)(?:(##|#)(\d+))?)(?=$|[\s).,，。;；:：!?！？)）\]】])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const raw = match[2]!;
    const pid = Number(match[3]);
    const separator = match[4] || '';
    const floor = match[5] ? Number(match[5]) : null;
    const type = separator === '#' ? 'malformed' : floor ? 'comment' : 'post';
    const key = `${type}:${pid}:${floor || ''}:${raw}`;
    if (!seen.has(key)) {
      refs.push({ raw, pid, floor, type });
      seen.add(key);
    }
  }
  return refs;
}

async function resolveReferences(text: string): Promise<ResolvedReference[]> {
  return Promise.all(parseReferences(text).map(async (ref) => {
    if (ref.type === 'malformed') return { ...ref, valid: false, reason: '回复楼层引用需要使用两个 #，例如 #10001##3' };
    const post = await postById(ref.pid);
    if (!post) return { ...ref, valid: false, reason: '树洞不存在' };
    if (!ref.floor) return { ...ref, valid: true, targetUserId: post.author_user_id, targetPostId: post.id };
    const comment = await pool.query(
      'SELECT * FROM comments WHERE post_id=$1 AND deleted_at IS NULL ORDER BY id ASC LIMIT 1 OFFSET $2',
      [post.id, Math.max(0, ref.floor - 1)],
    );
    const target = comment.rows[0];
    return target
      ? { ...ref, valid: true, targetUserId: target.author_user_id, targetPostId: post.id, targetCommentId: target.id }
      : { ...ref, valid: false, reason: '回复楼层不存在' };
  }));
}

function replyReferenceKeys(text: string): Set<string> {
  const keys = new Set<string>();
  const re = /RE\s*[:：]\s*(#\d+(?:##?\d+)?)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) keys.add(match[1]!);
  return keys;
}

async function message(
  userId: number,
  title: string,
  content: string,
  postId?: number,
  client: { query: (text: string, values?: unknown[]) => Promise<unknown> } = pool,
) {
  await client.query(
    'INSERT INTO system_messages(user_id,title,content,post_id,created_at) VALUES($1,$2,$3,$4,$5)',
    [userId, title, content, postId || null, now()],
  );
}

async function requireWritable(request: FastifyRequest): Promise<AuthenticatedUser> {
  const user = await authenticate(request);
  assertWritable(user);
  return user;
}

export async function holeRoutes(app: FastifyInstance) {
  app.all('/services/hole/api.php', async (request, reply) => {
    const query = queryOf(request);
    const body = bodyOf(request);
    const action = String(query.action || '');
    let viewer: AuthenticatedUser | null = null;
    try {
      viewer = await optionalAuthenticate(request);
    } catch (error) {
      if (!['getlist', 'getcomment', 'getone', 'search', 'getannouncement'].includes(action)) {
        return fail(reply, (error as Error).message);
      }
    }

    if (action === 'getlist') return ok(reply, { data: await listPosts(viewer, query), timestamp: now() });

    if (action === 'search') {
      const keyword = String(query.keywords || '').trim();
      if (!keyword) return ok(reply, { data: await listPosts(viewer, query), timestamp: now() });
      const pid = /^#?(\d+)$/.exec(keyword);
      if (pid) {
        const post = await postById(pid[1]);
        return ok(reply, { data: post ? [await publicPost(post, viewer)] : [], timestamp: now() });
      }
      const tokens = keyword.toLowerCase().split(/\s+/).filter(Boolean);
      const result = await pool.query<Row>(
        `SELECT DISTINCT p.* FROM posts p LEFT JOIN comments c ON c.post_id=p.id AND c.deleted_at IS NULL
         WHERE p.deleted_at IS NULL AND ${tokens.map((_, index) => `(lower(p.text || ' ' || COALESCE(c.text,'')) LIKE $${index + 1})`).join(' AND ')}
         ORDER BY p.id DESC LIMIT 50`,
        tokens.map((token) => `%${token}%`),
      );
      const start = (Math.max(1, Number(query.page || 1)) - 1) * PAGE_SIZE;
      return ok(reply, { data: await mapPosts(result.rows.slice(start, start + PAGE_SIZE), viewer), timestamp: now() });
    }

    if (action === 'getone') {
      const post = await postById(query.pid);
      return post ? ok(reply, { data: await publicPost(post, viewer) }) : fail(reply, '没有这条树洞');
    }

    if (action === 'getcomment') {
      const post = await postById(query.pid);
      if (!post) return ok(reply, { data: [], attention: 0 });
      const comments = await pool.query('SELECT * FROM comments WHERE post_id=$1 AND deleted_at IS NULL ORDER BY id ASC', [post.id]);
      const attention = viewer
        ? (await pool.query('SELECT 1 FROM attentions WHERE post_id=$1 AND user_id=$2', [post.id, viewer.id])).rowCount ? 1 : 0
        : 0;
      return ok(reply, { data: comments.rows.map((comment, index) => publicComment(comment, viewer, index + 1)), attention });
    }

    if (action === 'validaterefs') {
      if (!viewer) return fail(reply, '请先登录');
      const refs = await resolveReferences(String(body.text || query.text || ''));
      return ok(reply, { data: refs, invalid: refs.filter((ref) => !ref.valid) });
    }

    if (action === 'getattention') {
      if (!viewer) return fail(reply, '请先登录');
      return ok(reply, { data: await listPosts(viewer, query, true) });
    }

    if (action === 'getannouncement') {
      const result = await pool.query('SELECT id,text,created_at AS timestamp FROM announcements WHERE deleted_at IS NULL ORDER BY id DESC');
      return ok(reply, { data: result.rows });
    }

    let user: AuthenticatedUser;
    try {
      user = await requireWritable(request);
    } catch (error) {
      return fail(reply, (error as Error).message);
    }

    if (action === 'dopost') {
      const text = String(body.text || '').trim();
      if (!text) return fail(reply, '内容不能为空');
      if (!user.admin) {
        const recent = await pool.query<{ count: number }>('SELECT count(*)::integer AS count FROM posts WHERE author_user_id=$1 AND created_at >= $2', [user.id, now() - 60]);
        if ((recent.rows[0]?.count || 0) >= 2) return fail(reply, '发帖太频繁了，请稍后再试。每分钟最多发表 2 条。');
      }
      let image: Awaited<ReturnType<typeof saveCompressedImage>> | null = null;
      try {
        if (body.type === 'image' && body.data) image = await saveCompressedImage(String(body.data));
      } catch (error) {
        return fail(reply, (error as Error).message);
      }
      const cleanTag = String(body.tag || '').trim().replace(/^#+/, '').slice(0, 16) || null;
      const inserted = await pool.query<{ id: number }>(
        `INSERT INTO posts(author_user_id,text,type,media_path,media_bytes,media_width,media_height,room_id,tag,created_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id`,
        [user.id, text.slice(0, 10_000), image ? 'image' : 'text', image?.filename || null, image?.bytes || null, image?.width || null, image?.height || null, Number(body.room_id || 0), cleanTag, now()],
      );
      return ok(reply, { data: inserted.rows[0]!.id, pid: inserted.rows[0]!.id });
    }

    if (action === 'docomment') {
      const post = await postById(body.pid || query.pid);
      const text = String(body.text || '').trim();
      if (!post) return fail(reply, '树洞不存在');
      if (!text) return fail(reply, '回复不能为空');
      const directReplyKeys = replyReferenceKeys(text);
      const directReplies = (await resolveReferences(text)).filter(
        (reference) => directReplyKeys.has(reference.raw) && reference.valid && reference.targetUserId,
      );
      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO comments(post_id,author_user_id,text,type,tag,created_at) VALUES($1,$2,$3,'text',NULL,$4)`,
          [post.id, user.id, text.slice(0, 10_000), now()],
        );
        const notified = new Set<number>([user.id]);
        const notify = async (userId: number, title: string, content: string) => {
          if (!userId || notified.has(userId)) return;
          notified.add(userId);
          await message(userId, title, content, post.id, client);
        };
        await notify(post.author_user_id, '你的树洞有新回复', `你发布的 #${post.id} 收到了新的回复。`);
        for (const reference of directReplies) {
          await notify(
            reference.targetUserId!,
            reference.floor ? '有人回复了你的回复' : '有人回复了你的树洞',
            reference.floor
              ? `你在 #${reference.pid} 的第 ${reference.floor} 条回复收到了新的回复。`
              : `你发布的 #${reference.pid} 收到了新的回复。`,
          );
        }
        const watchers = await client.query<{ user_id: number }>('SELECT user_id FROM attentions WHERE post_id=$1', [post.id]);
        for (const watcher of watchers.rows) await notify(watcher.user_id, '关注的树洞有新回复', `你关注的 #${post.id} 收到了新的回复。`);
      });
      return ok(reply, { msg: 'ok' });
    }

    const post = ['attention', 'reaction', 'dodelete', 'report'].includes(action)
      ? await postById(body.pid || query.pid)
      : null;
    if (['attention', 'reaction', 'dodelete', 'report'].includes(action) && !post) return fail(reply, '树洞不存在');

    if (action === 'attention') {
      if (String(body.switch || query.switch || '') === '1') {
        await pool.query('INSERT INTO attentions(user_id,post_id,created_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [user.id, post!.id, now()]);
      } else await pool.query('DELETE FROM attentions WHERE user_id=$1 AND post_id=$2', [user.id, post!.id]);
      return ok(reply, { msg: 'ok' });
    }

    if (action === 'reaction') {
      const status = Number(body.status || 0);
      if (status === 0) await pool.query('DELETE FROM reactions WHERE user_id=$1 AND post_id=$2', [user.id, post!.id]);
      else if (status === 1 || status === -1) await pool.query(
        `INSERT INTO reactions(user_id,post_id,status,created_at,updated_at) VALUES($1,$2,$3,$4,$4)
         ON CONFLICT(user_id,post_id) DO UPDATE SET status=EXCLUDED.status,updated_at=EXCLUDED.updated_at`,
        [user.id, post!.id, status, now()],
      );
      else return fail(reply, '无效的表态');
      const count = await counters(post!.id, user.id);
      return ok(reply, { data: { up_votes: count.up_votes, down_votes: count.down_votes, reaction_status: count.reaction_status } });
    }

    if (action === 'dodelete') {
      if (!user.admin && post!.author_user_id !== user.id) return fail(reply, '只能删除自己发布的树洞');
      await pool.query('UPDATE posts SET deleted_at=$1,updated_at=$1 WHERE id=$2', [now(), post!.id]);
      return ok(reply, { msg: 'ok' });
    }

    if (action === 'report') {
      const reason = String(body.reason || '').trim() || '未填写原因';
      await pool.query('INSERT INTO reports(reporter_user_id,post_id,reason,created_at) VALUES($1,$2,$3,$4)', [user.id, post!.id, reason.slice(0, 1000), now()]);
      return ok(reply, { msg: 'ok' });
    }

    if (action === 'doannounce' || action === 'editannounce' || action === 'delannounce') {
      if (!user.admin) return fail(reply, '仅管理员可管理公告');
      if (action === 'doannounce') {
        const text = String(body.text || '').trim();
        if (!text) return fail(reply, '公告内容不能为空');
        const inserted = await pool.query<{ id: number }>('INSERT INTO announcements(text,author_user_id,created_at) VALUES($1,$2,$3) RETURNING id', [text.slice(0, 1000), user.id, now()]);
        return ok(reply, { data: { id: inserted.rows[0]!.id, text: text.slice(0, 1000), timestamp: now() } });
      }
      if (action === 'editannounce') {
        const text = String(body.text || '').trim();
        const result = await pool.query('UPDATE announcements SET text=$1 WHERE id=$2 AND deleted_at IS NULL', [text.slice(0, 1000), Number(body.id)]);
        return result.rowCount ? ok(reply, { msg: 'ok' }) : fail(reply, '公告不存在或已删除');
      }
      await pool.query('UPDATE announcements SET deleted_at=$1 WHERE id=$2', [now(), Number(body.id)]);
      return ok(reply, { msg: 'ok' });
    }

    return fail(reply, `unknown action: ${action}`);
  });
}
