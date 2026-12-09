import path from "node:path";
import type {
  ChatFunctionTool,
  ChatMessages,
  ChatToolCall,
} from "@openrouter/sdk/models";
import type { AgentLabel } from "@repo/common";
import type { Sandbox } from "e2b";
import { MAX_DIFF_BYTES } from "../../constants";
import type { Emit } from "../events";
import { baseTools, createBaseTools } from "./baseTools";
import { editFile, langFromPath } from "./edit";
import type { ExecResult } from "./exec";
import { runSubAgent, subAgentTool } from "./subagent";

export type ToolContext = {
  tools: ChatFunctionTool[];
  runBash: (command: string) => Promise<ExecResult>;
  workspace: string;
  emit: Emit;
  agent: AgentLabel;
  getToolResponse: (toolCall: ChatToolCall) => Promise<ChatMessages>;
};

const TOOL_TIMEOUT_MS = 30_000;
const PREVIEW_MAX_CHARS = 200;

function preview(value: string) {
  const firstLine = value.split("\n")[0]?.trim() ?? value;

  return firstLine.length > PREVIEW_MAX_CHARS
    ? `${firstLine.slice(0, PREVIEW_MAX_CHARS)}...`
    : firstLine;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Human-readable label + short preview for the log, per tool. */
function describeTool(name: string, args: Record<string, unknown>) {
  switch (name) {
    case "bash": {
      const command = preview(String(args.command ?? ""));
      return { label: `bash: ${command}`, preview: command };
    }
    case "edit_file": {
      const file = String(args.path ?? "");
      return { label: `edit: ${file}`, preview: file };
    }
    case "sub_agent": {
      return {
        label: "Delegating to sub-agent",
        preview: preview(String(args.task ?? "")),
      };
    }
    default:
      return { label: name, preview: "" };
  }
}

/** Races a task against a timeout, always clearing the timer. */
async function withTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
  });

  // If the task loses the race and later rejects, don't surface it as an
  // unhandled rejection.
  task.catch(() => {});

  try {
    return await Promise.race([task, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createToolContext(
  sbx: Sandbox,
  workspace: string,
  emit: Emit,
  agent: AgentLabel = "main",
): ToolContext {
  const { runBash } = createBaseTools(sbx);
  const tools = [...baseTools, subAgentTool];

  const ctx: ToolContext = {
    tools,
    runBash,
    workspace,
    emit,
    agent,

    async getToolResponse(toolCall: ChatToolCall): Promise<ChatMessages> {
      const name = toolCall.function.name;
      const args = parseArgs(toolCall.function.arguments);
      const callId = toolCall.id;
      const described = describeTool(name, args);

      console.log(`tool: ${described.label}`);
      await emit({
        type: "tool_start",
        callId,
        agent: ctx.agent,
        tool: name,
        label: described.label,
        preview: described.preview,
      });

      let result: unknown;
      let exitCode = 0;
      let outcome = "completed";

      try {
        switch (name) {
          case "bash": {
            const command = String(args.command ?? "");
            const exec = await withTimeout(runBash(command), TOOL_TIMEOUT_MS, {
              exitCode: -1,
              stdout: "",
              stderr: `Timeout after ${TOOL_TIMEOUT_MS / 1000}s while running the tool`,
            });

            exitCode = exec.exitCode;
            outcome = `exit ${exec.exitCode}`;
            result = exec;
            break;
          }

          case "edit_file": {
            const edit = await editFile(sbx, workspace, {
              path: String(args.path ?? ""),
              oldString: String(args.oldString ?? ""),
              newString: String(args.newString ?? ""),
            });

            if (!edit.ok) {
              exitCode = 1;
              outcome = edit.error;
              result = { ok: false, error: edit.error };
              break;
            }

            const fileName = path.posix.relative(workspace, edit.absPath);
            const fitsInEvent =
              edit.before.length + edit.after.length <= MAX_DIFF_BYTES;

            if (fitsInEvent) {
              await emit({
                type: "diff",
                callId,
                fileName,
                language: langFromPath(fileName),
                oldContent: edit.before,
                newContent: edit.after,
              });
            }

            outcome = `Updated ${fileName}`;
            result = { ok: true, path: fileName, message: "File updated." };
            break;
          }

          case "sub_agent": {
            const task = String(args.task ?? "");
            result = await runSubAgent(task, ctx);
            outcome = "Sub-agent finished";
            break;
          }

          default:
            exitCode = 1;
            outcome = `Unknown tool: ${name}`;
            result = { ok: false, error: outcome };
        }
      } catch (error) {
        exitCode = 1;
        outcome = error instanceof Error ? error.message : "Tool failed";
        result = { ok: false, error: outcome };
      }

      await emit({
        type: "tool_end",
        callId,
        agent: ctx.agent,
        tool: name,
        exitCode,
        output: preview(outcome),
      });

      return {
        role: "tool",
        toolCallId: callId,
        content: JSON.stringify(result),
      };
    },
  };

  return ctx;
}
