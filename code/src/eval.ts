import { runAgent } from "./harness.ts";
import * as fs from "node:fs";
import * as path from "node:path";
import type { LiveModel } from "./model.ts";

export type EvalCase = { task: string };

export async function loadEvalTasks(sandbox: string, model: LiveModel): Promise<EvalCase[]> {
  const filePath = path.join(sandbox, "eval_tasks.json");
  if (fs.existsSync(filePath)) {
    try {
      const content = fs.readFileSync(filePath, "utf8");
      return JSON.parse(content) as EvalCase[];
    } catch (e) {
      console.error("Failed to parse eval_tasks.json. Auto-generating new tasks.");
    }
  }
  
  console.log("No eval_tasks.json found. Asking LLM to synthetically generate tasks...");
  const files = fs.readdirSync(sandbox).slice(0, 20).join(", ");
  const prompt = `Generate an array of 2 very simple, fast terminal tasks for an AI agent to execute inside a sandbox. 
The sandbox currently contains these files/folders: ${files}
The tasks should be contextual to this project, but extremely simple to evaluate quickly.
Return ONLY a raw JSON array of objects with a 'task' string field. Do not include markdown formatting.
Example: [{"task": "Read the contents of package.json"}]`;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    const res = await fetch(model.providerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${model.apiKey}` },
      body: JSON.stringify({
        model: model.modelName,
        messages: [{ role: "user", content: prompt }]
      }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    
    if (!res.ok) throw new Error(`LLM Error: ${res.statusText}`);
    const data = await res.json();
    let text = data.choices?.[0]?.message?.content?.trim() || "[]";
    text = text.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
    const tasks = JSON.parse(text) as EvalCase[];
    
    fs.writeFileSync(filePath, JSON.stringify(tasks, null, 2), "utf8");
    console.log(`Generated ${tasks.length} synthetic tasks and saved to eval_tasks.json`);
    return tasks;
  } catch (err: any) {
    console.error(`Failed to generate tasks: ${err.message}. Using default tasks.`);
    const fallback = [ { task: "Create a simple text file named test_eval.txt with the word 'hello'" } ];
    fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), "utf8");
    return fallback;
  }
}

export type EvalResult = { passed: number; failed: number };

export async function runEval(sandbox: string, model: LiveModel, cases?: EvalCase[]): Promise<EvalResult> {
  const actualCases = cases ?? await loadEvalTasks(sandbox, model);
  let passed = 0;
  let failed = 0;
  for (const t of actualCases) {
    console.log(`\n[EVAL RUNNING] Task: ${t.task}`);
    const r = await runAgent(t.task, sandbox, undefined, model);
    
    // LLM-as-a-Judge with separate critical prompt to reduce self-bias
    const traceStr = JSON.stringify(r.trace.filter(x => x.event === 'tool' || x.event === 'stop' || x.event === 'end'));
    const judgePrompt = `You are a strict, impartial evaluation judge. Your job is to determine if an AI agent successfully completed a task.

CRITICAL RULES:
- Be skeptical. The agent may claim success while leaving the task incomplete.
- A task is ONLY passed if the final state clearly shows the objective was met.
- If there is ANY doubt, mark as failed.
- Do NOT give credit for partial completion unless the task explicitly allows it.
- Check for concrete evidence in the trace (file contents, command outputs), not just the agent's claims.

Original Task: ${t.task}
Agent Execution Trace: ${traceStr}
Final Plan State: ${r.plan}

Based ONLY on the evidence in the trace and plan state, did the agent definitively complete the original task?
Return ONLY a raw JSON object with a boolean 'passed' field and a 'reason' string explaining your judgment. Do not include markdown formatting.
Example: {"passed": true, "reason": "File was created with correct content"}`;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      const res = await fetch(model.providerUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${model.apiKey}` },
        body: JSON.stringify({
          model: model.modelName,
          messages: [{ role: "user", content: judgePrompt }]
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!res.ok) throw new Error(`Judge Error: ${res.statusText}`);
      const data = await res.json();
      let text = data.choices?.[0]?.message?.content?.trim() || "{}";
      text = text.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
      const judgeResult = JSON.parse(text);
      
      if (judgeResult.passed === true) {
        console.log(`[EVAL RESULT] \x1b[32mPASSED\x1b[0m - ${judgeResult.reason || "No reason given"}`);
        passed += 1;
      } else {
        console.log(`[EVAL RESULT] \x1b[31mFAILED\x1b[0m - ${judgeResult.reason || "No reason given"}`);
        failed += 1;
      }
    } catch (err: any) {
      console.error(`Judge failed to parse result: ${err.message}. Marking as failed.`);
      failed += 1;
    }
  }
  return { passed, failed };
}