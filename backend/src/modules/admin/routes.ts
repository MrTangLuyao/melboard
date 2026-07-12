import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool, withTransaction } from '../../db/pool.ts';
import { authenticate, type AuthenticatedUser } from '../auth/token-service.ts';

type Json = Record<string, any>;

function now(): number {
  return Math.floor(Date.now() / 1000);
}

function label(id: number): string {
  return `用户 #${Number(id).toString(36).toUpperCase().padStart(4, '0')}`;
}

function body(request: FastifyRequest): Json {
  return (request.body || {}) as Json;
}

function fail(reply: FastifyReply, message: string, status = 400) {
  return reply.code(status).send({ error: message });
}

async function requireAdmin(request: FastifyRequest): Promise<AuthenticatedUser> {
  const user = await authenticate(request);
  if (!user.admin) throw new Error('需要管理员权限');
  return user;
}

async function addMessage(userId: number, title: string, content: string, postId?: number) {
  await pool.query(
    'INSERT INTO system_messages(user_id,title,content,post_id,created_at) VALUES($1,$2,$3,$4,$5)',
    [userId, title, content, postId || null, now()],
  );
}

async function addEvent(type: string, actorId: number, targetId: number | null, title: string, details = '') {
  await pool.query(
    'INSERT INTO admin_events(type,actor_user_id,target_user_id,title,details,created_at) VALUES($1,$2,$3,$4,$5,$6)',
    [type, actorId, targetId, title, details, now()],
  );
}

async function banUser(admin: AuthenticatedUser, userId: number, reason: string, durationDays = 0, postId?: number) {
  const target = (await pool.query<Json>('SELECT * FROM users WHERE id=$1', [userId])).rows[0];
  if (!target) throw new Error('用户不存在');
  if (target.admin) throw new Error('不能封禁管理员账号');
  const timestamp = now();
  const cleanReason = String(reason || '').trim() || '违反社区规范';
  const until = durationDays > 0 ? timestamp + Math.ceil(durationDays * 86_400) : null;
  const duration = until ? `至 ${new Date(until * 1000).toISOString().replace('T', ' ').slice(0, 19)}` : '永久';
  await withTransaction(async (client) => {
    await client.query(
      'UPDATE users SET banned_at=$1,banned_until=$2,banned_reason=$3,banned_by_user_id=$4,updated_at=$1 WHERE id=$5',
      [timestamp, until, cleanReason.slice(0, 1000), admin.id, userId],
    );
    const reports = await client.query<{ id: number; post_id: number; reporter_user_id: number }>(
      `SELECT r.id,r.post_id,r.reporter_user_id FROM reports r JOIN posts p ON p.id=r.post_id
       WHERE p.author_user_id=$1 AND r.status='open'`,
      [userId],
    );
    if (reports.rows.length) {
      await client.query(
        `UPDATE reports SET status='accepted',handled_by_user_id=$1,handled_at=$2,resolution_note=$3
         WHERE id=ANY($4::bigint[])`,
        [admin.id, timestamp, `相关账号已被封禁（${duration}），举报自动完成。`, reports.rows.map((report) => report.id)],
      );
      for (const report of reports.rows) {
        await client.query(
          'INSERT INTO system_messages(user_id,title,content,post_id,created_at) VALUES($1,$2,$3,$4,$5)',
          [report.reporter_user_id, '举报处理通知', `你提交的 #${report.post_id} 举报已完成处理：相关账号已被封禁（${duration}）。`, report.post_id, timestamp],
        );
      }
    }
    await client.query(
      'INSERT INTO system_messages(user_id,title,content,post_id,created_at) VALUES($1,$2,$3,$4,$5)',
      [userId, '账号已被封禁', `你的账号已被封禁（${duration}）。\n原因：${cleanReason}\n封禁期间仍可浏览树洞与查看系统消息，但不能发帖、回复、关注、表态或举报。`, postId || null, timestamp],
    );
    await client.query(
      'INSERT INTO admin_events(type,actor_user_id,target_user_id,title,details,created_at) VALUES($1,$2,$3,$4,$5,$6)',
      ['ban', admin.id, userId, `${label(admin.id)} 封禁 ${label(userId)}`, `时长：${duration}；原因：${cleanReason}`, timestamp],
    );
  });
}

export async function adminRoutes(app: FastifyInstance) {
  app.post('/api/admin/overview', async (request, reply) => {
    try {
      const admin = await requireAdmin(request);
      const [stats, reports, users, events] = await Promise.all([
        pool.query<Json>(`SELECT
          (SELECT count(*) FROM reports WHERE status='open')::integer AS "openReports",
          (SELECT count(*) FROM reports)::integer AS "totalReports",
          (SELECT count(*) FROM users)::integer AS users,
          (SELECT count(*) FROM users WHERE banned_at IS NOT NULL AND (banned_until IS NULL OR banned_until>$1))::integer AS "bannedUsers",
          (SELECT count(*) FROM posts WHERE deleted_at IS NULL)::integer AS posts`, [now()]),
        pool.query<Json>(
          `SELECT r.*,p.text AS post_text,p.tag AS post_tag,p.deleted_at AS post_deleted_at,p.author_user_id,
                  u.banned_at AS author_banned_at,u.banned_until AS author_banned_until,u.banned_reason AS author_banned_reason
           FROM reports r JOIN posts p ON p.id=r.post_id JOIN users u ON u.id=p.author_user_id
           ORDER BY CASE WHEN r.status='open' THEN 0 ELSE 1 END,r.id DESC LIMIT 80`,
        ),
        pool.query<Json>(
          `SELECT u.id,u.admin,u.banned_at,u.banned_until,u.banned_reason,u.created_at,u.updated_at,
            (SELECT count(*) FROM posts p WHERE p.author_user_id=u.id AND p.deleted_at IS NULL)::integer AS post_count,
            (SELECT count(*) FROM reports r WHERE r.reporter_user_id=u.id)::integer AS report_count
           FROM users u ORDER BY u.id DESC LIMIT 120`,
        ),
        pool.query<Json>('SELECT * FROM admin_events ORDER BY id DESC LIMIT 100'),
      ]);
      return {
        admin: { id: admin.id, label: label(admin.id), admin: true },
        stats: stats.rows[0],
        reports: reports.rows.map((report) => ({
          ...report,
          reporter_label: label(report.reporter_user_id),
          author_label: label(report.author_user_id),
          author_banned_active: Boolean(report.author_banned_at && (!report.author_banned_until || report.author_banned_until > now())),
        })),
        users: users.rows.map((user) => ({
          ...user,
          label: label(user.id),
          banned_active: Boolean(user.banned_at && (!user.banned_until || user.banned_until > now())),
        })),
        events: events.rows.map((event) => ({
          ...event,
          title: String(event.title || '').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[邮箱已隐藏]'),
          details: String(event.details || '').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[邮箱已隐藏]'),
          actor_label: event.actor_user_id ? label(event.actor_user_id) : null,
          target_label: event.target_user_id ? label(event.target_user_id) : null,
        })),
      };
    } catch (error) {
      return fail(reply, (error as Error).message, 403);
    }
  });

  app.post('/api/admin/post-detail', async (request, reply) => {
    try {
      const admin = await requireAdmin(request);
      const pid = Number(body(request).pid || 0);
      const post = (await pool.query<Json>('SELECT * FROM posts WHERE id=$1', [pid])).rows[0];
      if (!post) return fail(reply, '帖子不存在', 404);
      const comments = await pool.query<Json>('SELECT * FROM comments WHERE post_id=$1 AND deleted_at IS NULL ORDER BY id ASC', [pid]);
      const count = await pool.query<Json>('SELECT count(*)::integer AS reply FROM comments WHERE post_id=$1 AND deleted_at IS NULL', [pid]);
      return {
        post: { pid: post.id, text: post.text, type: post.type, timestamp: post.created_at, tag: post.tag, reply: count.rows[0]?.reply || 0, author_user_id: post.author_user_id, author_label: label(post.author_user_id), can_ban_author: post.author_user_id !== admin.id },
        comments: comments.rows.map((comment, index) => ({ cid: comment.id, pid, floor: index + 1, text: comment.text, timestamp: comment.created_at, author_user_id: comment.author_user_id, author_label: label(comment.author_user_id), can_ban_author: comment.author_user_id !== admin.id })),
      };
    } catch (error) {
      return fail(reply, (error as Error).message, 403);
    }
  });

  app.post('/api/admin/ban-user', async (request, reply) => {
    try {
      const admin = await requireAdmin(request);
      const data = body(request);
      await banUser(admin, Number(data.userId), String(data.reason || ''), Number(data.durationDays || 0), Number(data.postId || 0) || undefined);
      return { ok: true };
    } catch (error) {
      return fail(reply, (error as Error).message);
    }
  });

  app.post('/api/admin/unban-user', async (request, reply) => {
    try {
      const admin = await requireAdmin(request);
      const userId = Number(body(request).userId || 0);
      const target = (await pool.query<Json>('SELECT * FROM users WHERE id=$1', [userId])).rows[0];
      if (!target) return fail(reply, '用户不存在', 404);
      await pool.query('UPDATE users SET banned_at=NULL,banned_until=NULL,banned_reason=NULL,banned_by_user_id=NULL,updated_at=$1 WHERE id=$2', [now(), userId]);
      await Promise.all([
        addMessage(userId, '账号封禁已解除', '你的账号封禁已解除。'),
        addEvent('unban', admin.id, userId, `${label(admin.id)} 解封 ${label(userId)}`),
      ]);
      return { ok: true };
    } catch (error) {
      return fail(reply, (error as Error).message);
    }
  });

  app.post('/api/admin/report-action', async (request, reply) => {
    try {
      const admin = await requireAdmin(request);
      const data = body(request);
      const report = (await pool.query<Json>(
        'SELECT r.*,p.author_user_id FROM reports r JOIN posts p ON p.id=r.post_id WHERE r.id=$1',
        [Number(data.reportId)],
      )).rows[0];
      if (!report) return fail(reply, '举报不存在', 404);
      if (report.status !== 'open') return fail(reply, '举报已处理', 409);
      const accepted = data.action !== 'reject';
      await pool.query(
        'UPDATE reports SET status=$1,handled_by_user_id=$2,handled_at=$3,resolution_note=$4 WHERE id=$5',
        [accepted ? 'accepted' : 'rejected', admin.id, now(), String(data.note || '').slice(0, 1000), report.id],
      );
      if (accepted && data.deletePost) await pool.query('UPDATE posts SET deleted_at=$1,updated_at=$1 WHERE id=$2', [now(), report.post_id]);
      if (accepted && data.banAuthor) await banUser(admin, report.author_user_id, data.banReason || data.note || report.reason, Number(data.durationDays || 0), report.post_id);
      await addMessage(report.reporter_user_id, '举报处理通知', accepted ? `你提交的 #${report.post_id} 举报已完成处理。` : `你提交的 #${report.post_id} 举报已被驳回。`, report.post_id);
      return { ok: true };
    } catch (error) {
      return fail(reply, (error as Error).message);
    }
  });
}
