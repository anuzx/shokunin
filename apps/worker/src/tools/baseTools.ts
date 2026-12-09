import type { ChatFunctionTool } from "@openrouter/sdk/models";
import type { Sandbox } from "e2b";
import { runCommand } from "./exec";

export const baseTools: ChatFunctionTool[] = [
  {
    type: "function",
    function: {
      name: "bash",
      description: "Run a shell command and return its output.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "The shell command to run.",
          },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Edit an existing file by replacing an exact string with a new string.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Absolute or relative path to the file.",
          },
          oldString: {
            type: "string",
            description: "Exact string to find and replace in the file.",
          },
          newString: {
            type: "string",
            description: "New content that replaces oldString.",
          },
        },
        required: ["path", "oldString", "newString"],
      },
    },
  },
];

export function createBaseTools(sbx: Sandbox) {
  const runBash = (command: string) => runCommand(sbx, command);

  return { runBash };
}
