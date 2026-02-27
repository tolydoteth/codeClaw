import bot from "./bot.js";
import config from "./config.js";

console.log("codeClaw starting...");
console.log(
  `Allowed users: ${
    config.allowedUsers.length
      ? config.allowedUsers.join(", ")
      : "ALL (set ALLOWED_USER_IDS to restrict)"
  }`,
);
console.log(`Workspace: ${config.workspaceDir}`);

bot.launch();
console.log("Bot is running. Send a message on Telegram.");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
