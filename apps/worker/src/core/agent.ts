import type {
  ChatAssistantMessage,
  ChatMessages,
  ChatStreamChunk,
  ChatToolCall,
  ChatUsage,
} from "@openrouter/sdk/models";
import type { AgentLabel } from "@repo/common";
import { config } from "../../env";
import { MAX_CONTEXT_TOKENS } from "../../constants";
import { openRouter } from "../../config";
import { summarizeMessages } from "./summarize";
import type { ToolContext } from "../tools/tools";

type PendingToolCall = {
  id: string;
  name: string;
  arguments: string;
};

type LLMResult = {
  message: ChatAssistantMessage;
  content: string;
  usage?: ChatUsage;
};

// Partial assistant text is batched before hitting the event stream so a
// long answer does not turn into thousands of Redis writes.
const TOKEN_FLUSH_CHARS = 48;
const TOKEN_FLUSH_INTERVAL_MS = 60;

/**
 * Streams one completion and assembles the full assistant message.
 *
 * Tool calls arrive as deltas: `id`/`name` are sent once while `arguments`
 * is a JSON string split across chunks, so it is accumulated per `index` and
 * only parsed by the tool dispatcher after the stream ends.
 */
async function callLLM(
  messages: ChatMessages[],
  ctx: ToolContext,
  label: AgentLabel,
): Promise<LLMResult> {
  const stream = await openRouter.chat.send({
    chatRequest: {
      model: config.model,
      tools: ctx.tools,
      messages,
      stream: true,
    },
  });

  if (!(stream instanceof ReadableStream)) {
    throw new Error("Expected a streaming response");
  }

  let content = "";
  let usage: ChatUsage | undefined;
  const toolCalls = new Map<number, PendingToolCall>();

  let pendingText = "";
  let lastFlush = Date.now();

  const flushText = () => {
    if (!pendingText) return;

    void ctx.emit({ type: "token", agent: label, text: pendingText });
    pendingText = "";
    lastFlush = Date.now();
  };

  for await (const chunk of stream as ReadableStream<ChatStreamChunk>) {
    if (chunk.error) throw new Error(chunk.error.message);
    if (chunk.usage) usage = chunk.usage;

    const delta = chunk.choices?.[0]?.delta;
    if (!delta) continue;

    if (delta.content) {
      content += delta.content;
      pendingText += delta.content;

      if (
        pendingText.length >= TOKEN_FLUSH_CHARS ||
        Date.now() - lastFlush >= TOKEN_FLUSH_INTERVAL_MS
      ) {
        flushText();
      }
    }

    for (const deltaCall of delta.toolCalls ?? []) {
      const pending = toolCalls.get(deltaCall.index) ?? {
        id: "",
        name: "",
        arguments: "",
      };

      if (deltaCall.id) pending.id = deltaCall.id;
      if (deltaCall.function?.name) pending.name = deltaCall.function.name;
      if (deltaCall.function?.arguments) {
        pending.arguments += deltaCall.function.arguments;
      }

      toolCalls.set(deltaCall.index, pending);
    }
  }

  flushText();

  const message: ChatAssistantMessage = {
    role: "assistant",
    content,
    toolCalls:
      toolCalls.size === 0
        ? undefined
        : [...toolCalls.entries()]
            .sort(([a], [b]) => a - b)
            .map<ChatToolCall>(([index, call]) => ({
              id: call.id || `call_${index}`,
              type: "function",
              function: {
                name: call.name,
                arguments: call.arguments,
              },
            })),
  };

  messages.push(message as ChatMessages);

  return { message, content, usage };
}

/**
 * Runs the agent loop until the model stops requesting tools or the
 * iteration budget (or context budget) is exhausted.
 */
async function runAgent(
  messages: ChatMessages[],
  ctx: ToolContext,
  maxIterations: number,
  label: AgentLabel,
) {
  let iterationCount = 0;

  while (iterationCount < maxIterations) {
    iterationCount++;

    const { message, content, usage } = await callLLM(messages, ctx, label);
    const contextTokens =
      (usage?.promptTokens ?? 0) + (usage?.completionTokens ?? 0);

    console.log(
      `[${label}] Iteration ${iterationCount}: context ${contextTokens} tokens`,
    );
    await ctx.emit({
      type: "iteration",
      agent: label,
      n: iterationCount,
      tokens: contextTokens,
    });

    if (!message.toolCalls || message.toolCalls.length === 0) {
      return content;
    }

    for (const toolCall of message.toolCalls) {
      messages.push(await ctx.getToolResponse(toolCall));
    }

    if (contextTokens > MAX_CONTEXT_TOKENS) {
      await summarizeMessages(messages);
      await ctx.emit({ type: "summarized", agent: label });
    }
  }

  console.warn(`[${label}] Warning: Maximum iterations reached`);
  return "";
}

export { callLLM, runAgent };
