# CodeArena Backend

An incremental implementation of the CodeArena backend, starting with the problem service.

## Current implementation

- Node.js and Express application with separate app, server, route and controller files.
- Repository functions handle all problem data access through a Mongoose model; validated server and database configuration live in separate modules.
- Controllers call service functions for all problem operations and use shared title and difficulty validators.
- All problem CRUD operations use async/await through the controller, service and repository to read and write MongoDB.
- Health endpoint.
- Readiness endpoint reports HTTP 200 when Mongoose is connected, or HTTP 503 otherwise. It checks known connection state rather than performing a database ping.
- JSON responses for unknown routes (HTTP 404) and malformed JSON request bodies (HTTP 400).
- Unexpected errors are logged in the server terminal and return a general JSON HTTP 500 response when response headers have not been sent.
- List stored problems.
- Filter the problem list by Easy, Medium or Hard difficulty.
- Fetch a stored problem by ID, returning HTTP 404 when it is missing.
- Create a persistent problem with a validated title and difficulty.
- Update an existing problem's title while preserving its ID and difficulty.
- Create and edit optional descriptions with trimming and a 20,000-character limit; multiline text is preserved.
- Delete a problem by ID, returning HTTP 204 with no response body, or HTTP 404 when it is missing.

Problem data is stored in MongoDB and survives HTTP server restarts. The original sample array is retained as a learning reference but is no longer used by the repository. Sample problems are not automatically seeded; a new database starts empty. Authentication, evaluation, queues and the frontend are later stages.

## Run locally

Requires Node.js and npm.

MongoDB must be running before startup. The default connection is `mongodb://127.0.0.1:27018/codearena_learning`, using the local Docker MongoDB port. Set `MONGODB_URI` to override it. The HTTP server starts only after the initial database connection succeeds; a failed connection reports an error and sets a nonzero exit status.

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

For development, use `npm run dev` instead of `npm start`. Node's watch mode restarts the server when a loaded source file changes. Saved problems remain in MongoDB across restarts. Requires Node.js 22 or later.

| Method | Endpoint | Result |
|---|---|---|
| GET | /health | Service health response |
| GET | /ready | HTTP 200 when the database is connected; HTTP 503 otherwise |
| GET | /api/v1/problems | Sample problem list |
| GET | /api/v1/problems?difficulty=Easy | Problems matching the requested difficulty |
| GET | /api/v1/problems/:id | Stored problem with that UUID, or HTTP 404 |
| GET | /api/v1/problems/999 | HTTP 404, Problem not found |
| POST | /api/v1/problems | HTTP 201 with the created problem, or HTTP 400 for invalid fields |
| PATCH | /api/v1/problems/:id | Update a title; HTTP 200, 400 for an invalid title, or 404 for a missing problem |
| PATCH | /api/v1/problems/:id/description | Update or clear a description; HTTP 200, 400 for invalid input, or 404 for a missing problem |
| PATCH | /api/v1/problems/:id/input-format | Update or clear input instructions; HTTP 200, 400 for invalid input, or 404 for a missing problem |
| PATCH | /api/v1/problems/:id/output-format | Update or clear output instructions; HTTP 200, 400 for invalid input, or 404 for a missing problem |
| PATCH | /api/v1/problems/:id/constraints | Update or clear constraints; HTTP 200, 400 for invalid input, or 404 for a missing problem |
| PATCH | /api/v1/problems/:id/examples | Replace the ordered public examples list; HTTP 200, 400 for invalid input, or 404 for a missing problem |
| DELETE | /api/v1/problems/:id | Delete a problem; HTTP 204 with an empty body, or 404 for a missing problem |

POST accepts JSON such as `{"title":"Palindrome Check","difficulty":"Easy"}`. Title is required and limited to 200 characters after trimming. Difficulty defaults to Easy and must be Easy, Medium or Hard. The server generates the ID. Use the returned UUID to fetch, update or delete the problem. Created problems persist across server restarts.

## Request flow

JSON request bodies are limited to 2 MiB (2,097,152 bytes). Oversized bodies return HTTP 413 with a JSON error before controllers run. Field and example-count limits apply separately. Malformed JSON within the size limit returns HTTP 400.

POST accepts optional `examples`, defaulting to an empty array; responses include them with an empty-list fallback for older records. Up to 10 public examples are allowed. Each requires string `input` and `output` of at most 10,000 characters each, preserving whitespace exactly. Optional `explanation` defaults to an empty string and is limited to 5,000 characters after trimming. Only these three example fields are stored and returned. PATCH `/api/v1/problems/:id/examples` requires the list and replaces it completely; `{"examples":[]}` intentionally clears it. Other problem fields are preserved. The current JSON request-body size limit also applies independently of field limits.

POST accepts optional `constraints` text, defaulting to an empty string. All problem responses include it, with an empty-string fallback for older records. It is limited to 5,000 characters after trimming; internal line breaks remain. PATCH `/api/v1/problems/:id/constraints` requires this field and preserves all other fields. An explicit empty string clears it; omission or invalid input returns HTTP 400. Constraints are explanatory text and do not automatically enforce numeric ranges on test inputs.

POST accepts optional `outputFormat` text, defaulting to an empty string. All problem responses include it, with an empty-string fallback for older records. It is limited to 5,000 characters after trimming; internal line breaks remain. PATCH `/api/v1/problems/:id/output-format` requires this field and preserves all other fields. An explicit empty string clears it; omission or invalid input returns HTTP 400.

POST accepts optional `inputFormat` text, defaulting to an empty string. Problem responses include it, with an empty-string fallback for older records. It is limited to 5,000 characters after trimming; internal line breaks remain. PATCH `/api/v1/problems/:id/input-format` requires this field and preserves all other fields. An explicit empty string clears the instructions; omission or invalid input returns HTTP 400.

POST also accepts an optional `description` string, defaulting to an empty string. All problem responses include description; older records without one return an empty string. Description length is limited to 20,000 characters after trimming. PATCH `/api/v1/problems/:id/description` requires a description field: `{"description":""}` intentionally clears it, while omitting the field returns HTTP 400. Description updates preserve title, ID and difficulty.

PATCH accepts JSON such as `{"title":"Add Two Numbers"}`. This learning endpoint updates only the title, using the same title-validation rules as POST. Other fields are not updated. Saved changes persist across server restarts.

server.js loads the validated port and starts the server → app.js mounts a router → the router matches the method/path → the controller validates input → the service calls the repository → the repository queries MongoDB through the Mongoose model → the controller sends the HTTP response.

The repository excludes node_modules, local .env files and logs. Install dependencies from the committed package-lock.json.
