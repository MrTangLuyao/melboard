import { pool } from '../../db/pool.ts';

export type PostListOptions = {
  userId?: number;
  roomId?: number;
  tag?: string;
  limit?: number;
  offset?: number;
};

export async function listPosts(options: PostListOptions = {}) {
  const limit = Math.min(Math.max(options.limit || 20, 1), 50);
  const offset = Math.max(options.offset || 0, 0);
  const result = await pool.query(
    `SELECT p.*,
            COALESCE(c.reply_count, 0)::integer AS reply_count,
            COALESCE(a.attention_count, 0)::integer AS attention_count,
            COALESCE(r.score, 0)::integer AS score,
            (mine.user_id IS NOT NULL) AS followed
     FROM posts p
     LEFT JOIN LATERAL (
       SELECT count(*) AS reply_count FROM comments
       WHERE post_id = p.id AND deleted_at IS NULL
     ) c ON TRUE
     LEFT JOIN LATERAL (
       SELECT count(*) AS attention_count FROM attentions WHERE post_id = p.id
     ) a ON TRUE
     LEFT JOIN LATERAL (
       SELECT COALESCE(sum(status), 0) AS score FROM reactions WHERE post_id = p.id
     ) r ON TRUE
     LEFT JOIN attentions mine ON mine.post_id = p.id AND mine.user_id = $1
     WHERE p.deleted_at IS NULL
       AND ($2::integer IS NULL OR p.room_id = $2)
       AND ($3::text IS NULL OR lower(p.tag) = lower($3))
     ORDER BY p.id DESC
     LIMIT $4 OFFSET $5`,
    [options.userId || null, options.roomId ?? null, options.tag || null, limit, offset],
  );
  return result.rows;
}
