import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { z } from "zod";
import type { ToolArgs, ToolFn } from "./types.ts";

export const TRUNCATE_BYTES = 4096;

export const ReadFileArgs = z.object({ path: z.string().min(1) });
export const WriteFileArgs = z.object({ path: z.string().min(1), content: z.string() });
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
  return data.slice(0, TRUNCATE_BYTES);
}

export function toolWriteFile(sandbox: string, args: ToolArgs): string {
  const parsed = WriteFileArgs.parse(args);
  const candidate = path.resolve(sandbox, parsed.path);
  // so we check the directory.
  const dir = path.dirname(candidate);
  try {
    realpathSync(dir);
  } catch (err) {
    // If directory doesn't exist, writeFileSync will throw appropriately below
  }
  writeFileSync(candidate, parsed.content, "utf8");
  return `Successfully wrote to ${parsed.path}`;
}

export function toolRunShell(sandbox: string, args: ToolArgs): string {
  const parsed = RunShellArgs.parse(args);
  try {
    const out = execSync(parsed.cmd, { cwd: sandbox, stdio: "pipe", encoding: "utf8", timeout: 30000 });
    return `exit=0\n${out.slice(0, TRUNCATE_BYTES)}`;
  } catch (err: any) {
    const stdout = err.stdout ? String(err.stdout) : "";
    const stderr = err.stderr ? String(err.stderr) : "";
    const out = (stdout + stderr).slice(0, TRUNCATE_BYTES);
    return `exit=${err.status ?? 1}\n${out}`;
  }
}

export const TOOLS: Record<string, ToolFn> = {
  read_file: toolReadFile,
  write_file: toolWriteFile,
  run_shell: toolRunShell,
};
