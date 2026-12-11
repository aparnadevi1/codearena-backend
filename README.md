# CodeArena Backend

An incremental implementation of the CodeArena backend, starting with the problem service.

## Current implementation

- Node.js and Express application with separate app, server, route and controller files.
- Repository functions handle all problem data access; sample data and validated server configuration live in separate modules.
- Controllers call service functions for all problem operations and use shared title and difficulty validators.
- All problem CRUD operations use async/await through the controller, service and repository as preparation for database access. Storage is still in memory.
- Health endpoint.
- JSON responses for unknown routes (HTTP 404) and malformed JSON request bodies (HTTP 400).
- Unexpected errors are logged in the server terminal and return a general JSON HTTP 500 response when response headers have not been sent.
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
npm start
```

The service listens on http://127.0.0.1:4101 by default. Set the `PORT` environment variable to choose another port:

```powershell
$env:PORT = "4201"
npm run dev
```

This uses http://127.0.0.1:4201. The port must be an integer between 1 and 65535; invalid values stop startup with an error. An unset or empty value uses 4101. To return to the default, stop the server, run `Remove-Item Env:PORT`, then start it again.

For development, use `npm run dev` instead of `npm start`. Node's watch mode restarts the server when a loaded source file changes. Each restart resets the in-memory problem data. Requires Node.js 22 or later.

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

server.js loads the validated port and starts the server → app.js mounts a router → the router matches the method/path → the controller validates input → the service calls the repository → the repository accesses the shared sample array → the controller sends the HTTP response.

The repository excludes node_modules, local .env files and logs. Install dependencies from the committed package-lock.json.
