import { sse } from "elysia";
import type { Context } from "elysia";
import type { AgentEvent } from "@repo/common";
import { TaskSchema } from "@repo/common";
import {
  agentQueue,
  publishEvent,
  readEvents,
  streamEvents,
} from "@repo/queue";
import { eventsRedis } from "../events";
import { ApiError } from "../utils/apierror";
import { ApiResponse } from "../utils/apiresponse";

// How long a single blocking read waits before we send a heartbeat.
const SSE_BLOCK_MS = 10_000;

const readJobId = (params: unknown) =>
  String((params as { jobId?: string } | undefined)?.jobId ?? "");

const sseFrame = (item: { id: string; event: AgentEvent }) =>
  sse({
    id: item.id,
    event: item.event.type,
    data: JSON.stringify(item.event),
  });

const handleQuery = async ({ body, set }: Context) => {
  const { data, success } = TaskSchema.safeParse(body);

  if (!success) {
    set.status = 400;
    return ApiError("Invalid input");
  }

  const { prompt, owner, repo, installationId } = data;

  // Generate the id up front so the event stream exists before the client has
  // a chance to subscribe, and so job ids are not enumerable.
  const jobId = crypto.randomUUID();

  await publishEvent(eventsRedis, jobId, { type: "queued", jobId });
  await agentQueue.add(
    "run-agent",
    { owner, repo, installationId, prompt },
    { jobId },
  );

  console.log(`task queued: ${jobId}`);

  return ApiResponse({ jobId, message: "queued" });
};

const handleStatus = async ({ params, set }: Context) => {
  const jobId = readJobId(params);
  const job = await agentQueue.getJob(jobId);

  if (!job) {
    set.status = 404;
    return ApiError("Job not found");
  }

  const result = job.returnvalue as
    { prUrl?: string; branch?: string } | undefined;

  return ApiResponse({
    jobId,
    state: await job.getState(),
    prUrl: result?.prUrl ?? null,
    branch: result?.branch ?? null,
    failedReason: job.failedReason ?? null,
  });
};

const handleEvents = async ({ params, query, request, set }: Context) => {
  const jobId = readJobId(params);
  const job = await agentQueue.getJob(jobId);

  if (!job) {
    set.status = 404;
    return ApiError("Job not found");
  }

  const lastEventId =
    (query as { lastEventId?: string } | undefined)?.lastEventId ??
    request.headers.get("last-event-id") ??
    "0";

  set.headers["content-type"] = "text/event-stream";
  set.headers["cache-control"] = "no-cache";
  set.headers["connection"] = "keep-alive";
  set.headers["x-accel-buffering"] = "no";

  const aborter = new AbortController();

  // Blocking XREAD holds its connection, so each subscriber gets its own.
  const redis = eventsRedis.duplicate();

  let disconnected = false;
  const disconnectRedis = () => {
    if (disconnected) return;
    disconnected = true;
    redis.disconnect();
  };

  const abort = () => {
    aborter.abort();
    disconnectRedis();
  };

  request.signal.addEventListener("abort", abort, { once: true });

  return sse(
    (async function* () {
      let cursor = lastEventId;

      try {
        for await (const item of streamEvents(redis, jobId, {
          lastId: lastEventId,
          blockMs: SSE_BLOCK_MS,
          signal: aborter.signal,
        })) {
          if (!item.event) {
            // Idle: send a heartbeat, unless the job already finished without
            // a terminal event reaching us (for example a killed worker).
            const state = await job.getState();

            if (state !== "completed" && state !== "failed") {
              yield sse({ event: "ping", data: "keepalive" });
              continue;
            }

            let terminal = false;

            for (const pending of await readEvents(redis, jobId, cursor)) {
              yield sseFrame(pending);
              cursor = pending.id;

              if (
                pending.event.type === "done" ||
                pending.event.type === "error"
              ) {
                terminal = true;
                break;
              }
            }

            if (!terminal) {
              const failed = state === "failed";

              yield sse({
                event: failed ? "error" : "done",
                data: JSON.stringify(
                  failed
                    ? {
                        type: "error",
                        message: job.failedReason ?? "Job failed",
                      }
                    : { type: "done" },
                ),
              });
            }

            return;
          }

          yield sseFrame(item);
          cursor = item.id;
        }
      } catch (error) {
        // A disconnect during a blocking read rejects with "Connection is
        // closed"; that is expected, anything else is a real failure.
        if (!aborter.signal.aborted) throw error;
      } finally {
        request.signal.removeEventListener("abort", abort);
        disconnectRedis();
      }
    })(),
  );
};

export { handleEvents, handleQuery, handleStatus };
