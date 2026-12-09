import type { AgentEvent } from "@repo/common";
import { createRedis, publishEvent } from "@repo/queue";

// One shared connection: XADD is non-blocking, so it is safe to reuse.
const redis = createRedis();

export type Emit = (event: AgentEvent) => Promise<void>;

/**
 * Creates a publisher for a single job's event stream.
 *
 * Publishing is best-effort: a Redis hiccup must never fail the job, so
 * errors are logged and swallowed. Callers can `await` for ordering (terminal
 * events) or fire-and-forget with `void` on hot paths.
 */
export function createEmitter(jobId: string): Emit {
  return async (event) => {
    try {
      await publishEvent(redis, jobId, event);
    } catch (error) {
      console.warn(
        `[events] failed to publish ${event.type}:`,
        error instanceof Error ? error.message : error,
      );
    }
  };
}
