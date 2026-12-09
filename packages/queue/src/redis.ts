import type { ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";

export const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

export const redisConnection: ConnectionOptions = {
  url: REDIS_URL,
};

//plain client for redis stream
export function createRedis() {
  return new Redis(REDIS_URL, { maxRetriesPerRequest: 2 });
}
