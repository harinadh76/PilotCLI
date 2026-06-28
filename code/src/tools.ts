import { readFileSync, writeFileSync, realpathSync, readdirSync } from "node:fs";
import * as path from "node:path";
import { execSync, spawnSync } from "node:child_process";
import { z } from "zod";
import type { ToolArgs, ToolFn } from "./types.ts";

export const TRUNCATE_BYTES = 4096;
const TRUNCATION_MSG = "\n\n[... OUTPUT TRUNCATED — use a more specific path or pattern to see full content ...]";

function truncateOutput(data: string): string {
  if (data.length <= TRUNCATE_BYTES) return data;
  return data.slice(0, TRUNCATE_BYTES) + TRUNCATION_MSG;
}

export const ReadFileArgs = z.object({ path: z.string().min(1) });
export const WriteFileArgs = z.object({ path: z.string().min(1), content: z.string() });
export const EditFileArgs = z.object({
  path: z.string().min(1),
  start_line: z.number().int().min(1),
  end_line: z.number().int().min(1),
  replacement: z.string()
});
export const ListDirArgs = z.object({ path: z.string().min(1) });
export const GrepSearchArgs = z.object({ path: z.string().min(1), pattern: z.string().min(1) });
export const RunShellArgs = z.object({ cmd: z.string().min(1) });

export function toolReadFile(sandbox: string, args: ToolArgs): string {
  const parsed = ReadFileArgs.parse(args);
  const candidate = path.resolve(sandbox, parsed.path);
  let full: string;
  try {
    full = realpathSync(candidate);
  } catch (err) {
    // If it doesn't exist, readFileSync will throw appropriately below
    full = candidate;
  }
  const data = readFileSync(full, "utf8");
  return truncateOutput(data);
}

export function toolWriteFile(sandbox: string, args: ToolArgs): string {
  const parsed = WriteFileArgs.parse(args);
  const candidate = path.resolve(sandbox, parsed.path);
  const dir = path.dirname(candidate);
  let fullDir: string;
  try {
    fullDir = realpathSync(dir);
  } catch (err) {
    // If directory doesn't exist, writeFileSync will throw appropriately below
    fullDir = dir;
  }
  const full = path.join(fullDir, path.basename(candidate));
  writeFileSync(full, parsed.content, "utf8");
  return `Successfully wrote to ${parsed.path}`;
}

export function toolEditFile(sandbox: string, args: ToolArgs): string {
  const parsed = EditFileArgs.parse(args);
  if (parsed.start_line > parsed.end_line) {
    throw new Error("start_line must be <= end_line");
  }
  const candidate = path.resolve(sandbox, parsed.path);
  let full: string;
  try {
    full = realpathSync(candidate);
  } catch (err) {
    throw new Error(`Cannot edit file: file does not exist (${parsed.path})`);
  }
  const data = readFileSync(full, "utf8");
  const lines = data.split('\n');
  if (parsed.start_line > lines.length) {
    throw new Error(`start_line (${parsed.start_line}) is beyond file length (${lines.length})`);
  }
  const before = lines.slice(0, parsed.start_line - 1);
  const after = lines.slice(parsed.end_line);
  const newContent = [...before, parsed.replacement, ...after].join('\n');
  writeFileSync(full, newContent, "utf8");
  return `Successfully edited ${parsed.path} from line ${parsed.start_line} to ${parsed.end_line}`;
}

export function toolListDir(sandbox: string, args: ToolArgs): string {
  const parsed = ListDirArgs.parse(args);
  const candidate = path.resolve(sandbox, parsed.path);
  let full: string;
  try {
    full = realpathSync(candidate);
  } catch (err) {
    full = candidate;
  }
  try {
    const entries = readdirSync(full, { withFileTypes: true });
    const result = entries.map(e => ({ name: e.name, isDir: e.isDirectory() }));
    const output = JSON.stringify(result, null, 2);
    return truncateOutput(output);
  } catch (err: any) {
    return `Cannot list directory: ${err.message}`;
  }
}

export function toolGrepSearch(sandbox: string, args: ToolArgs): string {
  const parsed = GrepSearchArgs.parse(args);
  const candidate = path.resolve(sandbox, parsed.path);
  let full: string;
  try {
    full = realpathSync(candidate);
  } catch (err) {
    full = candidate;
  }
  const res = spawnSync("grep", ["-rnI", parsed.pattern, full], { cwd: sandbox, encoding: "utf8", timeout: 30000 });
  if (res.error) {
    return truncateOutput(`error: ${res.error.message}`);
  }
  if (res.status === 1 && !res.stdout && !res.stderr) {
    return "No matches found.";
  }
  const stdout = res.stdout ? String(res.stdout) : "";
  const stderr = res.stderr ? String(res.stderr) : "";
  const out = stdout || stderr;
  return truncateOutput(out);
}

export function toolSearchWeb(_sandbox: string, args: ToolArgs): string {
  const query = (args as any).query;
  if (!query || typeof query !== "string") return "Error: Missing query string";
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json`;
    const res = spawnSync("curl", ["-sL", url], { encoding: "utf8", timeout: 10000 });
    if (res.error) return `Error fetching search results: ${res.error.message}`;
    const data = JSON.parse(res.stdout);
    const abstractText = data.AbstractText || data.RelatedTopics?.[0]?.Text || "No instant answer found for this query.";
    return truncateOutput(abstractText);
  } catch (err: any) {
    return `Error: ${err.message}`;
  }
}

export function toolRunShell(sandbox: string, args: ToolArgs): string {
  const parsed = RunShellArgs.parse(args);
  try {
    const out = execSync(parsed.cmd, { cwd: sandbox, stdio: "pipe", encoding: "utf8", timeout: 30000 });
    return truncateOutput(`exit=0\n${out}`);
  } catch (err: any) {
    const stdout = err.stdout ? String(err.stdout) : "";
    const stderr = err.stderr ? String(err.stderr) : "";
    const out = stdout + stderr;
    return truncateOutput(`exit=${err.status ?? 1}\n${out}`);
  }
}

export const TOOLS: Record<string, ToolFn> = {
  read_file: toolReadFile,
  write_file: toolWriteFile,
  edit_file: toolEditFile,
  list_dir: toolListDir,
  grep_search: toolGrepSearch,
  search_web: toolSearchWeb,
  run_shell: toolRunShell,
};
