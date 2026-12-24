import { WebClient } from "@slack/web-api";
import { getDeletionDmMode } from "./db.js";

const LOG_CHANNEL = process.env.LOG_CHANNEL;
const CDN_KEY = process.env.HACKCLUB_CDN_KEY;
const BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
let botClient = null;

const apiTag = (api) => (api ? " _(via API)_" : "");

function getLogClient(client) {
  if (!BOT_TOKEN) return client;

  if (!botClient) {
    botClient = new WebClient(BOT_TOKEN);
  }

  return botClient;
}

export async function logDelete(client, { channel, message, deletedBy, reason, api, silent }) {
  if (!LOG_CHANNEL) return;

  const sender = message.user || "unknown";
  const text = message.text || "_no text content_";
  const ts = message.ts;

  const blocks = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:wastebasket: <@${deletedBy}> deleted a message from <@${sender}> in <#${channel}> <!date^${Math.floor(parseFloat(ts))}^{date_short_pretty} {time_secs}|${ts}>${apiTag(api)}`,
      },
    },
  ];

  if (reason) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Reason:* ${reason}` },
    });
  }

  if (silent) {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: ":silent-wx: This was a silent delete",
        },
      ],
    });
  }

  blocks.push({
    type: "section",
    text: {
      type: "mrkdwn",
      text: `>>> ${text}`,
    },
  });

  await getLogClient(client).chat.postMessage({
    channel: LOG_CHANNEL,
    text: `Message deleted in <#${channel}>`,
    blocks,
  });
}

const quote = (s) =>
  (s || "")
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");

async function sendDirectMessage(client, user, text) {
  const dmClient = getLogClient(client);
  const { channel } = await dmClient.conversations.open({ users: user });
  await dmClient.chat.postMessage({ channel: channel.id, text });
}

async function deletionDmFooter(channel, action) {
  const mode = await getDeletionDmMode(channel);
  if (mode === "off") return null;
  return mode === "nofooter"
    ? []
    : [
        `This ${action} by one of the stewards for <#${channel}>. Some channels have special rules. Make sure to always read the channel topic, and ask questions if you're not sure!`,
      ];
}

export async function notifyDeletion(client, { channel, message, reason }) {
  const user = message.user;
  if (!user) return;

  const footer = await deletionDmFooter(channel, "message was deleted");
  if (!footer) return;

  const text = [
    `Hello, your message in <#${channel}> was deleted. Here is your message:`,
    quote(message.text || "_no text content_"),
    `Why was it deleted?`,
    quote(reason),
    ...footer,
  ].join("\n");

  await sendDirectMessage(client, user, text);
}

export async function notifyThreadDeletion(
  client,
  { channel, messages, deletedBy, reason, keepRoot = false },
) {
  const messagesByUser = new Map();
  for (const message of messages) {
    if (!message.user || message.user === deletedBy) continue;
    const userMessages = messagesByUser.get(message.user) || [];
    userMessages.push(message);
    messagesByUser.set(message.user, userMessages);
  }

  if (messagesByUser.size === 0) return;
  const footer = await deletionDmFooter(
    channel,
    keepRoot ? "thread was cleared" : "thread was deleted",
  );
  if (!footer) return;

  await Promise.all(
    [...messagesByUser].map(async ([user, userMessages]) => {
      const quotedMessages = userMessages
        .map((message) => quote(message.text || "_no text content_"))
        .join("\n\n");
      const summary = keepRoot
        ? `${userMessages.length === 1 ? "your reply" : `${userMessages.length} of your replies`} to a thread in <#${channel}> ${userMessages.length === 1 ? "was" : "were"} deleted.`
        : `a thread containing ${userMessages.length === 1 ? "your message" : `${userMessages.length} of your messages`} in <#${channel}> was deleted.`;
      const text = [
        `Hello, ${summary} ${userMessages.length === 1 ? "Here is your message:" : "Here are your messages:"}`,
        quotedMessages.slice(0, 35000),
        `Why was it deleted?`,
        quote(reason),
        ...footer,
      ].join("\n");

      await sendDirectMessage(client, user, text);
    }),
  );
}

export async function notifyPurgeDeletion(client, { channel, messages, deletedBy, reason }) {
  const messagesByUser = new Map();
  for (const message of messages) {
    if (!message.user || message.user === deletedBy) continue;
    const userMessages = messagesByUser.get(message.user) || [];
    userMessages.push(message);
    messagesByUser.set(message.user, userMessages);
  }

  if (messagesByUser.size === 0) return;
  const footer = await deletionDmFooter(channel, "purge was run");
  if (!footer) return;

  await Promise.all(
    [...messagesByUser].map(async ([user, userMessages]) => {
      const plural = userMessages.length !== 1;
      const quotedMessages = userMessages
        .map((message) => quote(message.text || "_no text content_"))
        .join("\n\n");
      const text = [
        `Hello, ${plural ? `${userMessages.length} of your messages` : "your message"} in <#${channel}> ${plural ? "were" : "was"} removed as part of a channel purge. ${plural ? "Here are your messages:" : "Here is your message:"}`,
        quotedMessages.slice(0, 35000),
        `Why was it purged?`,
        quote(reason),
        ...footer,
      ].join("\n");

      await sendDirectMessage(client, user, text);
    }),
  );
}

export async function logBan(client, { channel, user, bannedBy, reason, expires, unbanned, api }) {
  if (!LOG_CHANNEL) return;

  const action =
    (unbanned
      ? `:okay-1: <@${bannedBy}> removed timeout for <@${user}> from <#${channel}>`
      : `:bonk: <@${bannedBy}> timed out <@${user}> from <#${channel}>${expires ? ` until <!date^${expires}^{date_short_pretty} at {time}|${new Date(expires * 1000).toUTCString()}>` : " permanently"}`) +
    apiTag(api);

  const blocks = [
    {
      type: "section",
      text: { type: "mrkdwn", text: action },
    },
  ];

  if (reason) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `>>> ${reason}` },
    });
  }

  await getLogClient(client).chat.postMessage({
    channel: LOG_CHANNEL,
    text: unbanned ? `User timeout removed in channel` : `User timed out in channel`,
    blocks,
  });
}

export async function logAdmin(client, { action, adminUser, channel, detail, api }) {
  if (!LOG_CHANNEL) return;

  await getLogClient(client).chat.postMessage({
    channel: LOG_CHANNEL,
    text: `Admin action in <#${channel}>`,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `:mhm: <@${adminUser}> ${action} in <#${channel}>${apiTag(api)}${detail ? `\n>>> ${detail}` : ""}`,
        },
      },
    ],
  });
}
export async function logKeyDisclosure(client, { owner, keyName, keyPrefix, source }) {
  if (!LOG_CHANNEL) return;

  const blocks = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:siren1: An API key belonging to <@${owner}> was exploded via the revoke endpoint, which likely means it was leaked.`,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Key:* ${keyName ? `${keyName} ` : ""}\`${keyPrefix}…\``,
      },
    },
  ];

  if (source) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Reported source:* ${source}` },
    });
  }

  await getLogClient(client).chat.postMessage({
    channel: LOG_CHANNEL,
    text: `API key revoked through public disclosure`,
    blocks,
  });
}

export async function logThread(
  client,
  logger,
  { channel, threadTs, messages, deletedBy, reason, api, keepRoot = false },
) {
  if (!LOG_CHANNEL) return; // ding dong didnt set it up

  let cdnUrl = null;

  const lc = getLogClient(client);
  const names = {};
  await Promise.all(
    [...new Set(messages.map((m) => m.user).filter(Boolean))].map(async (u) => {
      try {
        const { user: info } = await lc.users.info({ user: u });
        names[u] = info?.profile?.display_name || info?.real_name || info?.name || u;
      } catch (err) {
        logger.error(`failed to find user ${u}: ${err.message}`);
        try {
          const { user: info } = await client.users.info({ user: u });
          names[u] = info?.profile?.display_name || info?.real_name || info?.name || u;
        } catch {
          names[u] = u;
        }
      }
    }),
  );

  const lines = messages.map((m) => {
    const u = m.user || "unknown";
    return `[${new Date(parseFloat(m.ts) * 1000).toISOString()}] <${u}|${names[u] || u}> ${m.text || ""}`;
  });

  const content = lines.join("\n");

  if (CDN_KEY) {
    try {
      const blob = new Blob([content], { type: "text/plain" });
      const formData = new FormData();
      formData.append("file", blob, `thread-${channel}-${threadTs}.txt`);

      const res = await fetch("https://cdn.hackclub.com/api/v4/upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${CDN_KEY}` },
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        cdnUrl = data.url;
      } else {
        logger.error(`CDN upload failed: ${res.status} ${await res.text()}`);
      }
    } catch (err) {
      logger.error(`CDN upload error: ${err.message}`);
    }
  }

  const cdnLine = cdnUrl ? `*Archive:* ${cdnUrl}` : "_CDN upload skipped or failed_";

  const blocks = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: keepRoot
          ? `:fire: <@${deletedBy}> deleted ${messages.length} ${messages.length === 1 ? "reply" : "replies"} from a thread in <#${channel}> and kept the root message.${apiTag(api)}`
          : `:fire: <@${deletedBy}> destroyed a thread in <#${channel}> with ${messages.length} messages.${apiTag(api)}`, // todo replace with better emoji
      },
    },
  ];

  if (reason) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Reason:* ${reason}` },
    });
  }

  blocks.push({
    type: "section",
    text: { type: "mrkdwn", text: cdnLine },
  });

  await getLogClient(client).chat.postMessage({
    channel: LOG_CHANNEL,
    text: `Thread ${keepRoot ? "replies " : ""}deleted in <#${channel}>`,
    blocks,
  });
}

export async function logPurge(client, logger, { channel, messages, deletedBy, reason, api }) {
  if (!LOG_CHANNEL) return;

  let cdnUrl = null;

  const lc = getLogClient(client);
  const names = {};
  await Promise.all(
    [...new Set(messages.map((m) => m.user).filter(Boolean))].map(async (u) => {
      try {
        const { user: info } = await lc.users.info({ user: u });
        names[u] = info?.profile?.display_name || info?.real_name || info?.name || u;
      } catch (err) {
        logger.error(`failed to find user ${u}: ${err.message}`);
        try {
          const { user: info } = await client.users.info({ user: u });
          names[u] = info?.profile?.display_name || info?.real_name || info?.name || u;
        } catch {
          names[u] = u;
        }
      }
    }),
  );

  const lines = messages.map((m) => {
    const u = m.user || "unknown";
    return `[${new Date(parseFloat(m.ts) * 1000).toISOString()}] <${u}|${names[u] || u}> ${m.text || ""}`;
  });

  const content = lines.join("\n");

  if (CDN_KEY) {
    try {
      const blob = new Blob([content], { type: "text/plain" });
      const formData = new FormData();
      formData.append("file", blob, `purge-${channel}-${Date.now()}.txt`);

      const res = await fetch("https://cdn.hackclub.com/api/v4/upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${CDN_KEY}` },
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        cdnUrl = data.url;
      } else {
        logger.error(`CDN upload failed: ${res.status} ${await res.text()}`);
      }
    } catch (err) {
      logger.error(`CDN upload error: ${err.message}`);
    }
  }

  const cdnLine = cdnUrl ? `*Archive:* ${cdnUrl}` : "_CDN upload skipped or failed_";

  const blocks = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:broom: <@${deletedBy}> purged ${messages.length} message${messages.length === 1 ? "" : "s"} in <#${channel}>.${apiTag(api)}`,
      },
    },
  ];

  if (reason) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Reason:* ${reason}` },
    });
  }

  blocks.push({
    type: "section",
    text: { type: "mrkdwn", text: cdnLine },
  });

  await getLogClient(client).chat.postMessage({
    channel: LOG_CHANNEL,
    text: `Messages purged in <#${channel}>`,
    blocks,
  });

  return cdnUrl;
}
