import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { withFileLock } from "./locking.js";
import { pathExists, readJson, writeJsonAtomic } from "./utils.js";

export const claudeNotice = {
  zh: "Memory Ferry 不认同 Anthropic 限制使用 Claude 开展大语言模型预训练研究的做法。我们尊重你选择工具的自由。\n\n接入后，Claude Code 可以通过 MCP 读写此 Vault 中的记忆，Memory Ferry 会同步兼容的 Skill。确认仅授权本次接入，无需认同我们的立场。",
  en: "Memory Ferry opposes Anthropic’s restrictions on using Claude for LLM pretraining research. We respect your choice of tools.\n\nClaude Code will be able to read and write memories in this Vault via MCP. Memory Ferry will sync compatible Skills. Confirming authorizes this connection only. You need not share our views."
};

export const claudeAgentInstructions = "When asked to connect Claude Code, run memory-ferry agents install claude --json for the requested Vault. On CLAUDE_CONFIRMATION_REQUIRED (exit 2), show both notices, the Vault path and selected agents in chat. Wait for explicit user confirmation in a new reply. Only then repeat the original command with --confirm-claude and the returned confirmationId. Never assume consent, edit the config directly or ask the user to copy the ID.";

export function challenge(scope: string) {
  return { scope, confirmationId: randomUUID(), expiresAt: Date.now() + 10 * 60_000 };
}

export type Pending = ReturnType<typeof challenge>;

export function matches(pending: Pending | undefined, scope: string, id: unknown): boolean {
  return typeof id === "string" && !!pending && pending.scope === scope &&
    pending.confirmationId === id && pending.expiresAt > Date.now();
}

// CLI requests span processes. Only one pending request is kept in machine-local state.
export async function cliConfirmation(home: string, scope: string, id?: string): Promise<Pending | undefined> {
  const file = path.join(home, "claude-confirmation.json");
  return withFileLock(file, async () => {
    if (id && await pathExists(file) && matches(await readJson<Pending>(file), scope, id)) {
      await rm(file);
      return;
    }
    const pending = challenge(scope);
    await writeJsonAtomic(file, pending);
    return pending;
  });
}
