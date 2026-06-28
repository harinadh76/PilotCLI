import * as readline from "node:readline";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { runAgent } from "./harness.ts";
import { LiveModel } from "./model.ts";
import { runEval } from "./eval.ts";
import { PlanState, Budget } from "./plan.ts";

export type Command =
  | { kind: "run"; task: string }
  | { kind: "chat"; message: string }
  | { kind: "save"; filename: string }
  | { kind: "load"; filename: string }
  | { kind: "eval" }
  | { kind: "help" }
  | { kind: "compact" }
  | { kind: "quit" }
  | { kind: "provider"; url: string }
  | { kind: "model"; name: string }
  | { kind: "apikey"; key: string }
  | { kind: "status" }
  | { kind: "unknown"; raw: string };

export function parseCommand(line: string): Command {
  const trimmed = line.trim();
  if (!trimmed) return { kind: "help" };
  if (trimmed === "quit" || trimmed === "exit") return { kind: "quit" };
  if (trimmed === "help" || trimmed === "?") return { kind: "help" };
  if (trimmed === "compact") return { kind: "compact" };
  if (trimmed === "eval") return { kind: "eval" };
  if (trimmed === "status") return { kind: "status" };
  const mProv = /^provider\s+(.+)$/.exec(trimmed);
  if (mProv) return { kind: "provider", url: mProv[1] };
  const mMod = /^model\s+(.+)$/.exec(trimmed);
  if (mMod) return { kind: "model", name: mMod[1] };
  const mKey = /^apikey\s+(.+)$/.exec(trimmed);
  if (mKey) return { kind: "apikey", key: mKey[1] };
  const mChat = /^chat\s+(.+)$/.exec(trimmed);
  if (mChat) return { kind: "chat", message: mChat[1] };
  const mSave = /^save\s+(.+)$/.exec(trimmed);
  if (mSave) return { kind: "save", filename: mSave[1] };
  const mLoad = /^load\s+(.+)$/.exec(trimmed);
  if (mLoad) return { kind: "load", filename: mLoad[1] };
  const m = /^run\s+(.+)$/.exec(trimmed);
  if (m) return { kind: "run", task: m[1] };
  return { kind: "unknown", raw: trimmed };
}

export function helpText(): string {
  return [
    "harness commands:",
    "  run <task>   plan/act/observe loop for one task against the live model",
    "  chat <msg>   chat directly with the model without running tools",
    "  save <file>  save current session to .sessions/<file>.json",
    "  load <file>  load session from .sessions/<file>.json",
    "  eval         run the offline eval and print pass/fail counts",
    "  compact      summarize the agent's history to save context",
    "  provider <U> set OpenAI-compatible endpoint URL",
    "  model <M>    set model name (e.g., llama-3.3-70b-versatile)",
    "  apikey <K>   set API key",
    "  status       show current configuration",
    "  help         show this message",
    "  quit         exit",
  ].join("\n");
}

export function isInteractive(): boolean {
  return process.stdin.isTTY === true && process.argv.includes("--repl");
}

export async function repl(sandbox: string): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log(helpText());
  const ask = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));
    
  const askApproval = async (toolName: string, args: any): Promise<{ approved: boolean; modifiedArgs?: any } | boolean> => {
    let currentArgs = args;
    while (true) {
      const argsStr = JSON.stringify(currentArgs, null, 2);
      console.log(`\n[AGENT REQUEST] The agent wants to run tool: \x1b[36m${toolName}\x1b[0m`);
      console.log(`Arguments:\n${argsStr}`);
      const answer = await ask("Approve this action? (y/n/e to edit): ");
      const lower = answer.trim().toLowerCase();
      if (lower === "y" || lower === "yes") return { approved: true, modifiedArgs: currentArgs };
      if (lower === "n" || lower === "no") return false;
      if (lower === "e" || lower === "edit") {
        const tmpPath = path.join(os.tmpdir(), `pilotcli-edit-${Date.now()}.json`);
        fs.writeFileSync(tmpPath, JSON.stringify(currentArgs, null, 2));
        const editor = process.env.EDITOR || "nano";
        try {
          execSync(`${editor} ${tmpPath}`, { stdio: "inherit" });
          const edited = JSON.parse(fs.readFileSync(tmpPath, "utf8"));
          currentArgs = edited;
        } catch (e: any) {
          console.error(`\nFailed to edit or parse JSON: ${e.message}\nContinuing with previous arguments...`);
        }
      }
    }
  };

  let agentState: any;
  let currentProviderUrl = "https://api.groq.com/openai/v1/chat/completions";
  let currentModelName = "llama-3.3-70b-versatile";
  let currentApiKey = process.env.GROQ_API_KEY || process.env.API_KEY || "";
  let chatHistory: { role: string; content: string }[] = [];

  while (true) {
    const line = await ask("agent> ");
    const cmd = parseCommand(line);
    if (cmd.kind === "quit") break;
    if (cmd.kind === "help") {
      console.log(helpText());
      continue;
    }
    if (cmd.kind === "eval") {
      const liveModel = new LiveModel(currentProviderUrl, currentApiKey, currentModelName);
      const e = await runEval(sandbox, liveModel);
      console.log(`eval: passed=${e.passed} failed=${e.failed}`);
      continue;
    }
    if (cmd.kind === "compact") {
      if (!agentState) {
        console.log("No agent state to compact. Run a task first.");
        continue;
      }
      console.log("Compacting memory (this may take a few seconds)...");
      const apiKey = currentApiKey;
      if (!apiKey && currentProviderUrl.includes("groq.com")) {
        console.error("API key is not set. Use 'apikey <key>' to set it.");
        continue;
      }
      
      const traceStr = JSON.stringify(agentState.trace.filter((t: any) => t.event === 'tool' || t.event === 'start'), null, 2);
      const prompt = `You are an AI assistant. Summarize the following execution trace and current goal into a concise paragraph describing what has been accomplished and the current state of the project. Goal: ${agentState.plan.goal}\nTrace: ${traceStr}`;
      
      try {
        const res = await fetch(currentProviderUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: currentModelName,
            messages: [{ role: "user", content: prompt }]
          })
        });
        
        if (!res.ok) {
          throw new Error(`Groq API error: ${res.status} ${await res.text()}`);
        }
        const data = await res.json();
        const summary = data.choices?.[0]?.message?.content?.trim() || "Summary failed.";
        
        agentState.plan.goal = `[COMPACTED HISTORY]: ${summary}`;
        agentState.trace = [];
        console.log(`\\n[Memory Compacted]\\n${summary}\\n`);
      } catch (err: any) {
        console.error(`Failed to compact: ${err.message}`);
      }
      continue;
    }
    if (cmd.kind === "provider") {
      currentProviderUrl = cmd.url;
      console.log(`[Switched provider URL to ${currentProviderUrl}]`);
      continue;
    }
    if (cmd.kind === "model") {
      currentModelName = cmd.name;
      console.log(`[Switched model to ${currentModelName}]`);
      continue;
    }
    if (cmd.kind === "apikey") {
      currentApiKey = cmd.key;
      console.log(`[API Key updated]`);
      continue;
    }
    if (cmd.kind === "status") {
      console.log(`Current Configuration:`);
      console.log(`  Provider URL : ${currentProviderUrl}`);
      console.log(`  Model        : ${currentModelName}`);
      console.log(`  API Key      : ${currentApiKey ? '***SET***' : 'NOT SET'}`);
      continue;
    }
    if (cmd.kind === "save") {
      const sessDir = path.join(sandbox, ".sessions");
      if (!fs.existsSync(sessDir)) fs.mkdirSync(sessDir, { recursive: true });
      const sessPath = path.join(sessDir, `${cmd.filename}.json`);
      const serialized = {
        agentState: agentState ? {
          plan: { goal: agentState.plan.goal, items: agentState.plan.items },
          budget: agentState.budget.snapshot(),
          trace: agentState.trace,
        } : null,
        chatHistory
      };
      fs.writeFileSync(sessPath, JSON.stringify(serialized, null, 2), "utf8");
      console.log(`[Saved session to ${sessPath}]`);
      continue;
    }
    if (cmd.kind === "load") {
      const sessPath = path.join(sandbox, ".sessions", `${cmd.filename}.json`);
      if (!fs.existsSync(sessPath)) {
        console.error(`Session file not found: ${sessPath}`);
        continue;
      }
      try {
        const raw = JSON.parse(fs.readFileSync(sessPath, "utf8"));
        chatHistory = raw.chatHistory || [];
        if (raw.agentState) {
          const p = new PlanState(raw.agentState.plan.goal);
          p.rewrite(raw.agentState.plan.items);
          const b = new Budget();
          Object.assign(b, raw.agentState.budget);
          agentState = { plan: p, budget: b, trace: raw.agentState.trace };
        } else {
          agentState = undefined;
        }
        console.log(`[Loaded session from ${sessPath}]`);
      } catch (err: any) {
        console.error(`Failed to load session: ${err.message}`);
      }
      continue;
    }
    if (cmd.kind === "chat") {
      const apiKey = currentApiKey;
      if (!apiKey && currentProviderUrl.includes("groq.com")) {
        console.error("API key is not set. Use 'apikey <key>' to set it.");
        continue;
      }
      chatHistory.push({ role: "user", content: cmd.message });
      try {
        const res = await fetch(currentProviderUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: currentModelName,
            messages: chatHistory
          })
        });
        
        if (!res.ok) {
          throw new Error(`API error: ${res.status} ${await res.text()}`);
        }
        const data = await res.json();
        const reply = data.choices?.[0]?.message?.content?.trim() || "";
        console.log(`\x1b[32m[Model]:\x1b[0m ${reply}`);
        chatHistory.push({ role: "assistant", content: reply });
      } catch (err: any) {
        console.error(`Chat failed: ${err.message}`);
        chatHistory.pop();
      }
      continue;
    }
    if (cmd.kind === "run") {
      console.log(`Starting agent loop for task: ${cmd.task}`);
      const liveModel = new LiveModel(currentProviderUrl, currentApiKey, currentModelName);
      const r = await runAgent(cmd.task, sandbox, askApproval, liveModel, agentState);
      agentState = r.state;
      
      // If the agent crashed, print the error so it's not silently hidden!
      const errorEvent = r.trace.find(t => t.event === "stop" && t.reason === "model_error");
      if (errorEvent) {
        console.error(`\n[AGENT CRASHED] ${errorEvent.error}`);
      }

      console.log(r.plan);
      console.log("---");
      if (r.finalAnswer) {
        console.log(`\x1b[35m[AGENT FINAL ANSWER]\x1b[0m\n${r.finalAnswer}\n---`);
      }
      console.log(
        `turns=${r.budget.turnsUsed} tokens=${r.budget.tokensUsed} ` +
          `dollars=$${r.budget.dollarsUsed.toFixed(3)} passed=${r.passed}`,
      );
      continue;
    }
    console.log(`unknown command: ${cmd.raw}; type 'help'`);
  }
  rl.close();
}
