export type AgentLabel = "main" | "sub";

export type AgentEvent =
  | { type: "queued"; jobId: string }
  | { type: "started"; jobId: string }
  | { type: "iteration"; agent: AgentLabel; n: number; tokens?: number }
  | { type: "token"; agent: AgentLabel; text: string }
  | {
      type: "tool_start";
      callId: string;
      agent: AgentLabel;
      tool: string;
      preview: string;
      label?: string;
    }
  | {
      type: "tool_end";
      callId: string;
      agent: AgentLabel;
      tool: string;
      exitCode?: number;
      output?: string;
    }
  | {
      type: "diff";
      callId: string;
      fileName: string;
      language: string;
      oldContent: string;
      newContent: string;
    }
  | { type: "summarized"; agent: AgentLabel }
  | { type: "pr"; url: string; branch: string }
  | { type: "done"; prUrl?: string }
  | { type: "error"; message: string };
