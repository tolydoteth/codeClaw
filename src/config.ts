import { config } from "dotenv";
config();

function required(key: string): string {
  const val = process.env[key];
  if (!val) {
    console.error(`Missing required env var: ${key}`);
    process.exit(1);
  }
  return val;
}

// Parse USERS=Name:id,Name:id into a map
function parseUsers(raw?: string): Map<string, number> {
  const map = new Map<string, number>();
  if (!raw) return map;
  for (const entry of raw.split(",")) {
    const [name, id] = entry.trim().split(":");
    if (name && id) map.set(name, Number(id));
  }
  return map;
}

const users = parseUsers(process.env.USERS);

export default {
  telegramToken: required("TELEGRAM_BOT_TOKEN"),
  users,
  allowedUsers: [...users.values()],
  workspaceDir: process.env.WORKSPACE_DIR || "./workspace",
  maxTurns: parseInt(process.env.MAX_TURNS || "25", 10),
};
