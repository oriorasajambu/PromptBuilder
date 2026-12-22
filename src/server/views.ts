import type { PoolConnection } from 'mysql2/promise';

/**
 * Read-only views for looking at the data in a database tool. They show names in place of ids,
 * and leave out password hashes and the hashes of sessions and links.
 * The app itself does not use them.
 */
const VIEWS: Record<string, string> = {
  audit_users: `
    SELECT u.id, u.name, u.email, u.role,
      CASE WHEN u.deleted_at IS NOT NULL THEN 'deactivated' WHEN u.password_hash IS NULL THEN 'invited' ELSE 'active' END AS status,
      u.last_sign_in_at,
      (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > UTC_TIMESTAMP(3)) AS open_sessions,
      (SELECT MAX(t.expires_at) FROM auth_tokens t WHERE t.user_id = u.id AND t.used_at IS NULL AND t.expires_at > UTC_TIMESTAMP(3)) AS open_link_until,
      (SELECT COUNT(*) FROM characters c WHERE c.user_id = u.id AND c.deleted_at IS NULL) AS characters,
      (SELECT COUNT(*) FROM saved_prompts p WHERE p.user_id = u.id AND p.deleted_at IS NULL) AS saved_prompts,
      u.created_at, u.updated_at, u.deleted_at
    FROM users u`,
  audit_sessions: `
    SELECT u.name AS user_name, u.email AS user_email, s.created_at AS signed_in_at, s.updated_at AS extended_at, s.expires_at,
      s.expires_at > UTC_TIMESTAMP(3) AND u.deleted_at IS NULL AS is_open
    FROM sessions s JOIN users u ON u.id = s.user_id`,
  audit_characters: `
    SELECT c.id, u.name AS user_name, u.email AS user_email, c.name, c.tag, c.gender, c.hair, c.eyes, c.extra_tags,
      c.created_at, c.updated_at, c.deleted_at
    FROM characters c JOIN users u ON u.id = c.user_id`,
  audit_saved_prompts: `
    SELECT p.id, u.name AS user_name, u.email AS user_email, p.title, p.mode,
      JSON_VALUE(p.\`character\`, '$.name') AS character_name,
      JSON_VALUE(p.\`character\`, '$.tag') AS character_tag,
      shot.title AS shot, pose.title AS pose, gesture.title AS gesture, expression.title AS expression,
      outfit.title AS outfit,
      CONCAT(place.title, ', ', background.title) AS background,
      COALESCE(shot.deleted_at, pose.deleted_at, gesture.deleted_at, expression.deleted_at, outfit.deleted_at, background.deleted_at) IS NOT NULL
        AS has_archived_part,
      p.positive_prompt, p.negative_prompt, p.extra_tags,
      p.created_at, p.updated_at, p.deleted_at
    FROM saved_prompts p
      JOIN users u ON u.id = p.user_id
      LEFT JOIN blocks shot ON shot.id = p.shot_id
      LEFT JOIN blocks pose ON pose.id = p.pose_id
      LEFT JOIN blocks gesture ON gesture.id = p.gesture_id
      LEFT JOIN blocks expression ON expression.id = p.expression_id
      LEFT JOIN blocks outfit ON outfit.id = p.outfit_id
      LEFT JOIN blocks background ON background.id = p.background_id
      LEFT JOIN content_groups place ON place.id = background.group_id`,
  audit_content: `
    SELECT b.id, b.kind, b.code, g.title AS group_title, g.gender, b.title, b.description,
      b.deleted_at IS NOT NULL AS is_archived,
      (SELECT COUNT(*) FROM saved_prompts p WHERE p.deleted_at IS NULL AND p.mode = 'auto'
        AND b.id IN (p.shot_id, p.pose_id, p.gesture_id, p.expression_id, p.outfit_id, p.background_id)) AS used_by_prompts,
      (SELECT COUNT(*) FROM images i WHERE i.block_id = b.id AND i.deleted_at IS NULL) AS images,
      b.updated_at > b.created_at AS was_edited,
      b.created_at, b.updated_at, b.deleted_at
    FROM blocks b LEFT JOIN content_groups g ON g.id = b.group_id`,
  audit_images: `
    SELECT i.id, i.source, i.path, i.width, i.height, CONCAT(g.title, ', ', b.title) AS background, i.is_primary,
      i.created_at, i.updated_at, i.deleted_at
    FROM images i LEFT JOIN blocks b ON b.id = i.block_id LEFT JOIN content_groups g ON g.id = b.group_id`,
};
export const VIEW_NAMES = Object.keys(VIEWS);

/**
 * Runs at every start, so the views always fit the tables. A database account without the right to
 * create views must not keep the app from starting, so that is only reported.
 */
export async function createViews(connection: PoolConnection) {
  try {
    // INVOKER: the views keep working after a backup is restored under another account.
    for (const [name, query] of Object.entries(VIEWS)) await connection.query(`CREATE OR REPLACE SQL SECURITY INVOKER VIEW ${name} AS ${query}`);
  } catch (error) {
    console.warn('The audit views could not be created. The app works without them.', error instanceof Error ? error.message : '');
  }
}
