import { randomUUID } from "node:crypto";
import { createDatabaseClient } from "./db/client.js";

const sql = createDatabaseClient();

const epoch = "EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)::bigint";

const first = (rows) => rows[0];

export async function checkDatabaseConnection() {
  try {
    await sql`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export async function isGlobalAdmin(userId) {
  return Boolean(first(await sql`SELECT 1 FROM global_admins WHERE user_id = ${userId}`));
}

export async function addGlobalAdmin(userId, addedBy) {
  await sql`
    INSERT INTO global_admins (user_id, added_by)
    VALUES (${userId}, ${addedBy})
    ON CONFLICT (user_id) DO NOTHING
  `;
}

export async function removeGlobalAdmin(userId) {
  await sql`DELETE FROM global_admins WHERE user_id = ${userId}`;
}

export async function listGlobalAdmins() {
  return sql`SELECT user_id, added_by, added_at FROM global_admins`;
}

export async function hasChannelRole(userId, channelId) {
  return Boolean(
    first(
      await sql`
        SELECT 1 FROM appointed_managers
        WHERE user_id = ${userId} AND channel_id = ${channelId}
      `,
    ),
  );
}

export async function isAppointedManager(userId, channelId) {
  return Boolean(
    first(
      await sql`
        SELECT 1 FROM appointed_managers
        WHERE user_id = ${userId} AND channel_id = ${channelId} AND role = 'manager'
      `,
    ),
  );
}

export async function addAppointedManager(userId, channelId, addedBy, role = "moderator") {
  await addAppointedManagers([userId], [channelId], addedBy, role);
}

export async function addAppointedManagers(userIds, channelIds, addedBy, role = "moderator") {
  await sql.begin(async (tx) => {
    for (const userId of userIds) {
      for (const channelId of channelIds) {
        await tx`
          INSERT INTO appointed_managers (user_id, channel_id, added_by, role)
          VALUES (${userId}, ${channelId}, ${addedBy}, ${role})
          ON CONFLICT (user_id, channel_id) DO UPDATE
            SET added_by = EXCLUDED.added_by,
                role = EXCLUDED.role,
                added_at = ${sql.unsafe(epoch)}
        `;
      }
    }
  });
}

export async function removeAppointedManager(userId, channelId) {
  await removeAppointedManagers([userId], [channelId]);
}

export async function removeAppointedManagers(userIds, channelIds) {
  await sql.begin(async (tx) => {
    for (const userId of userIds) {
      for (const channelId of channelIds) {
        await tx`
          DELETE FROM appointed_managers WHERE user_id = ${userId} AND channel_id = ${channelId}
        `;
      }
    }
  });
}

export async function listAppointedManagers(channelId) {
  return sql`
    SELECT user_id, role, added_by, added_at FROM appointed_managers
    WHERE channel_id = ${channelId}
  `;
}

export async function listAllAppointedManagers() {
  return sql`
    SELECT user_id, channel_id, role, added_by, added_at
    FROM appointed_managers ORDER BY channel_id
  `;
}

export async function listUserAppointedManagers(userId) {
  return sql`
    SELECT channel_id, role, added_by, added_at
    FROM appointed_managers
    WHERE user_id = ${userId}
    ORDER BY channel_id
  `;
}

export async function listAppointedManagersPage(limit, after, role) {
  const afterUser = after?.userId ?? null;
  const afterChannel = after?.channelId ?? null;
  return sql`
    SELECT user_id, channel_id, role
    FROM appointed_managers
    WHERE (${role}::text IS NULL OR role = ${role})
      AND (${afterUser}::text IS NULL
        OR (user_id, channel_id) > (${afterUser}, ${afterChannel}))
    ORDER BY user_id, channel_id
    LIMIT ${limit}
  `;
}

export async function listConfiguredChannelIds() {
  const rows = await sql`
    SELECT channel_id FROM appointed_managers
    UNION
    SELECT channel_id FROM join_messages
    UNION
    SELECT channel_id FROM channel_posting_gates
    UNION
    SELECT channel_id FROM embed_blocks
    UNION
    SELECT channel_id FROM anchor_polls
    UNION
    SELECT channel_id FROM channel_api_keys
    UNION
    SELECT channel_id FROM channel_bans
    UNION
    SELECT channel_id FROM channel_audit_logs
  `;
  return rows.map((row) => row.channel_id);
}

export async function hasAppointedManager(channelId) {
  return Boolean(
    first(await sql`SELECT 1 FROM appointed_managers WHERE channel_id = ${channelId}`),
  );
}

export async function getChannelBan(userId, channelId) {
  return first(
    await sql`
      SELECT user_id, channel_id, banned_by, reason, expires FROM channel_bans
      WHERE user_id = ${userId} AND channel_id = ${channelId}
    `,
  );
}

export async function setChannelBan(userId, channelId, bannedBy, reason, expires) {
  await sql`
    INSERT INTO channel_bans (user_id, channel_id, banned_by, reason, expires)
    VALUES (${userId}, ${channelId}, ${bannedBy}, ${reason}, ${expires ?? null})
    ON CONFLICT (user_id, channel_id) DO UPDATE SET
      banned_by = EXCLUDED.banned_by,
      reason = EXCLUDED.reason,
      expires = EXCLUDED.expires
  `;
}

export async function removeChannelBan(userId, channelId) {
  await sql`DELETE FROM channel_bans WHERE user_id = ${userId} AND channel_id = ${channelId}`;
}

export async function listChannelBans(channelId) {
  return sql`
    SELECT user_id, channel_id, banned_by, reason, expires FROM channel_bans
    WHERE channel_id = ${channelId}
  `;
}

export async function listUserBans(userId) {
  return sql`
    SELECT user_id, channel_id, banned_by, reason, expires FROM channel_bans
    WHERE user_id = ${userId}
  `;
}

export async function listAllChannelBans() {
  return sql`
    SELECT user_id, channel_id, banned_by, reason, expires
    FROM channel_bans ORDER BY channel_id
  `;
}

export async function getwelcome(channelId) {
  return first(
    await sql`
      SELECT channel_id, message, mode, set_by, set_at FROM join_messages
      WHERE channel_id = ${channelId}
    `,
  );
}

export async function setwelcome(channelId, message, mode, setBy) {
  await sql`
    INSERT INTO join_messages (channel_id, message, mode, set_by)
    VALUES (${channelId}, ${message}, ${mode}, ${setBy})
    ON CONFLICT (channel_id) DO UPDATE SET
      message = EXCLUDED.message,
      mode = EXCLUDED.mode,
      set_by = EXCLUDED.set_by,
      set_at = ${sql.unsafe(epoch)}
  `;
}

export async function removewelcome(channelId) {
  await sql`DELETE FROM join_messages WHERE channel_id = ${channelId}`;
}

export async function getDeletionDmMode(channelId) {
  const row = first(
    await sql`SELECT mode FROM channel_deletion_dms WHERE channel_id = ${channelId}`,
  );
  return row?.mode ?? "full";
}

export async function setDeletionDmMode(channelId, mode, setBy) {
  if (mode === "full") {
    await sql`DELETE FROM channel_deletion_dms WHERE channel_id = ${channelId}`;
    return;
  }
  await sql`
    INSERT INTO channel_deletion_dms (channel_id, mode, set_by)
    VALUES (${channelId}, ${mode}, ${setBy})
    ON CONFLICT (channel_id) DO UPDATE SET
      mode = EXCLUDED.mode,
      set_by = EXCLUDED.set_by,
      set_at = ${sql.unsafe(epoch)}
  `;
}

export async function listDeletionDmModes() {
  return sql`SELECT channel_id, mode, set_by, set_at FROM channel_deletion_dms ORDER BY channel_id`;
}

export async function isThreadBroadcastBlocked(channelId) {
  const rows = await sql`SELECT 1 FROM channel_thread_broadcast_blocks WHERE channel_id = ${channelId}`;
  return rows.length > 0;
}

export async function setThreadBroadcastBlocked(channelId, blocked) {
  if (blocked) {
    await sql`INSERT INTO channel_thread_broadcast_blocks (channel_id) VALUES (${channelId}) ON CONFLICT DO NOTHING`;
  } else {
    await sql`DELETE FROM channel_thread_broadcast_blocks WHERE channel_id = ${channelId}`;
  }
}

export async function getPostingGate(channelId) {
  return first(
    await sql`
      SELECT channel_id, mode, prompt, phrase, generation, set_by, enabled, set_at
      FROM channel_posting_gates
      WHERE channel_id = ${channelId}
    `,
  );
}

export async function getPostingGateForUser(channelId, userId) {
  return first(
    await sql`
      SELECT g.channel_id, g.mode, g.prompt, g.phrase, g.generation,
        g.set_by, g.enabled, g.set_at,
        EXISTS (
          SELECT 1 FROM channel_posting_gate_acceptances a
          WHERE a.channel_id = g.channel_id AND a.user_id = ${userId}
        ) AS accepted
      FROM channel_posting_gates g
      WHERE g.channel_id = ${channelId} AND g.enabled = 1
    `,
  );
}

export async function setPostingGate(channelId, mode, prompt, phrase, setBy) {
  const generation = randomUUID();
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`posting_gate:${channelId}`}, 0))`;
    const gate = first(
      await tx`
        INSERT INTO channel_posting_gates
          (channel_id, mode, prompt, phrase, generation, set_by)
        VALUES (${channelId}, ${mode}, ${prompt}, ${phrase ?? null}, ${generation}, ${setBy})
        ON CONFLICT (channel_id) DO UPDATE SET
          mode = EXCLUDED.mode,
          prompt = EXCLUDED.prompt,
          phrase = EXCLUDED.phrase,
          generation = EXCLUDED.generation,
          set_by = EXCLUDED.set_by,
          enabled = 1,
          set_at = ${sql.unsafe(epoch)}
        RETURNING channel_id, mode, prompt, phrase, generation, set_by, enabled, set_at
      `,
    );
    await tx`DELETE FROM channel_posting_gate_acceptances WHERE channel_id = ${channelId}`;
    return gate;
  });
}

export async function disablePostingGate(channelId) {
  return Boolean(
    first(
      await sql`
        UPDATE channel_posting_gates SET enabled = 0
        WHERE channel_id = ${channelId} AND enabled = 1
        RETURNING channel_id
      `,
    ),
  );
}

export async function acceptPostingGate(channelId, userId, gate) {
  return Boolean(
    first(
      await sql`
        INSERT INTO channel_posting_gate_acceptances (channel_id, user_id)
        SELECT channel_id, ${userId}
        FROM channel_posting_gates
        WHERE channel_id = ${channelId}
          AND enabled = 1
          AND generation = ${gate.generation}
        ON CONFLICT (channel_id, user_id) DO UPDATE
          SET accepted_at = channel_posting_gate_acceptances.accepted_at
        RETURNING user_id
      `,
    ),
  );
}

export async function resetPostingGateAcceptance(channelId, userId) {
  const rows = userId
    ? await sql`
        DELETE FROM channel_posting_gate_acceptances
        WHERE channel_id = ${channelId} AND user_id = ${userId}
        RETURNING user_id
      `
    : await sql`
        DELETE FROM channel_posting_gate_acceptances
        WHERE channel_id = ${channelId}
        RETURNING user_id
      `;
  return rows.length;
}

export async function countPostingGateAcceptances(channelId) {
  const [row] = await sql`
    SELECT count(*)::int AS count FROM channel_posting_gate_acceptances
    WHERE channel_id = ${channelId}
  `;
  return row.count;
}

export async function addEmbedBlock(channelId, type, target, blockedBy) {
  await sql`
    INSERT INTO embed_blocks (channel_id, type, target, blocked_by)
    VALUES (${channelId}, ${type}, ${target}, ${blockedBy})
    ON CONFLICT (channel_id, type, target) DO UPDATE SET
      blocked_by = EXCLUDED.blocked_by,
      blocked_at = ${sql.unsafe(epoch)}
  `;
}

export async function removeEmbedBlock(channelId, type, target) {
  await sql`
    DELETE FROM embed_blocks
    WHERE channel_id = ${channelId} AND type = ${type} AND target = ${target}
  `;
}

export async function listEmbedBlocks(channelId) {
  return sql`
    SELECT channel_id, type, target, blocked_by, blocked_at FROM embed_blocks
    WHERE channel_id = ${channelId}
  `;
}

export async function listAllEmbedBlocks() {
  return sql`
    SELECT channel_id, type, target, blocked_by, blocked_at
    FROM embed_blocks ORDER BY channel_id, type, target
  `;
}

export async function getAnchorPoll(channelId) {
  return first(
    await sql`SELECT * FROM anchor_polls WHERE channel_id = ${channelId} AND is_current = 1`,
  );
}

export async function getAnchorPollById(id) {
  return first(await sql`SELECT * FROM anchor_polls WHERE id = ${id}`);
}

export async function getAnchorPollChoices(pollId) {
  return sql`SELECT * FROM anchor_poll_choices WHERE poll_id = ${pollId} ORDER BY position ASC`;
}

export async function getAnchorPollVotes(pollId) {
  return sql`SELECT * FROM anchor_poll_votes WHERE poll_id = ${pollId}`;
}

export async function listAnchorPolls(channelId, limit = 5) {
  return sql`
    SELECT * FROM anchor_polls
    WHERE channel_id = ${channelId}
    ORDER BY created_at DESC LIMIT ${limit}
  `;
}

async function lockChannel(tx, channelId) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${channelId}, 0))`;
}

export async function createAnchorPoll(
  channelId,
  { creator, question, choices, anonymous, multiSelect, addChoiceSetting },
) {
  return sql.begin(async (tx) => {
    await lockChannel(tx, channelId);
    await tx`
      UPDATE anchor_polls SET is_current = 0, updated_at = ${sql.unsafe(epoch)}
      WHERE channel_id = ${channelId} AND is_current = 1
    `;
    const poll = first(
      await tx`
        INSERT INTO anchor_polls
          (channel_id, creator_user_id, question, anonymous, multi_select, add_choice_setting)
        VALUES
          (${channelId}, ${creator}, ${question}, ${anonymous ? 1 : 0}, ${multiSelect ? 1 : 0}, ${addChoiceSetting})
        RETURNING *
      `,
    );
    const insertedChoices = [];
    for (const [index, text] of choices.entries()) {
      insertedChoices.push(
        first(
          await tx`
            INSERT INTO anchor_poll_choices (poll_id, creator_user_id, text, position)
            VALUES (${poll.id}, ${creator}, ${text}, ${index + 1})
            RETURNING *
          `,
        ),
      );
    }
    return { ...poll, choices: insertedChoices };
  });
}

export async function addAnchorPollChoice(pollId, creator, text) {
  return sql.begin(async (tx) => {
    await tx`SELECT id FROM anchor_polls WHERE id = ${pollId} FOR UPDATE`;
    return first(
      await tx`
        INSERT INTO anchor_poll_choices (poll_id, creator_user_id, text, position)
        SELECT ${pollId}, ${creator}, ${text}, COALESCE(MAX(position), 0) + 1
        FROM anchor_poll_choices WHERE poll_id = ${pollId}
        RETURNING *
      `,
    );
  });
}

export async function updateAnchorPollQuestion(id, question) {
  return first(
    await sql`
      UPDATE anchor_polls SET question = ${question}, updated_at = ${sql.unsafe(epoch)}
      WHERE id = ${id} RETURNING *
    `,
  );
}

export async function setAnchorPollMessageTs(pollId, ts) {
  await sql`UPDATE anchor_polls SET message_ts = ${ts} WHERE id = ${pollId}`;
}

export async function setAnchorPollEnabled(channelId, enabled) {
  await sql`
    UPDATE anchor_polls SET enabled = ${enabled ? 1 : 0}, updated_at = ${sql.unsafe(epoch)}
    WHERE channel_id = ${channelId} AND is_current = 1
  `;
}

export async function deleteAnchorPoll(pollId) {
  await sql`
    UPDATE anchor_polls SET is_current = 0, updated_at = ${sql.unsafe(epoch)}
    WHERE id = ${pollId} AND is_current = 1
  `;
}

export async function toggleAnchorPollVote(pollId, choiceId, userId, single) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`${pollId}:${userId}`}, 0))`;
    const existing = first(
      await tx`
        SELECT id FROM anchor_poll_votes
        WHERE poll_id = ${pollId} AND choice_id = ${choiceId} AND user_id = ${userId}
      `,
    );
    if (existing) {
      await tx`DELETE FROM anchor_poll_votes WHERE id = ${existing.id}`;
      return "cleared";
    }
    if (single) {
      await tx`DELETE FROM anchor_poll_votes WHERE poll_id = ${pollId} AND user_id = ${userId}`;
    }
    await tx`
      INSERT INTO anchor_poll_votes (poll_id, choice_id, user_id)
      VALUES (${pollId}, ${choiceId}, ${userId})
    `;
    return "voted";
  });
}

export async function clearAnchorPollVotes(pollId, userId) {
  await sql`DELETE FROM anchor_poll_votes WHERE poll_id = ${pollId} AND user_id = ${userId}`;
}

export async function createAnchorNpsSurvey(channelId, { creator, question, days }) {
  return sql.begin(async (tx) => {
    await lockChannel(tx, channelId);
    await tx`
      UPDATE anchor_polls SET is_current = 0, updated_at = ${sql.unsafe(epoch)}
      WHERE channel_id = ${channelId} AND is_current = 1
    `;
    return first(
      await tx`
        INSERT INTO anchor_polls (channel_id, creator_user_id, question, type, closes_at)
        VALUES (
          ${channelId}, ${creator}, ${question}, 'nps',
          CASE WHEN ${days ?? null}::integer IS NOT NULL
            THEN ${sql.unsafe(epoch)} + ${days ?? null}::integer * 86400
            ELSE NULL END
        )
        RETURNING *
      `,
    );
  });
}

export async function createAnchorMessage(channelId, { creator, question, content }) {
  return sql.begin(async (tx) => {
    await lockChannel(tx, channelId);
    await tx`
      UPDATE anchor_polls SET is_current = 0, updated_at = ${sql.unsafe(epoch)}
      WHERE channel_id = ${channelId} AND is_current = 1
    `;
    return first(
      await tx`
        INSERT INTO anchor_polls (channel_id, creator_user_id, question, type, content)
        VALUES (${channelId}, ${creator}, ${question}, 'message', ${content ?? null})
        RETURNING *
      `,
    );
  });
}

export async function updateAnchorMessageContent(id, { question, content }) {
  return first(
    await sql`
      UPDATE anchor_polls
      SET question = ${question}, content = ${content ?? null}, updated_at = ${sql.unsafe(epoch)}
      WHERE id = ${id}
      RETURNING *
    `,
  );
}

export async function getAnchorNpsResponses(pollId) {
  return sql`SELECT * FROM anchor_nps_responses WHERE poll_id = ${pollId}`;
}

export async function recordNpsScore(pollId, userId, score) {
  return first(
    await sql`
      INSERT INTO anchor_nps_responses (poll_id, user_id, score)
      VALUES (${pollId}, ${userId}, ${score})
      ON CONFLICT (poll_id, user_id) DO UPDATE
        SET score = EXCLUDED.score, updated_at = ${sql.unsafe(epoch)}
      RETURNING *
    `,
  );
}

export async function recordNpsComment(pollId, userId, comment) {
  return first(
    await sql`
      INSERT INTO anchor_nps_responses (poll_id, user_id, comment)
      VALUES (${pollId}, ${userId}, ${comment})
      ON CONFLICT (poll_id, user_id) DO UPDATE
        SET comment = EXCLUDED.comment, updated_at = ${sql.unsafe(epoch)}
      RETURNING *
    `,
  );
}

const apiKeyColumns = "id, channel_id, user_id, name, key_prefix, created_at, last_used_at";

// A user may hold this many active keys in total, across every channel.
export const MAX_API_KEYS_PER_USER = 5;

export async function countUserApiKeys(userId) {
  const [row] = await sql`
    SELECT count(*)::int AS count FROM channel_api_keys
    WHERE user_id = ${userId} AND revoked_at IS NULL
  `;
  return row.count;
}

// Returns null when the caller is already at the cap. Counting and inserting share
// a transaction and an advisory lock on the user, so two concurrent creations
// cannot both read a count of four and both insert.
export async function createChannelApiKey(channelId, userId, name, keyPrefix, keyHash) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`api_keys:${userId}`}, 0))`;
    const [row] = await tx`
      SELECT count(*)::int AS count FROM channel_api_keys
      WHERE user_id = ${userId} AND revoked_at IS NULL
    `;
    if (row.count >= MAX_API_KEYS_PER_USER) return null;

    return first(
      await tx`
        INSERT INTO channel_api_keys (channel_id, user_id, name, key_prefix, key_hash)
        VALUES (${channelId}, ${userId}, ${name}, ${keyPrefix}, ${keyHash})
        RETURNING ${sql.unsafe(apiKeyColumns)}
      `,
    );
  });
}

export async function listChannelApiKeys(channelId, userId) {
  return sql`
    SELECT ${sql.unsafe(apiKeyColumns)} FROM channel_api_keys
    WHERE channel_id = ${channelId} AND user_id = ${userId} AND revoked_at IS NULL
    ORDER BY created_at DESC, id DESC
  `;
}

export async function findChannelApiKeyByHash(keyHash) {
  return first(
    await sql`
      SELECT ${sql.unsafe(apiKeyColumns)} FROM channel_api_keys
      WHERE key_hash = ${keyHash} AND revoked_at IS NULL
    `,
  );
}

export async function isChannelApiKeyActive(id) {
  return Boolean(
    first(await sql`SELECT 1 FROM channel_api_keys WHERE id = ${id} AND revoked_at IS NULL`),
  );
}

export async function touchChannelApiKey(id) {
  await sql`UPDATE channel_api_keys SET last_used_at = ${sql.unsafe(epoch)} WHERE id = ${id}`;
}

export async function revokeChannelApiKey(id, channelId, userId) {
  return Boolean(
    first(
      await sql`
        UPDATE channel_api_keys SET revoked_at = ${sql.unsafe(epoch)}
        WHERE id = ${id}
          AND channel_id = ${channelId}
          AND user_id = ${userId}
          AND revoked_at IS NULL
        RETURNING id
      `,
    ),
  );
}

export async function revokeChannelApiKeyByHash(keyHash) {
  return sql.begin(async (tx) => {
    const existing = first(
      await tx`
        SELECT id, channel_id, user_id, name, key_prefix, revoked_at
        FROM channel_api_keys WHERE key_hash = ${keyHash}
      `,
    );
    if (!existing) return { found: false };
    if (existing.revoked_at != null) {
      return { found: true, alreadyRevoked: true, key: existing };
    }
    await tx`
      UPDATE channel_api_keys SET revoked_at = ${sql.unsafe(epoch)} WHERE id = ${existing.id}
    `;
    return { found: true, alreadyRevoked: false, key: existing };
  });
}

export { sql };
export default sql;

export async function getAuditLogChannel(channelId) {
  return first(
    await sql`
      SELECT channel_id, log_channel_id, set_by, set_at FROM channel_audit_logs
      WHERE channel_id = ${channelId}
    `,
  );
}

export async function setAuditLogChannel(channelId, logChannelId, setBy) {
  await sql`
    INSERT INTO channel_audit_logs (channel_id, log_channel_id, set_by)
    VALUES (${channelId}, ${logChannelId}, ${setBy})
    ON CONFLICT (channel_id) DO UPDATE SET
      log_channel_id = EXCLUDED.log_channel_id,
      set_by = EXCLUDED.set_by,
      set_at = ${sql.unsafe(epoch)}
  `;
}

export async function removeAuditLogChannel(channelId) {
  await sql`DELETE FROM channel_audit_logs WHERE channel_id = ${channelId}`;
}
