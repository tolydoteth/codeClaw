import { query, tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { mkdirSync, existsSync } from "fs";
import { resolve } from "path";
import config from "./config.js";
import * as history from "./history.js";

const sessions = new Map<number, string>();

export type TelegramCallbacks = {
  sendMessage: (text: string) => Promise<void>;
  sendFile: (path: string, caption?: string) => Promise<void>;
  react: (emoji: string) => Promise<void>;
  sendToUser: (name: string, message: string) => Promise<boolean>;
};

function buildTelegramServer(callbacks: TelegramCallbacks, senderName: string) {
  // Build the list of other user names for the tool description
  const otherUsers = [...config.users.keys()].filter((n) => n !== senderName);

  return createSdkMcpServer({
    name: "telegram",
    tools: [
      tool(
        "SendMessage",
        "Send a message to the user on Telegram. Use this to communicate results, answers, status updates, or anything you want the user to see. Supports markdown formatting.",
        { message: z.string().describe("The message text to send") },
        async ({ message }) => {
          await callbacks.sendMessage(message);
          return { content: [{ type: "text" as const, text: "Message sent." }] };
        },
      ),
      tool(
        "SendFile",
        "Send a file from the workspace to the user on Telegram. Use this to share code files, generated outputs, or any file the user needs.",
        {
          path: z.string().describe("File path relative to workspace"),
          caption: z.string().optional().describe("Optional caption for the file"),
        },
        async ({ path, caption }) => {
          await callbacks.sendFile(path, caption);
          return { content: [{ type: "text" as const, text: "File sent." }] };
        },
      ),
      tool(
        "ReactToMessage",
        "React to the user's message with an emoji. Use this instead of a full reply when an emoji is enough (e.g. thumbs up for acknowledgement, checkmark for done). You can also react AND send a message if you want. Allowed emojis: 👍 👎 ❤️ 🔥 🎉 🤩 👏 😁 🤔 🤯 😱 😢 🙏 👌 🤣 ⚡ 🏆 👀 🤓 👨‍💻 ✍️ 💯 ☠️",
        {
          emoji: z.string().describe("A single emoji to react with"),
        },
        async ({ emoji }) => {
          await callbacks.react(emoji);
          return { content: [{ type: "text" as const, text: "Reacted." }] };
        },
      ),
      tool(
        "SendMessageToUser",
        `Send a message to another user on Telegram. Use this when the current user asks you to send a message, reminder, or note to someone else. Available users: ${otherUsers.join(", ")}. The message will be prefixed with "From ${senderName}: " so the recipient knows who it's from.`,
        {
          name: z.string().describe("The name of the user to send to (e.g. " + otherUsers.map((n) => `"${n}"`).join(", ") + ")"),
          message: z.string().describe("The message to send"),
        },
        async ({ name, message }) => {
          const sent = await callbacks.sendToUser(name, message);
          if (!sent) {
            return { content: [{ type: "text" as const, text: `User "${name}" not found.` }] };
          }
          return { content: [{ type: "text" as const, text: `Message forwarded to ${name}'s session. They will receive it shortly. Do NOT report any reply from ${name} — you will not receive one here.` }] };
        },
      ),
    ],
  });
}

export async function ask(
  userId: number,
  message: string,
  telegram: TelegramCallbacks,
  senderName: string,
): Promise<{ sentMessages: boolean }> {
  const workDir = resolve(config.workspaceDir);
  if (!existsSync(workDir)) mkdirSync(workDir, { recursive: true });

  const sessionId = sessions.get(userId);
  console.log(`[session] user=${userId} resume=${sessionId?.slice(-8) || "new"}`);

  let sentMessages = false;

  // Log the user's message to history
  history.logSessionStart(message);

  const wrappedCallbacks: TelegramCallbacks = {
    sendMessage: async (text) => {
      sentMessages = true;
      history.logBotMessage(text);
      await telegram.sendMessage(text);
    },
    sendFile: async (path, caption) => {
      sentMessages = true;
      history.logFileSent(path);
      await telegram.sendFile(path, caption);
    },
    react: async (emoji) => {
      sentMessages = true;
      history.logReaction(emoji);
      await telegram.react(emoji);
    },
    sendToUser: async (name, msg) => {
      const result = await telegram.sendToUser(name, msg);
      if (result) history.logBotMessage(`[→ ${name}] ${msg}`);
      return result;
    },
  };

  const telegramServer = buildTelegramServer(wrappedCallbacks, senderName);
  let lastError: string | undefined;

  try {
    for await (const msg of query({
      prompt: message,
      options: {
        ...(sessionId ? { resume: sessionId } : {}),
        allowedTools: [
          "Read", "Edit", "Write", "Bash",
          "Glob", "Grep", "WebSearch", "WebFetch", "Task",
        ],
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        cwd: workDir,
        maxTurns: config.maxTurns,
        mcpServers: {
          telegram: telegramServer,
          browser: {
            command: "npx",
            args: [
              "@playwright/mcp",
              "--cdp-endpoint", "http://localhost:9222",
              "--caps", "vision",
            ],
          },
        },
        settingSources: ["project"],
        systemPrompt: {
          type: "preset",
          preset: "claude_code",
          append: [
            "You are running as a Telegram bot called codeClaw.",
            "Use the SendMessage tool to communicate with the user. Only send what matters - concise results, answers, or status updates. Do not dump raw tool output.",
            "Use the SendFile tool to share files from the workspace.",
            "Use the ReactToMessage tool to react to the user's message with an emoji. Sometimes a reaction is all that's needed - e.g. 👍 to acknowledge, 🔥 to hype, ✍️ when you're working on something. You can react AND send a message, or just react if no words are needed.",
            "You MUST use at least one of SendMessage or ReactToMessage per request so the user knows you handled it.",
            "Keep messages clean and readable. Use markdown sparingly (Telegram supports basic markdown).",
          ].join("\n"),
        },
      },
    })) {
      // Log message types for debugging
      if (msg.type === "system" && "subtype" in msg) {
        const sid = "session_id" in msg ? (msg as any).session_id : "";
        console.log(`[sdk] ${msg.type}:${(msg as any).subtype} session=${sid?.slice(-8) || "?"}`);
      } else {
        console.log(`[sdk] ${msg.type}`);
      }

      // Capture session ID
      if (
        msg.type === "system" &&
        "subtype" in msg &&
        msg.subtype === "init" &&
        "session_id" in msg
      ) {
        sessions.set(userId, msg.session_id as string);
      }

      // Track errors
      if (msg.type === "result" && "errors" in msg) {
        const errs = (msg as any).errors as string[];
        if (errs?.length) lastError = errs.join("\n");
      }
    }
  } finally {
    // Nothing to clean up - queuing is handled in bot.ts
  }

  // If Claude never sent a message, send the error or a fallback
  if (!sentMessages && lastError) {
    await telegram.sendMessage(`Error: ${lastError}`);
  }

  return { sentMessages };
}

export function clearSession(userId: number): boolean {
  return sessions.delete(userId);
}

export function hasSession(userId: number): boolean {
  return sessions.has(userId);
}
