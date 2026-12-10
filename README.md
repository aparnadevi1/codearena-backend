# CodeArena Backend

An incremental implementation of the CodeArena backend, starting with the problem service.

## Current implementation

- Node.js and Express application with separate app, server, route and controller files.
- Health endpoint.
- List sample problems.
- Fetch a sample problem by ID, returning HTTP 404 when it is missing.

Problem data currently lives in a JavaScript array. It is temporary sample data; there is no database or persistence in this version. Authentication, evaluation, queues and the frontend are later stages.

## Run locally

Requires Node.js and npm.

```powershell
npm ci
node services/problem-service/src/server.js
```

The service listens on http://127.0.0.1:4101.

| Method | Endpoint | Result |
|---|---|---|
| GET | /health | Service health response |
| GET | /api/v1/problems | Sample problem list |
| GET | /api/v1/problems/1 | Sum Two Integers |
| GET | /api/v1/problems/2 | Reverse a String |
| GET | /api/v1/problems/999 | HTTP 404, Problem not found |

## Request flow

server.js starts the server → app.js mounts a router → the router matches the method/path → the controller builds the JSON response.

The repository excludes node_modules, local .env files and logs. Install dependencies from the committed package-lock.json.
