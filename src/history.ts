import { appendFileSync, mkdirSync, existsSync } from "fs";
import { join, resolve } from "path";
import config from "./config.js";

function historyDir(): string {
  const dir = join(resolve(config.workspaceDir), "history");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function todayFile(): string {
  const date = new Date().toISOString().slice(0, 10);
  return join(historyDir(), `${date}.md`);
}

function time(): string {
  return new Date().toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sanitize(text: string): string {
  // Indent multi-line messages so they stay within the markdown block
  return text.replace(/\n/g, "\n> ");
}

export function logSessionStart(userMessage: string) {
  appendFileSync(
    todayFile(),
    `\n---\n### ${time()}\n\n**User:** ${sanitize(userMessage)}\n`,
  );
}

export function logBotMessage(text: string) {
  appendFileSync(todayFile(), `\n**Dino:** ${sanitize(text)}\n`);
}

export function logReaction(emoji: string) {
  appendFileSync(todayFile(), `\n**Dino:** reacted ${emoji}\n`);
}

export function logFileSent(path: string) {
  appendFileSync(todayFile(), `\n**Dino:** sent file \`${path}\`\n`);
}
