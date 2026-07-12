import { config } from '../../config.ts';
import { pool, withTransaction } from '../../db/pool.ts';

export type SystemMessage = {
  id: number;
  title: string;
  content: string;
  postId: number | null;
  timestamp: number;
};

export async function listSystemMessages(userId: number): Promise<SystemMessage[]> {
  const result = await pool.query<SystemMessage>(
    `SELECT id, title, content, post_id AS "postId", created_at AS timestamp
     FROM system_messages
     WHERE user_id IS NULL OR user_id = $1
     ORDER BY id DESC
     LIMIT $2`,
    [userId, config.systemMessageLimit],
  );
  return result.rows;
}

export async function addSystemMessage(
  userId: number | null,
  title: string,
  content: string,
  postId: number | null = null,
): Promise<number> {
  return withTransaction(async (client) => {
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO system_messages(user_id, title, content, post_id, created_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [userId, title, content, postId, Math.floor(Date.now() / 1000)],
    );
    await client.query(
      `DELETE FROM system_messages
       WHERE id IN (
         SELECT id FROM system_messages
         WHERE user_id IS NOT DISTINCT FROM $1
         ORDER BY id DESC OFFSET $2
       )`,
      [userId, config.systemMessageLimit],
    );
    return inserted.rows[0]!.id;
  });
}
