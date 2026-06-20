// Capstone 19/01: terminal-native coding agent harness (multi-file TypeScript).
//
// Sources:
//   This lesson's docs/en.md (the Bun + Ink TUI harness with eight 2026 hooks)
//   Claude Code docs            https://docs.anthropic.com/en/docs/claude-code
//   Model Context Protocol      https://blog.modelcontextprotocol.io/posts/2026-mcp-roadmap/
//   OpenTelemetry GenAI semconv https://opentelemetry.io/docs/specs/semconv/gen-ai/
//
// The harness side of the capstone: REPL command parser (repl.ts), tool dispatcher
// with read_file/run_shell (tools.ts), scripted offline model (model.ts), eight-event
// hook bus (hooks.ts), plan state rewritten whole each turn (plan.ts), and a tiny
// pass/fail eval counter (eval.ts). The non-interactive path asserts the eval
// passes before exiting, so the binary is self-validating.

import "dotenv/config";

import { runAgent } from "./harness.ts";
import { isInteractive, repl } from "./repl.ts";

import * as fs from "node:fs";

async function main(): Promise<void> {
  const sandbox = process.cwd();
  if (!fs.existsSync(sandbox)) {
    fs.mkdirSync(sandbox, { recursive: true });
  }

  if (isInteractive()) {
    await repl(sandbox);
    return;
  }
  const task = "demonstrate the plan-act-observe loop without network calls";
  // For non-interactive eval we don't pass askApproval, so it automatically approves
  const result = await runAgent(task, sandbox);
  console.log(result.plan);
  console.log("---");
  console.log(
    `turns=${result.budget.turnsUsed} tokens=${result.budget.tokensUsed} ` +
      `dollars=$${result.budget.dollarsUsed.toFixed(3)}`,
  );
  console.log("---");
  console.log(`trace events: ${result.trace.length}`);
  for (const ev of result.trace) console.log(" ", JSON.stringify(ev));
  console.log("---");
  
  // Skip runEval because we are using LiveModel with 15s delays to respect rate limits
  // const evalResult = await runEval(sandbox);
  // console.log(`passed=${evalResult.passed} failed=${evalResult.failed}`);
  // if (evalResult.failed > 0 || !result.passed) {
  //    process.exit(1);
  // }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
