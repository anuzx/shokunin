import type { Redis } from "ioredis";
import type { AgentEvent } from "@repo/common";

const TTL_SECONDS = 60 * 60 * 6;

export type EventItem = { id: string; event: AgentEvent };

/** A read that timed out with no new events; the caller can send a heartbeat. */
export type StreamItem = EventItem | { id: null; event: null };

export const eventsKey = (jobId: string) => `job:${jobId}:events`;

/** Appends one event and keeps the stream bounded and self-expiring. */
export async function publishEvent(
  redis: Redis,
  jobId: string,
  event: AgentEvent,
) {
  const key = eventsKey(jobId);

  await redis
    .multi()
    .xadd(key, "MAXLEN", "~", 5000, "*", "data", JSON.stringify(event))
    .expire(key, TTL_SECONDS)
    .exec();
}

/** Reads every event after `afterId` without blocking. */
export async function readEvents(
  redis: Redis,
  jobId: string,
  afterId = "0",
): Promise<EventItem[]> {
  const start = afterId === "0" ? "-" : `(${afterId}`;
  const entries = await redis.xrange(eventsKey(jobId), start, "+");

  const items: EventItem[] = [];

  for (const [id, fields] of entries) {
    const index = fields.indexOf("data");
    if (index === -1) continue;

    items.push({ id, event: JSON.parse(fields[index + 1]!) as AgentEvent });
  }

  return items;
}

/**
 * Yields a job's events, blocking between batches so a subscriber can follow
 * the stream live. Ends when a terminal event (`done`/`error`) is seen.
 */
export async function* streamEvents(
  redis: Redis,
  jobId: string,
  opts: { lastId?: string; blockMs?: number; signal?: AbortSignal } = {},
): AsyncGenerator<StreamItem> {
  const key = eventsKey(jobId);
  let cursor = opts.lastId && opts.lastId !== "$" ? opts.lastId : "0";
  const blockMs = opts.blockMs ?? 15_000;

  while (!opts.signal?.aborted) {
    const reply = await redis.xread("BLOCK", blockMs, "STREAMS", key, cursor);

    if (!reply) {
      yield { id: null, event: null };
      continue;
    }

    for (const [, entries] of reply) {
      for (const [id, fields] of entries) {
        cursor = id;

        const index = fields.indexOf("data");
        if (index === -1) continue;

        const event = JSON.parse(fields[index + 1]!) as AgentEvent;
        yield { id, event };

        if (event.type === "done" || event.type === "error") return;
      }
    }
  }
}
