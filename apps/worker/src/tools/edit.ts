import path from "node:path";
import type { Sandbox } from "e2b";


export type EditResult =
  | { ok: true; absPath: string; before: string; after: string }
  | { ok: false; error: string };

export async function editFile(
  sbx: Sandbox,
  workspace: string,
  input: { path: string; oldString: string; newString: string },
): Promise<EditResult> {
  // Resolve inside the workspace and refuse to escape it.
  const abs = path.posix.resolve(workspace, input.path);
  if (abs !== workspace && !abs.startsWith(workspace + "/")) {
    return { ok: false, error: `Path is outside the workspace: ${input.path}` };
  }

  const exists = await sbx.files.exists(abs);

  // oldString === "" + file missing => create the file.
  if (!exists) {
    if (input.oldString !== "") {
      return { ok: false, error: `File not found: ${input.path}` };
    }
    if (!input.newString) return { ok: false, error: "newString is empty" };
    await sbx.files.write(abs, input.newString);
    return { ok: true, absPath: abs, before: "", after: input.newString };
  }

  const before = await sbx.files.read(abs);

  if (!input.oldString) {
    return {
      ok: false,
      error: "oldString is empty. Provide the exact text to replace.",
    };
  }
  if (input.oldString === input.newString) {
    return {
      ok: false,
      error: "oldString and newString are identical; nothing to change.",
    };
  }

  const first = before.indexOf(input.oldString);
  if (first === -1) {
    return {
      ok: false,
      error:
        "oldString was not found. Read the file first and copy the exact text, including indentation.",
    };
  }
  if (before.indexOf(input.oldString, first + 1) !== -1) {
    return {
      ok: false,
      error:
        "oldString matches more than one location. Include more surrounding lines so it is unique.",
    };
  }

  const after =
    before.slice(0, first) +
    input.newString +
    before.slice(first + input.oldString.length);

  await sbx.files.write(abs, after);
  return { ok: true, absPath: abs, before, after };
}

export function langFromPath(p: string) {
  const ext = path.posix.extname(p).slice(1).toLowerCase();
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    json: "json",
    md: "markdown",
    css: "css",
    html: "html",
    py: "python",
    go: "go",
    rs: "rust",
    java: "java",
    sh: "shellscript",
    yml: "yaml",
    yaml: "yaml",
    sql: "sql",
    toml: "toml",
  };
  return map[ext] ?? "plaintext";
}
