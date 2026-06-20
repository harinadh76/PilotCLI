import type { HookPayload, ModelTurn } from "./types.ts";
import type { PlanState } from "./plan.ts";

export interface Model {
  step(plan: PlanState, turn: number, trace: HookPayload[]): Promise<ModelTurn>;
}

export class LiveModel implements Model {
  async step(plan: PlanState, turn: number, trace: HookPayload[]): Promise<ModelTurn> {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error("GROQ_API_KEY environment variable is not set. Please get one from console.groq.com and set it.");
    }

    // Rate limiting: Groq is very fast, so 2s delay is usually enough to respect their limits
    if (turn > 0) {
      console.log("[Rate Limit] Waiting 2s to pace Groq requests...");
      await new Promise(r => setTimeout(r, 2000));
    }

    const traceStr = trace.length > 0
      ? JSON.stringify(trace.filter(t => t.event === 'tool' || t.event === 'start'), null, 2)
      : "[]";

    const systemPrompt = `You are a terminal-native coding agent.
Your task is to achieve the user's goal by using tools.
At each turn, you must rewrite the ENTIRE plan state, and optionally provide exactly ONE tool call to execute.

Available Tools:
1. read_file(path: string): Read a file.
2. write_file(path: string, content: string): Write to a file.
3. run_shell(cmd: string): Run a shell command in the sandbox.

Your response MUST be a raw JSON object with this exact schema (no markdown formatting, just JSON):
{
  "plan": [
    {
      "id": 1,
      "description": "Step description",
      "status": "pending" | "in_progress" | "done" | "failed",
      "note": "Optional notes"
    }
  ],
  "tool": {
    "name": "read_file" | "write_file" | "run_shell",
    "args": { ... }
  } // or null if you are completely finished
}

Current Goal: ${plan.goal}
Current Plan Summary:
${plan.summary()}

Recent Execution Trace (Tool Outputs):
${traceStr}
`;

    // Note: We use Groq's LLaMA 3 model
    const url = "https://api.groq.com/openai/v1/chat/completions";

    const requestBody = {
      model: "llama-3.3-70b-versatile",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: "Please provide the next plan state and tool call in JSON format." }
      ],
      response_format: { type: "json_object" }
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify(requestBody)
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Groq API error: ${res.status} ${text}`);
    }

    const data = await res.json();
    const textResp = data.choices?.[0]?.message?.content || "{}";

    let parsed: any;
    try {
      parsed = JSON.parse(textResp);
    } catch (e) {
      throw new Error("Failed to parse model JSON: " + textResp);
    }

    // Estimate tokens roughly based on Groq usage
    const promptTokens = data.usage?.prompt_tokens || Math.floor(systemPrompt.length / 4);
    const completionTokens = data.usage?.completion_tokens || Math.floor(textResp.length / 4);
    const cost = 0; // Free tier

    return {
      plan: parsed.plan || [],
      tool: parsed.tool || null,
      tokens: promptTokens + completionTokens,
      cost: cost
    };
  }
}
