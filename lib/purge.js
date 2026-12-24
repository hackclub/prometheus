import { RateLimiter } from "./ratelimiter.js";
import { logThread, notifyThreadDeletion } from "./logger.js";
import { publicLogThread } from "./public-logger.js";

const rateLimiter = new RateLimiter(1000, 5);

export async function purge(
  client,
  logger,
  channel,
  threadTs,
  deletedBy,
  { api = false, keepRoot = false, notificationClient = client, reason = "" } = {},
) {
  // Slack always returns the root alongside the replies, so a kept root has to be dropped from
  // every fetch or the loop below would never see an empty thread.
  const deletable = (messages = []) =>
    keepRoot ? messages.filter((message) => message.ts !== threadTs) : messages;

  const result = await client.conversations.replies({
    channel: channel,
    ts: threadTs,
  });

  const messages = deletable(result.messages);
  const deletedMessages = [...messages];

  logger.info(`Found ${messages.length} messages to delete`);
  if (keepRoot && !messages.length) return;

  const [archiveUrl] = await Promise.all([
    logThread(client, logger, {
      channel,
      threadTs,
      messages,
      deletedBy,
      reason,
      api,
      keepRoot,
    }),
    publicLogThread(client, {
      channel,
      messages,
      deletedBy,
      api,
      keepRoot,
    }),
  ]);

  await rateLimiter.deleteBatch(client, logger, channel, messages, 5, 2000);

  let remaining;
  do {
    let next;
    try {
      next = await client.conversations.replies({
        channel: channel,
        ts: threadTs,
      });
    } catch (error) {
      if (error.data?.error === "thread_not_found") {
        break;
      }
      throw error;
    }

    remaining = deletable(next.messages);

    if (remaining.length > 0) {
      deletedMessages.push(...remaining);
      logger.info(`Found ${remaining.length} remaining messages, deleting...`);
      await logThread(client, logger, {
        channel,
        threadTs,
        messages: remaining,
        deletedBy,
        reason,
        api,
        keepRoot,
      });
      await rateLimiter.deleteBatch(client, logger, channel, remaining, 5, 2000);
    }
  } while (remaining.length > 0);

  const uniqueMessages = [
    ...new Map(deletedMessages.map((message) => [message.ts, message])).values(),
  ];
  await notifyThreadDeletion(notificationClient, {
    channel,
    messages: uniqueMessages,
    deletedBy,
    reason,
    keepRoot,
  }).catch((error) => logger.warn(`destroy_thread notify failed: ${error.message}`));

  logger.info(`destroy_thread completed`);
  return archiveUrl;
}
