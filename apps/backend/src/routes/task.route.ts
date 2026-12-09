import Elysia from "elysia";
import {
  handleEvents,
  handleQuery,
  handleStatus,
} from "../controllers/task.controller";

const router = new Elysia()
  .post("/", handleQuery)
  .get("/:jobId", handleStatus)
  .get("/:jobId/events", handleEvents);

export default router;
