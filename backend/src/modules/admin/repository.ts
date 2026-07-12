import { pool } from '../../db/pool.ts';

export async function adminOverview() {
  const result = await pool.query<{
    users: number;
    visible_posts: number;
    open_reports: number;
    banned_users: number;
  }>(
    `SELECT
       (SELECT count(*) FROM users)::integer AS users,
       (SELECT count(*) FROM posts WHERE deleted_at IS NULL)::integer AS visible_posts,
       (SELECT count(*) FROM reports WHERE status = 'open')::integer AS open_reports,
       (SELECT count(*) FROM users
        WHERE banned_at IS NOT NULL
          AND (banned_until IS NULL OR banned_until > extract(epoch FROM now())))::integer
        AS banned_users`,
  );
  return result.rows[0];
}
