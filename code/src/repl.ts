import * as readline from "node:readline";
import { runAgent } from "./harness.ts";
import { runEval } from "./eval.ts";

export type Command =
  | { kind: "run"; task: string }
  | { kind: "eval" }
  | { kind: "help" }
  | { kind: "compact" }
  | { kind: "quit" }
  | { kind: "unknown"; raw: string };

export function parseCommand(line: string): Command {
  const trimmed = line.trim();
  if (!trimmed) return { kind: "help" };
  if (trimmed === "quit" || trimmed === "exit") return { kind: "quit" };
  if (trimmed === "help" || trimmed === "?") return { kind: "help" };
  if (trimmed === "compact") return { kind: "compact" };
  if (trimmed === "eval") return { kind: "eval" };
  const m = /^run\s+(.+)$/.exec(trimmed);
  if (m) return { kind: "run", task: m[1] };
  return { kind: "unknown", raw: trimmed };
}

export function helpText(): string {
  return [
    "harness commands:",
    "  run <task>   plan/act/observe loop for one task against the live model",
    "  eval         run the offline eval and print pass/fail counts",
    "  compact      summarize the agent's history to save context",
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
    
  const askApproval = async (toolName: string, args: any): Promise<boolean> => {
    const argsStr = JSON.stringify(args, null, 2);
    console.log(`\n[AGENT REQUEST] The agent wants to run tool: \x1b[36m${toolName}\x1b[0m`);
    console.log(`Arguments:\n${argsStr}`);
    while (true) {
      const answer = await ask("Approve this action? (y/n): ");
      const lower = answer.trim().toLowerCase();
      if (lower === "y" || lower === "yes") return true;
      if (lower === "n" || lower === "no") return false;
    }
  };

  let agentState: any;

  while (true) {
    const line = await ask("agent> ");
    const cmd = parseCommand(line);
    if (cmd.kind === "quit") break;
    if (cmd.kind === "help") {
      console.log(helpText());
      continue;
    }
    if (cmd.kind === "eval") {
      const e = await runEval(sandbox);
      console.log(`eval: passed=${e.passed} failed=${e.failed}`);
      continue;
    }
    if (cmd.kind === "compact") {
      if (!agentState) {
        console.log("No agent state to compact. Run a task first.");
        continue;
      }
      console.log("Compacting memory (this may take a few seconds)...");
      const apiKey = process.env.GROQ_API_KEY;
      if (!apiKey) {
        console.error("GROQ_API_KEY environment variable is not set.");
        continue;
      }
      
      const traceStr = JSON.stringify(agentState.trace.filter((t: any) => t.event === 'tool' || t.event === 'start'), null, 2);
      const prompt = `You are an AI assistant. Summarize the following execution trace and current goal into a concise paragraph describing what has been accomplished and the current state of the project. Goal: ${agentState.plan.goal}\nTrace: ${traceStr}`;
      
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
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
    if (cmd.kind === "run") {
      console.log(`Starting agent loop for task: ${cmd.task}`);
      const r = await runAgent(cmd.task, sandbox, askApproval, undefined, agentState);
      agentState = r.state;
      
      // If the agent crashed, print the error so it's not silently hidden!
      const errorEvent = r.trace.find(t => t.event === "stop" && t.reason === "model_error");
      if (errorEvent) {
        console.error(`\n[AGENT CRASHED] ${errorEvent.error}`);
      }

      console.log(r.plan);
      console.log("---");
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
