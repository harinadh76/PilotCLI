import { Budget, PlanState } from "./plan.ts";
import { HookBus, destructiveGuard } from "./hooks.ts";
import { LiveModel, type Model } from "./model.ts";
import { TOOLS } from "./tools.ts";
import type { HookPayload, RunResult } from "./types.ts";

export type AskApprovalFn = (toolName: string, args: any) => Promise<{ approved: boolean; modifiedArgs?: any } | boolean>;

export async function runAgent(
  task: string,
  sandbox: string,
  askApproval?: AskApprovalFn,
  injectedModel?: Model,
  state?: any
): Promise<RunResult> {
  const plan: PlanState = state?.plan ?? new PlanState(task);
  if (state?.plan) {
    plan.goal = `${plan.goal}\n[NEW TASK]: ${task}`;
  }
  const budget = state?.budget ?? new Budget();
  const hooks = state?.hooks ?? new HookBus();
  const trace: HookPayload[] = state?.trace ?? [];
  const model: Model = injectedModel ?? new LiveModel();

  if (!state?.hooks) {
    hooks.on("PreToolUse", destructiveGuard);
    hooks.on("PostToolUse", (p: HookPayload) => {
      trace.push({ event: "tool", ...p });
      return p;
    });
    hooks.on("SessionStart", (p: HookPayload) => {
      trace.push({ event: "start", ...p });
      return p;
    });
    hooks.on("SessionEnd", (p: HookPayload) => {
      trace.push({ event: "end", ...p });
      return p;
    });
    hooks.on("Stop", (p: HookPayload) => {
      trace.push({ event: "stop", ...p });
      return p;
    });
  }

  hooks.fire("SessionStart", { task, sandbox, startedAt: Date.now() });

  let turn = 0;
  let completed = false;
  let finalAnswer: string | undefined;
  while (true) {
    const limit = budget.exceeded();
    if (limit) {
      hooks.fire("Stop", { reason: limit, turn });
      break;
    }
    
    let step;
    try {
      step = await model.step(plan, turn, trace);
    } catch (err: any) {
      hooks.fire("Stop", { reason: "model_error", error: err.message, turn });
      break;
    }

    plan.rewrite(step.plan);
    budget.step(step.tokens, step.cost);

    const postStepLimit = budget.exceeded();
    if (postStepLimit) {
      hooks.fire("Stop", { reason: "budget", turn });
      completed = true;
      break;
    }

    if (step.tool === null) {
      hooks.fire("Stop", { reason: "complete", turn });
      completed = true;
      finalAnswer = step.final_answer;
      break;
    }

    const { name, args } = step.tool;

    let finalArgs = args;

    if (askApproval) {
      const resp = await askApproval(name, args);
      const approved = typeof resp === 'boolean' ? resp : resp.approved;
      if (!approved) {
        hooks.fire("PostToolUse", {
          tool: name,
          blocked: true,
          reason: "User denied permission",
        });
        turn += 1;
        continue;
      }
      if (typeof resp === 'object' && resp.modifiedArgs) {
        finalArgs = resp.modifiedArgs;
      }
    }

    const pre = hooks.fire("PreToolUse", { tool: name, args: finalArgs });
    if (pre.blocked) {
      hooks.fire("PostToolUse", {
        tool: name,
        blocked: true,
        reason: String(pre.reason ?? ""),
      });
      turn += 1;
      continue;
    }

    try {
      if (!TOOLS[name]) {
        throw new Error(`Tool ${name} is not available.`);
      }
      const result = TOOLS[name](sandbox, finalArgs);
      hooks.fire("PostToolUse", { tool: name, ok: true, bytes: result.length, output: result });
    } catch (err) {
      const e = err as Error;
      const errorMsg = `[TOOL ERROR] ${name} failed: ${e.message}`;
      console.error(errorMsg);
      hooks.fire("PostToolUse", { tool: name, ok: false, error: e.message, output: errorMsg });
    }
    turn += 1;
  }

  hooks.fire("SessionEnd", budget.snapshot() as unknown as HookPayload);

  const allDone =
    plan.items.length > 0 && plan.items.every((it) => it.status === "done");
  return {
    plan: plan.summary(),
    budget: budget.snapshot(),
    trace,
    passed: completed && allDone,
    state: { plan, budget, hooks, trace },
    finalAnswer
  };
}
