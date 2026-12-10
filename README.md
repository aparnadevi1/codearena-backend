# CodeArena Backend

An incremental implementation of the CodeArena backend, starting with the problem service.

## Current implementation

- Node.js and Express application with separate app, server, route and controller files.
- Health endpoint.
- JSON responses for unknown routes (HTTP 404) and malformed JSON request bodies (HTTP 400).
- List sample problems.
- Filter the problem list by Easy, Medium or Hard difficulty.
- Fetch a sample problem by ID, returning HTTP 404 when it is missing.
- Create an in-memory problem with a validated title and difficulty.
- Update an existing problem's title while preserving its ID and difficulty.
- Delete a problem by ID, returning HTTP 204 with no response body, or HTTP 404 when it is missing.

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
| GET | /api/v1/problems?difficulty=Easy | Problems matching the requested difficulty |
| GET | /api/v1/problems/1 | Sum Two Integers |
| GET | /api/v1/problems/2 | Reverse a String |
| GET | /api/v1/problems/999 | HTTP 404, Problem not found |
| POST | /api/v1/problems | HTTP 201 with the created problem, or HTTP 400 for invalid fields |
| PATCH | /api/v1/problems/:id | Update a title; HTTP 200, 400 for an invalid title, or 404 for a missing problem |
| DELETE | /api/v1/problems/:id | Delete a problem; HTTP 204 with an empty body, or 404 for a missing problem |

POST accepts JSON such as `{"title":"Palindrome Check","difficulty":"Easy"}`. Title is required and limited to 200 characters after trimming. Difficulty defaults to Easy and must be Easy, Medium or Hard. The server generates the ID. Created problems disappear when the server restarts; database persistence is a later step.

## Request flow

PATCH accepts JSON such as `{"title":"Add Two Numbers"}`. This learning endpoint updates only the title, using the same title-validation rules as POST. Other fields are not updated. Changes are in memory and disappear on restart.

server.js starts the server → app.js mounts a router → the router matches the method/path → the controller builds the JSON response.

The repository excludes node_modules, local .env files and logs. Install dependencies from the committed package-lock.json.
