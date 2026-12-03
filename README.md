# NeevSys HR Onboarding Portal

An npm workspaces monorepo:

- `client/`: React 18, TypeScript and Vite (strict mode).
- `server/`: Node.js, Express and TypeScript (strict mode). Uses the built-in `node:sqlite` module.
- `server/migrations/`: plain SQL migration files, applied in file name order at startup.

## Prerequisites

- Node.js 22.13 or later (`node:sqlite` is available without a flag from 22.13).
- npm 10 or later (ships with Node 22).

## Configuration

The server reads these environment variables (see `.env.example`):

| Variable        | Default           | Purpose                                              |
| --------------- | ----------------- | ---------------------------------------------------- |
| `PORT`          | `3000`            | HTTP port the server listens on                      |
| `DATABASE_PATH` | `data/portal.db`  | SQLite database file; its folder is created if missing |

The `data/` folder is git-ignored.

## Install

From the repository root:

```sh
npm install
```

## Build

Compiles the server with TypeScript and creates the client production bundle in `client/dist`:

```sh
npm run build
```

## Start

Run after a build. The server applies pending migrations, then serves the API and the built client on the same port:

```sh
npm start
```

Open `http://localhost:3000` to see the portal. The health check is at `http://localhost:3000/api/health`.

## Test

Compiles the server and runs every `*.test.ts` file under `server/src` with Node's test runner:

```sh
npm test
```

## Development mode

Use two or three terminals from the repository root:

1. Recompile the server on change: `npm run dev:compile`
2. Restart the server on change: `npm run dev:server` (run it after the first compile has finished)
3. Run the client with hot reload: `npm run dev:client`, then open `http://localhost:5173`.
   Vite forwards `/api` requests to the server on port 3000.
