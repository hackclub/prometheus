import { isGlobalAdmin, isChannelModerator, isChannelManager } from "../perms.js";

const EVERYONE = [
  { cmd: "/pro ping", desc: "See if I'm awake (and how slow I am)" },
  { cmd: "/pro info [@user]", desc: "Look up info about a Slack user" },
  { cmd: "/pro coin", desc: "Flip a coin and get heads or tails" },
  { cmd: "/pro cat", desc: "Get a random cat fact" },
  { cmd: "/pro define <word>", desc: "Look up a word's definition" },
  { cmd: "/pro help", desc: "You're looking at it :)" },
];

const MODERATOR_CMDS = [
  { cmd: "/pro here <message>", desc: "Ping all online members in this channel" },
  { cmd: "/pro channel <message>", desc: "Ping literally everyone, use wisely or face the wrath" },
  {
    cmd: "/pro timeout @user [duration] [reason]",
    desc: "Timeout someone from a channel; duration like `30m`, `12h`, `7d`, `1w`, or leave it off for permanent",
  },
  { cmd: "/pro untimeout @user", desc: "Grant them mercy" },
];

const MANAGER_CMDS = [
  {
    cmd: "/pro purge <count> [true|false]",
    desc: "Bulk-delete the last <count> top-level messages; `true` also nukes their threads",
  },
  { cmd: "/pro embeds", desc: "Manage blacklisted embeds" },
  { cmd: "/pro welcome [set|remove|view]", desc: "Manage the welcome message for new peeps!" },
  { cmd: "/pro gate set [button|phrase]", desc: "Require an acknowledgement before posting" },
  { cmd: "/pro gate [status|reset|disable]", desc: "Manage this channel's posting gate" },
  { cmd: "/pro broadcast [block|allow]", desc: "Delete thread replies also sent to channel" },
  {
    cmd: "/pro auditlog set #channel",
    desc: "Mirror this channel's moderation actions, with reasons, to a log channel",
  },
  { cmd: "/pro auditlog [status|off]", desc: "See or disable this channel's audit log" },
  { cmd: "/pro anchor [message]", desc: "Compose or replace this channel's anchored message" },
  { cmd: "/pro anchor poll", desc: "Create or replace this channel's anchor message" },
  { cmd: "/pro anchor nps [days] [title]", desc: "Create an NPS survey anchor (default 7 days)" },
  { cmd: "/pro anchor [enable|disable]", desc: "Toggle whether the anchor resurfaces" },
  { cmd: "/pro anchor delete", desc: "Delete this channel's anchor and its message" },
  { cmd: "/pro anchor status", desc: "See the current anchor config and responses" },
  {
    cmd: "/pro anchor list [#channel]",
    desc: "See the last 5 anchors for a channel, with a details button",
  },
];

const CHANNEL_SHORTCUTS = [
  { cmd: "Delete Message", desc: "Right-click → Message shortcuts. Poof, gone." },
  { cmd: "Destroy Thread", desc: "Right-click → Message shortcuts. Nukes an entire thread." },
  {
    cmd: "Remove From Channel",
    desc: "Right-click → Message shortcuts. Removes a thread reply from the channel.",
  },
  { cmd: "Manage Embeds", desc: "Right-click → Message shortcuts. Delete & block embeds." },
];

const ADMIN_CMDS = [
  { cmd: "/pro admin [add|remove|list] [@user]", desc: "Manage the chosen ones (global admins)" },
  {
    cmd: "/pro admin dms [#channel] [full|nofooter|off]",
    desc: "Set what deletion DMs a channel sends",
  },
  {
    cmd: "/pro channelmanager add @user… [#channel…] [manager]",
    desc: "Appoint moderators or full managers across one or more channels",
  },
  {
    cmd: "/pro channelmanager remove @user… [#channel…]",
    desc: "Remove channel roles in bulk",
  },
  { cmd: "/pro channelmanager list", desc: "List roles for this channel" },
];

const section = (title, items) =>
  `*${title}*\n${items.map((i) => `> \`${i.cmd}\` — ${i.desc}`).join("\n")}`;

export default {
  name: "help",
  description: "Show what you can do with Prometheus",
  async execute({ command, respond, context }) {
    const userId = command.user_id;
    const channelId = command.channel_id;

    const admin = await isGlobalAdmin(userId, context.userClient);
    const moderator = admin || (await isChannelModerator(context.userClient, userId, channelId));
    const manager = admin || (await isChannelManager(context.userClient, userId, channelId));

    const blocks = [];

    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          ":prometheus: *Prometheus*\nPrometheus is a moderation bot for the community. Here's what you can do in <#" +
          channelId +
          ">.",
      },
    });

    blocks.push({ type: "divider" });

    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: section(":hii: For Everyone", EVERYONE) },
    });

    if (moderator) {
      blocks.push({ type: "divider" });
      blocks.push({
        type: "section",
        text: { type: "mrkdwn", text: section(":hammer: Channel Moderation", MODERATOR_CMDS) },
      });
    }

    if (manager) {
      blocks.push({
        type: "section",
        text: { type: "mrkdwn", text: section(":adminabooz: Channel Management", MANAGER_CMDS) },
      });
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: section(":shortcuts: Message Shortcuts — the fun stuff", CHANNEL_SHORTCUTS),
        },
      });
    }

    if (admin) {
      blocks.push({ type: "divider" });
      blocks.push({
        type: "section",
        text: { type: "mrkdwn", text: section("Admin — with great power...", ADMIN_CMDS) },
      });
    }

    if (!moderator) {
      blocks.push({ type: "divider" });
      blocks.push({
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: "_That's all you have here. Need more power? Ask eps to run `/pro channelmanager add @you` in this channel._",
          },
        ],
      });
    }

    await respond({ response_type: "ephemeral", blocks });
  },
};
