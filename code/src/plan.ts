import type { Status, TodoItem } from "./types.ts";

export class PlanState {
  goal: string;
  items: TodoItem[];

  constructor(goal: string) {
    this.goal = goal;
    this.items = [];
  }

  rewrite(items: TodoItem[]): void {
    if (!Array.isArray(items)) {
      this.items = [];
      return;
    }
    this.items = items.map((it) => ({ ...it }));
  }

  summary(): string {
    const mark: Record<Status, string> = {
      pending: " ",
      in_progress: ">",
      done: "x",
      failed: "!",
    };
    const lines = [`GOAL: ${this.goal}`];
    for (const it of this.items) {
      lines.push(`  [${mark[it.status as Status] ?? "?"}] ${it.id}. ${it.description}`);
    }
    return lines.join("\n");
  }
}

export class Budget {
  maxTurns = process.env.PILOT_MAX_TURNS ? Number(process.env.PILOT_MAX_TURNS) : 50;
  maxTokens = process.env.PILOT_MAX_TOKENS ? Number(process.env.PILOT_MAX_TOKENS) : 200_000;
  maxDollars = process.env.PILOT_MAX_DOLLARS ? Number(process.env.PILOT_MAX_DOLLARS) : 5.0;
  turnsUsed = 0;
  tokensUsed = 0;
  dollarsUsed = 0;

  step(tokens: number, dollars: number): void {
    if (tokens < 0 || dollars < 0) {
      throw new RangeError("Budget.step requires non-negative tokens and dollars");
    }
    this.turnsUsed += 1;
    this.tokensUsed += tokens;
    this.dollarsUsed += dollars;
  }

  exceeded(): string | null {
    if (this.turnsUsed >= this.maxTurns) return "turn_limit";
    if (this.tokensUsed >= this.maxTokens) return "token_limit";
    if (this.dollarsUsed >= this.maxDollars) return "dollar_limit";
    return null;
  }

  snapshot(): { turnsUsed: number; tokensUsed: number; dollarsUsed: number } {
    return {
      turnsUsed: this.turnsUsed,
      tokensUsed: this.tokensUsed,
      dollarsUsed: this.dollarsUsed,
    };
  }
}
