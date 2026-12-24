import { WebClient } from "@slack/web-api";

const c = process.env.PUBLIC_LOG_CHANNEL;
const t = process.env.SLACK_BOT_TOKEN;
let bot = null;
const apiTag = (api) => (api ? " _(via API)_" : "");

function getLogClient(client) {
  if (!t) return client;

  if (!bot) {
    bot = new WebClient(t);
  }

  return bot;
}

export async function publicLogDelete(client, { channel, deletedBy, api = false }) {
  if (!c) return;

  await getLogClient(client).chat.postMessage({
    channel: c,
    text: `Message deleted in <#${channel}>${api ? " (via API)" : ""}`,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `:win10-trash: <@${deletedBy}> deleted a message in <#${channel}>.${apiTag(api)}`,
        },
      },
    ],
  });
}

export async function publicLogThread(
  client,
  { channel, messages, deletedBy, api = false, keepRoot = false },
) {
  if (!c) return;

  await getLogClient(client).chat.postMessage({
    channel: c,
    text: `Thread ${keepRoot ? "replies " : ""}deleted in <#${channel}>${api ? " (via API)" : ""}`,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `:explode: <@${deletedBy}> \`sudo rm -rf\`ed ${keepRoot ? `${messages.length} ${messages.length === 1 ? "reply" : "replies"} from a thread` : `a thread with ${messages.length} messages`} in <#${channel}>.${apiTag(api)}`,
        },
      },
    ],
  });
}

export async function publicLogPurge(client, { channel, count, deletedBy, api = false }) {
  if (!c) return;

  await getLogClient(client).chat.postMessage({
    channel: c,
    text: `Messages purged in <#${channel}>${api ? " (via API)" : ""}`,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `:broom: <@${deletedBy}> purged ${count} message${count === 1 ? "" : "s"} in <#${channel}>.${apiTag(api)}`,
        },
      },
    ],
  });
}
