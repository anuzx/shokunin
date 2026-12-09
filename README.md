## Shokunin (職人)
<div align="center">

<img width="1854" height="1014" alt="shokunin" src="https://github.com/user-attachments/assets/f15a21cd-7ef3-463b-8c43-ed61b7552ac6" />


<br />

**An autonomous coding agent. Give it a repository link, get a tested pull request.**

<br />

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Elysia](https://img.shields.io/badge/Elysia-8B5CF6?style=for-the-badge&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![BullMQ](https://img.shields.io/badge/BullMQ-E11D48?style=for-the-badge&logoColor=white)
![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-C5F74F?style=for-the-badge&logo=drizzle&logoColor=black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![E2B](https://img.shields.io/badge/E2B-FF8800?style=for-the-badge&logoColor=white)

</div>

---

## Overview

Shokunin is a cloud coding agent. You provide a GitHub repository link and a prompt describing the issue. A worker clones the repository inside an isolated [E2B](https://e2b.dev) sandbox, analyzes the code, writes a fix, runs the tests, and opens a pull request, while a React control plane streams everything the agent does in real time.

## Highlights

- **100+ concurrent agents**, each running in its own isolated cloud sandbox.
- **4-stage autonomous loop:** repository analysis, code generation, testing, and patch delivery.
- **Durable execution:** state is checkpointed to PostgreSQL, so runs of up to **1 hour** can resume after worker failures or restarts.
- **Under 5 seconds** environment startup using prebuilt images, a warm sandbox pool, and repository snapshots.
- **Live control plane:** a React UI streams execution traces, agent reasoning, terminal output, and generated diffs over SSE.

## How it works

1. You submit `{ owner, repo_name, user_prompt }` from the frontend.
2. The backend writes the job using the **transactional outbox pattern** and pushes it to the queue.
3. A **worker** picks up the job and runs the agent loop, calling the main LLM and delegating subtasks to **sub-agents**.
4. Tools run inside an **E2B sandbox**. The sandbox clones the repo, installs packages, builds, and executes commands.
5. The worker writes **status updates and checkpoints** to the database. The backend streams them to the frontend over **SSE**.
6. When the tests pass, the patch is pushed and a **pull request** is opened on GitHub.

## Architecture

<img width="1623" height="1048" alt="image" src="https://github.com/user-attachments/assets/e63ab413-3cbe-4456-b2cd-f7fc9eed4c5a" />



Logs, metrics, evals, and observability sit across the whole system.


## Getting started


### Prerequisites

- Node.js or Bun
- PostgreSQL
- Redis (required by BullMQ)
- An [E2B](https://e2b.dev) API key
- A GitHub token with permission to push branches and open pull requests
- An API key for your LLM provider

### Setup

```bash
git clone https://github.com/anuzx/shokunin.git
cd shokunin
bun install
cp .env.example .env
```

Fill in `.env`:

```env
DATABASE_URL=
REDIS_URL=
E2B_API_KEY=
GITHUB_TOKEN=
LLM_API_KEY=
```

Run the migrations, then start the backend, the worker, and the frontend:

```bash
bun run db:migrate
bun run dev
```

## Usage

1. Open the app and enter a repository link, for example `https://github.com/owner/repo`.
2. Describe the issue or the change you want.
3. Watch the agent's reasoning, terminal output, and diffs stream live.
4. Review the pull request that Shokunin opens when the tests pass.
