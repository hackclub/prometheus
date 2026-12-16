import { isThreadBroadcastBlocked } from "../db.js";

export default async function threadBroadcastListener({ event, context, logger }) {
  const message = event.subtype === "message_changed" ? event.message : event;
  if (message.subtype !== "thread_broadcast") return;
  if (!(await isThreadBroadcastBlocked(event.channel))) return;

  try {
    await context.userClient.chat.delete({
      channel: event.channel,
      ts: message.ts,
      broadcast_delete: true,
    });
  } catch (error) {
    if (error.data?.error !== "message_not_found")
      logger.warn(`thread broadcast removal failed in ${event.channel}: ${error.data?.error ?? error.message}`);
  }
}
