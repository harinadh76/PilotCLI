import type { HookPayload, ModelTurn } from "./types.ts";
import type { PlanState } from "./plan.ts";

export interface Model {
  step(plan: PlanState, turn: number, trace: HookPayload[]): Promise<ModelTurn>;
}

export class LiveModel implements Model {
  constructor(
    public providerUrl: string = "https://api.groq.com/openai/v1/chat/completions",
    public apiKey: string = process.env.GROQ_API_KEY || process.env.API_KEY || "",
    public modelName: string = "llama-3.3-70b-versatile",
    public timeoutMs: number = 60000
  ) {}

  async step(plan: PlanState, _turn: number, trace: HookPayload[]): Promise<ModelTurn> {
    if (!this.apiKey && this.providerUrl.includes("groq.com")) {
      throw new Error("GROQ_API_KEY environment variable is not set. Please get one from console.groq.com and set it.");
    }

    const traceStr = trace.length > 0
      ? JSON.stringify(trace.filter(t => t.event === 'tool' || t.event === 'start'), null, 2)
      : "[]";

    const systemPrompt = `You are a terminal-native coding agent.
Your task is to achieve the user's goal by using tools.
At each turn, you must rewrite the ENTIRE plan state. If you need to take an action, provide exactly ONE tool call to execute.
If you have achieved the user's goal and are completely finished, set "tool" to null and provide a "final_answer" to the user.

Available Tools:
1. read_file(path: string): Read a file.
2. write_file(path: string, content: string): Write to a file.
3. edit_file(path: string, start_line: number, end_line: number, replacement: string): Replace lines start_line to end_line (1-indexed) with replacement content.
4. list_dir(path: string): List contents of a directory.
5. grep_search(path: string, pattern: string): Search for a string pattern in a file or directory.
6. search_web(query: string): Search the internet for answers to errors or code syntax.
7. run_shell(cmd: string): Run a shell command in the sandbox.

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
    "name": "read_file" | "write_file" | "edit_file" | "list_dir" | "grep_search" | "search_web" | "run_shell",
    "args": { ... }
  }, // or null if you are completely finished
  "final_answer": "Your final summary or answer to the user. Required if tool is null."
}

Current Goal: ${plan.goal}
Current Plan Summary:
${plan.summary()}

Recent Execution Trace (Tool Outputs):
${traceStr}

IMPORTANT: If a tool output contains "ok": false, the tool FAILED. Read the "error" field to understand why, and adjust your approach accordingly. Do not retry the same failing command without changing your strategy.
`;

    const url = this.providerUrl;

    const requestBody = {
      model: this.modelName,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: "Please provide the next plan state and tool call in JSON format." }
      ],
      response_format: { type: "json_object" }
    };

    let res: Response | undefined;
    let attempt = 0;
    const maxRetries = 5;
    let backoffDelay = 1000;

    while (attempt < maxRetries) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${this.apiKey}`
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal
        });
      } catch (fetchErr: any) {
        clearTimeout(timeoutId);
        if (fetchErr.name === 'AbortError') {
          console.log(`[Timeout] Request timed out after ${this.timeoutMs}ms. Retrying...`);
          attempt++;
          continue;
        }
        throw fetchErr;
      }
      clearTimeout(timeoutId);

      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after');
        const waitTime = retryAfter ? parseInt(retryAfter, 10) * 1000 : backoffDelay;
        console.log(`[Rate Limit] 429 Too Many Requests. Retrying in ${waitTime}ms...`);
        await new Promise(r => setTimeout(r, waitTime));
        backoffDelay *= 2;
        attempt++;
        continue;
      }

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Groq API error: ${res.status} ${text}`);
      }

      break;
    }

    if (!res || !res.ok) {
      throw new Error(`Groq API error: Rate limit exceeded after ${maxRetries} attempts.`);
    }

    const data = await res.json();
    const textResp = data.choices?.[0]?.message?.content || "{}";

    let parsed: any;
    try {
      const cleanResp = textResp.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
      parsed = JSON.parse(cleanResp);
    } catch (e) {
      throw new Error("Failed to parse model JSON: " + textResp);
    }

    // Calculate cost based on Groq pricing for llama-3.3-70b-versatile
    // Input: $0.59/M tokens, Output: $0.79/M tokens
    const promptTokens = data.usage?.prompt_tokens || Math.floor(systemPrompt.length / 4);
    const completionTokens = data.usage?.completion_tokens || Math.floor(textResp.length / 4);
    const cost = (promptTokens * 0.59 + completionTokens * 0.79) / 1_000_000;

    let finalAnswer = parsed?.final_answer;
    if (parsed?.tool === null && !finalAnswer) {
      finalAnswer = "Task completed. (The agent forgot to provide a final summary message).";
    }

    return {
      plan: parsed?.plan || [],
      tool: parsed?.tool || null,
      tokens: promptTokens + completionTokens,
      cost: cost,
      final_answer: finalAnswer
    };
  }
}
