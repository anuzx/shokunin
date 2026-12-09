import { createRedis } from "@repo/queue";

/**
 * Base Redis client for the backend.
 *
 * SSE handlers `duplicate()` this per connection because a blocking
 * `XREAD` occupies its connection for the lifetime of the subscriber.
 */
export const eventsRedis = createRedis();
