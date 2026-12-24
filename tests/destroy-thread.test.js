import { beforeEach, expect, mock, test } from "bun:test";

// Bun shares mock.module stubs across files and purge-command.test.js stubs purge.js, so the
// thread deletion here goes through a query-suffixed import that always loads the real module.
const calls = { deleted: [], thread: [], publicThread: [], notified: [], audit: [], fd: [] };
const locks = [];
const record = (list) => async (_first, details) => {
  list.push(details);
};

mock.module("../lib/perms.js", () => ({ canManage: async () => true }));
mock.module("../lib/ratelimiter.js", () => ({
  RateLimiter: class {
    async deleteBatch(client, _logger, channel, messages) {
      for (const { ts } of messages) await client.chat.delete({ channel, ts });
      return { dc: messages.length, ec: 0 };
    }
  },
}));
mock.module("../lib/logger.js", () => ({
  logPurge: async () => {},
  notifyPurgeDeletion: async () => {},
  logThread: async (_client, _logger, details) => {
    calls.thread.push(details);
    return "https://cdn.example/archive.txt";
  },
  notifyThreadDeletion: record(calls.notified),
}));
mock.module("../lib/public-logger.js", () => ({
  publicLogPurge: async () => {},
  publicLogThread: record(calls.publicThread),
}));
mock.module("../lib/auditLog.js", () => ({
  auditPurge: async () => {},
  auditThread: record(calls.audit),
}));
mock.module("../lib/fd.js", () => ({ fdReportNuke: record(calls.fd) }));
mock.module("../lib/moderation.js", () => ({
  areWeEnterprise: true,
  hideThread: async () => locks.push("hide"),
  lockThread: async () => locks.push("lock"),
  unlockThread: async () => locks.push("unlock"),
}));

const { purge } = await import("../lib/purge.js?real");
mock.module("../lib/purge.js", () => ({ purge }));
const { default: shortcut } = await import("../lib/shortcuts/destroy_thread.js?real");

const ROOT = "1690000000.000001";
const REPLIES = ["1690000000.000002", "1690000000.000003", "1690000000.000004"];
const logger = { info() {}, warn() {}, error() {} };

beforeEach(() => {
  for (const list of Object.values(calls)) list.length = 0;
  locks.length = 0;
});

// Mimics Slack: replies come a page at a time and the root leads every response.
function slackThread(replies = REPLIES, pageSize = 2) {
  const alive = [ROOT, ...replies];
  let fetches = 0;
  return {
    alive,
    client: {
      conversations: {
        replies: async () => {
          if (++fetches > 20) throw new Error("purge never finished");
          if (!alive.length) {
            throw Object.assign(new Error("gone"), { data: { error: "thread_not_found" } });
          }
          const root = alive.filter((ts) => ts === ROOT);
          const page = alive.filter((ts) => ts !== ROOT).slice(0, pageSize);
          return { messages: [...root, ...page].map((ts) => ({ ts, user: "U999" })) };
        },
      },
      chat: {
        delete: async ({ ts }) => {
          calls.deleted.push(ts);
          alive.splice(alive.indexOf(ts), 1);
        },
      },
    },
  };
}

async function submit(thread, { keepRoot = false, mode = "delete", fd = false } = {}) {
  await shortcut.handleView({
    view: {
      private_metadata: JSON.stringify({ channel: "C123", threadTs: ROOT }),
      state: {
        values: {
          destroy_mode: { destroy_mode_select: { selected_option: { value: mode } } },
          keep_root: {
            keep_root_checkbox: { selected_options: keepRoot ? [{ value: "keep_root" }] : [] },
          },
          reason: { reason_input: { value: "Test" } },
          fd: { fd_checkbox: { selected_options: fd ? [{ value: "fd" }] : [] } },
        },
      },
    },
    body: { user: { id: "U123" } },
    client: {},
    context: { userClient: thread.client },
    logger,
  });
}

async function openedBlocks(message) {
  let view;
  await shortcut.execute({
    shortcut: { trigger_id: "T", user: { id: "U123" }, channel: { id: "C123" }, message },
    client: {
      views: {
        open: async (args) => {
          view = args.view;
        },
      },
    },
    context: { userClient: {} },
    logger,
  });
  // Slack rejects the whole modal if any option's text or description is over 75 characters.
  for (const option of view.blocks.flatMap((block) => block.element?.options || [])) {
    expect(option.text.text.length).toBeLessThanOrEqual(75);
    expect(option.description?.text.length ?? 0).toBeLessThanOrEqual(75);
  }
  return view.blocks.map((block) => block.block_id).filter(Boolean);
}

test("keeping the root deletes every page of replies and nothing else", async () => {
  const thread = slackThread();
  await submit(thread, { keepRoot: true, fd: true });

  expect(thread.alive).toEqual([ROOT]);
  expect(calls.deleted).toEqual(REPLIES);
  expect(calls.thread.flatMap(({ messages }) => messages.map(({ ts }) => ts))).toEqual(REPLIES);
  expect(calls.notified[0].messages.map(({ ts }) => ts)).toEqual(REPLIES);
  for (const list of [calls.thread, calls.publicThread, calls.notified, calls.audit, calls.fd]) {
    expect(list.every(({ keepRoot }) => keepRoot === true)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
  }
  expect(locks).toEqual(["lock", "unlock"]);
});

test("keeping the root overrides the hide option", async () => {
  const thread = slackThread();
  await submit(thread, { keepRoot: true, mode: "hide" });
  expect(thread.alive).toEqual([ROOT]);
  expect(locks).not.toContain("hide");
});

test("keeping the root does nothing when there are no replies", async () => {
  const thread = slackThread([]);
  await submit(thread, { keepRoot: true });
  expect(thread.alive).toEqual([ROOT]);
  expect(calls.thread).toEqual([]);
  expect(calls.publicThread).toEqual([]);
});

test("leaving the box unticked still destroys the whole thread", async () => {
  const thread = slackThread();
  await submit(thread);
  expect(thread.alive).toEqual([]);
  expect(calls.deleted).toContain(ROOT);
  expect(locks).toEqual(["lock"]);
});

test("leaving the box unticked still hides the thread", async () => {
  const thread = slackThread();
  await submit(thread, { mode: "hide" });
  expect(calls.deleted).toEqual([]);
  expect(locks).toEqual(["lock", "hide", "unlock"]);
});

test("the checkbox only shows on messages that are in a thread", async () => {
  expect(await openedBlocks({ ts: ROOT, thread_ts: ROOT })).toContain("keep_root");
  expect(await openedBlocks({ ts: REPLIES[0], thread_ts: ROOT })).toContain("keep_root");
  expect(await openedBlocks({ ts: ROOT })).not.toContain("keep_root");
});
