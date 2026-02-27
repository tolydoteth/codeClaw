import { Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import { createWriteStream, existsSync, mkdirSync, statSync } from "fs";
import { join, resolve } from "path";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import { ask, clearSession, hasSession, type TelegramCallbacks } from "./claude.js";
import config from "./config.js";

const bot = new Telegraf(config.telegramToken);

// --- helpers ---

function isAllowed(userId: number): boolean {
  return config.allowedUsers.length === 0 || config.allowedUsers.includes(userId);
}

function chunk(text: string, max = 4096): string[] {
  const parts: string[] = [];
  while (text.length > 0) {
    if (text.length <= max) {
      parts.push(text);
      break;
    }
    let i = text.lastIndexOf("\n", max);
    if (i < max / 2) i = max;
    parts.push(text.slice(0, i));
    text = text.slice(i);
  }
  return parts;
}

function getUserName(userId: number): string {
  for (const [name, id] of config.users) {
    if (id === userId) return name;
  }
  return String(userId);
}

function makeTelegramCallbacks(chatId: number, messageId: number): TelegramCallbacks {
  return {
    sendMessage: async (text: string) => {
      for (const part of chunk(text)) {
        await bot.telegram.sendMessage(chatId, part);
      }
    },
    sendFile: async (path: string, caption?: string) => {
      const workspace = resolve(config.workspaceDir);
      const full = resolve(join(workspace, path));

      if (!full.startsWith(workspace)) {
        await bot.telegram.sendMessage(chatId, "Cannot send file: invalid path.");
        return;
      }
      if (!existsSync(full)) {
        await bot.telegram.sendMessage(chatId, `File not found: ${path}`);
        return;
      }

      await bot.telegram.sendDocument(chatId, {
        source: full,
        filename: path.split("/").pop()!,
      }, caption ? { caption } : {});
    },
    react: async (emoji: string) => {
      if (!messageId) return; // skip for cross-user messages (no source msg)
      await bot.telegram.callApi("setMessageReaction", {
        chat_id: chatId,
        message_id: messageId,
        reaction: [{ type: "emoji", emoji } as any],
      });
    },
    sendToUser: async (name: string, message: string) => {
      const targetId = config.users.get(name);
      if (!targetId) return false;
      const senderName = getUserName(chatId);
      // Route through Dino's session so it can act on the message.
      // Include explicit instruction to prevent ping-pong loops.
      enqueueMessage(targetId, targetId, 0,
        `[Forwarded message from ${senderName}]: ${message}\n\n` +
        `Deliver this to the user via SendMessage. Do NOT use SendMessageToUser to reply or confirm back to ${senderName} — that would create an infinite loop.`);
      return true;
    },
  };
}

async function ensureWorkspace(): Promise<string> {
  const dir = resolve(config.workspaceDir);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

async function downloadFile(url: string, dest: string) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status}`);
  const ws = createWriteStream(dest);
  await pipeline(Readable.fromWeb(res.body as any), ws);
}

// --- message batching & queuing ---

type PendingBatch = {
  messages: string[];
  timer: NodeJS.Timeout;
  chatId: number;
  lastMsgId: number;
  typingInterval: NodeJS.Timeout;
};

const DEBOUNCE_MS = 1500;
const pending = new Map<number, PendingBatch>();
const queued = new Map<number, Array<{ text: string; chatId: number; msgId: number }>>();
const busy = new Set<number>();

function enqueueMessage(userId: number, chatId: number, msgId: number, text: string) {
  const existing = pending.get(userId);

  if (existing) {
    // Another message while debouncing - add to batch, reset timer
    clearTimeout(existing.timer);
    existing.messages.push(text);
    existing.lastMsgId = msgId;
    existing.timer = setTimeout(() => flushBatch(userId), DEBOUNCE_MS);
    console.log(`[batch] user=${userId} buffered (${existing.messages.length} msgs)`);
  } else {
    // First message - start debounce timer + typing indicator
    const typingInterval = setInterval(() => {
      bot.telegram.sendChatAction(chatId, "typing").catch(() => {});
    }, 5000);
    // Send typing immediately
    bot.telegram.sendChatAction(chatId, "typing").catch(() => {});

    const timer = setTimeout(() => flushBatch(userId), DEBOUNCE_MS);
    pending.set(userId, { messages: [text], timer, chatId, lastMsgId: msgId, typingInterval });
    console.log(`[batch] user=${userId} started debounce`);
  }
}

function flushBatch(userId: number) {
  const batch = pending.get(userId);
  if (!batch) return;
  pending.delete(userId);

  const combined = batch.messages.join("\n");
  const { chatId, lastMsgId, typingInterval } = batch;

  if (busy.has(userId)) {
    // Claude is still working on a previous message - queue this batch
    console.log(`[queue] user=${userId} busy, queuing: "${combined.slice(0, 60)}"`);
    const q = queued.get(userId) || [];
    q.push({ text: combined, chatId, msgId: lastMsgId });
    queued.set(userId, q);
    clearInterval(typingInterval);
    return;
  }

  processMessage(userId, combined, chatId, lastMsgId, typingInterval);
}

function processMessage(
  userId: number,
  text: string,
  chatId: number,
  msgId: number,
  typingInterval: NodeJS.Timeout,
) {
  busy.add(userId);
  const callbacks = makeTelegramCallbacks(chatId, msgId);
  const senderName = getUserName(userId);

  console.log(`[msg] user=${userId} (${senderName}) processing: "${text.slice(0, 80)}"`);

  ask(userId, text, callbacks, senderName)
    .then(() => console.log(`[claude] done for user=${userId}`))
    .catch(async (err) => {
      console.error(`[claude] error for user=${userId}:`, err);
      await bot.telegram.sendMessage(chatId, `Error: ${err.message}`).catch(() => {});
    })
    .finally(() => {
      clearInterval(typingInterval);
      busy.delete(userId);

      // Process next queued batch if any
      const q = queued.get(userId);
      if (q && q.length > 0) {
        const next = q.shift()!;
        if (q.length === 0) queued.delete(userId);

        console.log(`[queue] user=${userId} processing next: "${next.text.slice(0, 60)}"`);
        const nextTyping = setInterval(() => {
          bot.telegram.sendChatAction(next.chatId, "typing").catch(() => {});
        }, 5000);
        bot.telegram.sendChatAction(next.chatId, "typing").catch(() => {});

        processMessage(userId, next.text, next.chatId, next.msgId, nextTyping);
      }
    });
}

// --- middleware ---

bot.use(async (ctx, next) => {
  if (!ctx.from || !isAllowed(ctx.from.id)) {
    return ctx.reply("Not authorized.");
  }
  return next();
});

// --- commands ---

bot.command("start", (ctx) =>
  ctx.reply(
    "codeClaw ready.\n\n" +
    "Send me any message and I'll run it through Claude Code.\n\n" +
    "Commands:\n" +
    "/new - Start a fresh session\n" +
    "/restart - Restart the bot (picks up code changes)\n" +
    "/getfile <path> - Get a file from workspace\n" +
    "/status - Current session info\n\n" +
    "You can also send files/photos and I'll save them to the workspace.",
  ),
);

bot.command("restart", async (ctx) => {
  await ctx.reply("Restarting...");
  // Give the message time to send, then exit.
  // The run.sh wrapper will restart the process.
  setTimeout(() => process.exit(0), 500);
});

bot.command("new", async (ctx) => {
  clearSession(ctx.from!.id);
  await ctx.reply("Session cleared. Next message starts a new conversation.");
});

bot.command("status", async (ctx) => {
  const userId = ctx.from!.id;
  const active = hasSession(userId);
  const dir = resolve(config.workspaceDir);
  const pendingCount = pending.get(userId)?.messages.length || 0;
  const queuedCount = queued.get(userId)?.length || 0;
  const isBusy = busy.has(userId);
  await ctx.reply(
    `Session: ${active ? "active (use /new to reset)" : "none"}\n` +
    `Workspace: ${dir}\n` +
    `Status: ${isBusy ? "processing" : "idle"}` +
    (pendingCount ? ` | buffering ${pendingCount} msgs` : "") +
    (queuedCount ? ` | ${queuedCount} queued` : ""),
  );
});

bot.command("getfile", async (ctx) => {
  const filePath = ctx.message.text.replace(/^\/getfile\s*/, "").trim();
  if (!filePath) return ctx.reply("Usage: /getfile <path>");

  const workspace = resolve(config.workspaceDir);
  const full = resolve(join(workspace, filePath));

  if (!full.startsWith(workspace)) return ctx.reply("Invalid path.");
  if (!existsSync(full)) return ctx.reply("File not found.");

  const stat = statSync(full);
  if (stat.isDirectory()) return ctx.reply("That's a directory. Specify a file.");

  await ctx.replyWithDocument({
    source: full,
    filename: filePath.split("/").pop()!,
  });
});

// --- file uploads ---

bot.on(message("document"), async (ctx) => {
  const doc = ctx.message.document;
  const workspace = await ensureWorkspace();
  const fileName = doc.file_name || `file_${Date.now()}`;
  const dest = join(workspace, fileName);

  try {
    const link = await ctx.telegram.getFileLink(doc.file_id);
    await downloadFile(link.href, dest);
  } catch (err: any) {
    await ctx.reply(`Failed to download file: ${err.message}`);
    return;
  }

  const caption = ctx.message.caption || "";
  const prompt = caption
    ? `I uploaded a file "${fileName}" to the workspace. ${caption}`
    : `I uploaded a file "${fileName}" to the workspace. Acknowledge it briefly.`;

  enqueueMessage(ctx.from!.id, ctx.chat.id, ctx.message.message_id, prompt);
});

bot.on(message("photo"), async (ctx) => {
  const photo = ctx.message.photo.at(-1)!;
  const workspace = await ensureWorkspace();
  const fileName = `photo_${Date.now()}.jpg`;
  const dest = join(workspace, fileName);

  try {
    const link = await ctx.telegram.getFileLink(photo.file_id);
    await downloadFile(link.href, dest);
  } catch (err: any) {
    await ctx.reply(`Failed to download photo: ${err.message}`);
    return;
  }

  const caption = ctx.message.caption || "Photo uploaded.";
  enqueueMessage(
    ctx.from!.id,
    ctx.chat.id,
    ctx.message.message_id,
    `I uploaded a photo "${fileName}" to the workspace. ${caption}`,
  );
});

// --- text messages ---

bot.on(message("text"), (ctx) => {
  enqueueMessage(ctx.from!.id, ctx.chat.id, ctx.message.message_id, ctx.message.text);
});

export default bot;
