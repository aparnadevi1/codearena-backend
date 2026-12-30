# CodeArena Backend

An incremental implementation of the CodeArena backend, with persistent problem and submission services.

## Current implementation

- Node.js and Express application with separate app, server, route and controller files.
- Repository functions handle all problem data access through a Mongoose model; validated server and database configuration live in separate modules.
- Controllers call service functions for all problem operations and use shared title and difficulty validators.
- All problem CRUD operations use async/await through the controller, service and repository to read and write MongoDB.
- Health endpoint.
- Submission service with MongoDB persistence, problem/language checks, BullMQ dispatch to Redis and a protected dispatch-retry endpoint.
- Evaluator intake worker validates queued jobs, retrieves private judging data and hands prepared work to a durable execution queue.
- Docker execution, persisted final verdicts and scoped Socket.IO live status updates with single-use tickets.
- Readiness endpoint reports HTTP 200 when Mongoose is connected, or HTTP 503 otherwise. It checks known connection state rather than performing a database ping.
- JSON responses for unknown routes (HTTP 404) and malformed JSON request bodies (HTTP 400).
- Unexpected errors are logged in the server terminal and return a general JSON HTTP 500 response when response headers have not been sent.
- List stored problems with bounded pagination and literal, case-insensitive title search.
- Filter the problem list by Easy, Medium or Hard difficulty.
- Create/edit unique topic tags and combine exact tag filtering with difficulty, title search and pagination.
- Fetch a stored problem by ID, returning HTTP 404 when it is missing.
- Create a persistent problem with a validated title and difficulty.
- Update an existing problem's title while preserving its ID and difficulty.
- Create and edit optional descriptions with trimming and a 20,000-character limit; multiline text is preserved.
- Delete a problem by ID, returning HTTP 204 with no response body, or HTTP 404 when it is missing.

Problem data is stored in MongoDB and survives HTTP server restarts. The original sample array is retained as a learning reference but is no longer used by the repository. Sample problems are not automatically seeded; a new database starts empty until you create problems or run the optional seed command. Container execution and final result persistence are implemented. Scoped live Socket.IO notifications, persistent registration/login, owned history, logout revocation and a protected local admin console are implemented. The one-command local stack, readiness checks and release artifact workflow are documented in [DEPLOYMENT.md](DEPLOYMENT.md). Password recovery, email verification and cloud-specific deployment are intentionally separate product decisions rather than hidden assumptions.

## Run locally

### One-command local stack

Docker Desktop is the only prerequisite for the complete laptop copy. The launcher starts persistent MongoDB and Redis containers, builds the React bundle and language runner images, then starts the Problem, Submission, Evaluator, Docker Runner, Socket, Auth and Web Gateway processes:

```powershell
npm ci
Copy-Item .env.example .env
# Fill the five blank server-only keys in .env with different random values.
npm run start:local
```

Open http://127.0.0.1:4100. If the challenge list is empty, run `npm run seed` in a second terminal. `npm run check:local` performs a read-only health check against every HTTP service. `npm run start:local:fast` skips rebuilding assets when they are already current. Press Ctrl+C to stop application processes; MongoDB and Redis data remain in the named Docker volumes. Stop those containers explicitly with `npm run infra:down`.

The local Compose file maps MongoDB to port 27018 and Redis to 6380 to match `.env.example`, enables Redis AOF persistence and `noeviction`, and includes container health checks. It is intentionally a laptop setup, not an internet-facing deployment.

### Submission creation and persistence

Run `npm run start:submission` in a second terminal (or `npm run dev:submission` for automatic restarting). This independent Express process defaults to `http://127.0.0.1:4102`, using `SUBMISSION_PORT` from the optional local `.env` or shell environment. An unset/empty value defaults to 4102; invalid integers/ranges stop startup. The existing `PORT` variable belongs to the problem service and does not affect the submission port. The normal `npm start`/`npm run dev` commands still start the problem service.

MongoDB and Redis must connect before this HTTP server starts. `SUBMISSION_MONGODB_URI` defaults to `mongodb://127.0.0.1:27018/codearena_submissions_learning`, separate from the problem database. A local `.env` without the new variable automatically uses that default; the problem service's `MONGODB_URI` is not reused. MongoDB connection selection is limited to 5 seconds. Startup/port failures close dependencies and exit nonzero. Shutdown drains requests before closing the queue connection and MongoDB, ignores duplicate stop signals and has a 10-second deadline covering the full cleanup. Cleanup attempts both dependencies even if one fails.

GET `/health` still reports process liveness with `{"success":true,"message":"Submission service is running"}`. GET `/ready` returns 200 when both MongoDB and the initialized Redis producer are connected, otherwise 503. This checks known connection state, not a new network probe. Protected database routes return 503 when MongoDB is known to be unavailable. An already-running service can still serve saved metadata while Redis is down; a fresh process requires both dependencies to start. JSON bodies have a 2 MiB limit; malformed JSON returns 400, oversized bodies return 413 and unknown paths return JSON 404. Unexpected database failures before dispatch are logged and return a general 500 response.

All submission endpoints require `x-admin-key` matching the existing local `ADMIN_API_KEY`. Missing configuration returns 503; missing/wrong keys return 401. The evaluator key cannot replace the admin key. These are trusted local admin operations, not user login or per-user ownership. Never place this shared key in frontend code. The key-checking helper and supported language names are shared between services; each service owns its own routes and data access.

| Method | Submission endpoint | Result |
|---|---|---|
| POST | /api/v1/submissions | 201 after validation, save, queue acknowledgement and QUEUED status update; 404 for a missing problem, 503 for an unavailable dependency or unconfirmed dispatch |
| GET | /api/v1/submissions/:id | 200 metadata, 404 for an unknown UUID or 400 for an invalid ID |
| POST | /api/v1/submissions/:id/queue | Retry dispatch of a saved PENDING record; 200 when confirmed/already QUEUED or terminal, 404 for a missing record or problem, 400 for an invalid ID/disallowed language, 503 when unconfirmed |

Example request body:

```json
{
  "problemId": "11111111-1111-4111-8111-111111111111",
  "language": "python",
  "sourceCode": "print(2 + 3)\n"
}
```

`problemId` must be a canonical lowercase UUID v4. Language must be exactly `python`, `cpp` or `java`. Source must be a non-blank string of at most 50,000 JavaScript string units; whitespace, indentation, line endings and Unicode are stored exactly. Invalid requests return 400 without inserting a document. The independent JSON body-size limit also applies.

The server generates a fresh UUID and `createdAt`/`updatedAt` timestamps, initially saves `PENDING`, publishes the job and then conditionally marks the record `QUEUED`. A successful create response normally contains `QUEUED`; a fast execution result may already have made it terminal. Pending/queued responses contain `id`, `problemId`, `language`, `status`, `createdAt` and `updatedAt`; final responses also contain `result` and `completedAt`. Source is excluded from normal Mongoose queries and every API response. Caller-supplied IDs, status, user identity, timestamps and other extra fields are ignored. Read/create/retry responses use `Cache-Control: no-store`. Repeating the creation POST creates a new submission; retries for an existing ID must use the dispatch endpoint. The repository uses the separate `submissions` collection, with schema validation and command buffering disabled.

Before inserting, the submission service sends a public GET to the problem service's `/api/v1/problems/:id`. A 200 response must contain `success: true`, a matching `data.id` and valid `languageConfigs`. Only the ID is sent; source code and admin credentials are not forwarded. A missing problem returns 404 (`Problem not found`) without inserting. Network failures, timeouts, redirects, non-200/non-404 statuses, malformed JSON, mismatched response IDs and invalid language metadata return a general 503 (`Problem service is unavailable`) without inserting. Invalid input and unauthorized requests are rejected before any upstream lookup. Expected dependency errors do not expose upstream bodies or transport details. This is an HTTP client call, not a direct read of the problem database.

After lookup, the selected language must appear in the problem's authoritative language list. A globally supported language disabled for this problem returns 400 (`Selected language is not allowed for this problem`) without inserting. The client validates 1–3 unique supported configurations, including the existing starter-code field rules, through the same shared validator used by the problem service. Missing, empty, duplicate, unknown or otherwise malformed configurations are dependency failures (503), not permission to accept every language. Only ID and allowed language names leave the HTTP client; starter code and other problem metadata are not copied into submissions or responses. Caller-supplied `allowedLanguages` or `languageConfigs` are ignored.

Every creation reads the latest problem response without caching. Changing a problem's language list affects later submissions; already saved submission history remains unchanged and readable. Older problem records retain the problem service's established default-language behavior in its public response. The submission service does not invent a fallback when upstream metadata is missing. Language approval is checked at lookup time, not locked across services.

`PROBLEM_SERVICE_URL` defaults to `http://127.0.0.1:4101`. Configure an HTTP/HTTPS origin only, without credentials, path, query or fragment. `PROBLEM_SERVICE_TIMEOUT_MS` defaults to 5000 and must be an integer from 100 to 10000. Startup validates these settings. The deadline covers both fetching headers and reading JSON; redirects are refused and lookup requests use `cache: no-store`. No automatic retry or fallback permits an unverified creation. These optional settings are documented in `.env.example`; an existing `.env` can omit them and use the defaults.

Run the problem service (`npm run dev`) and submission service (`npm run dev:submission`) in separate terminals, with MongoDB and Redis running. Use a real problem ID from the problem API or optional sample seed. The submission service may start while the problem service is offline, but new submissions then return 503. Its `/health` and dependency `/ready` checks do not probe the upstream problem service, and retrieval of already saved submissions does not depend on it.

### Redis queue and recovery

The BullMQ producer uses queue `submission-evaluation`, job name `evaluate-submission` and `jobId` equal to the MongoDB submission UUID. Each job contains exactly `submissionId`, `problemId`, `language` and the original `sourceCode`. Redis is trusted backend infrastructure and therefore holds source code for the evaluator; HTTP responses do not expose it. No admin/evaluator keys or caller-supplied extra fields enter the job. Jobs use 3 attempts with exponential backoff starting at 1 second. Completed/failed jobs are retained to preserve job-ID deduplication; a retention policy is a later checkpoint. Without an evaluator intake worker, submissions wait in this queue. With it running, prepared jobs move to the execution queue described below. Dispatch itself does not execute code; the separate Docker runner does.

`REDIS_URL` defaults to `redis://127.0.0.1:6380/2`; `SUBMISSION_QUEUE_PREFIX` defaults to `codearena-learning`. Database 2 and the prefix isolate this learning queue from the completed backend's default database. Configure Redis database 0–15 and a prefix of 1–80 letters, digits, underscores or hyphens. Existing `.env` files may omit both settings and use defaults. Use Redis 7 with persistent storage and `maxmemory-policy noeviction`; the existing local CodeArena Redis container exposes port 6380. Producers disable the offline command queue and use a 2-second connection timeout, 3-second command timeout and one retry per request; Redis connection loss is not allowed to leave HTTP commands waiting indefinitely. Redis reconnects in the background while the running producer reports not ready.

`PENDING` means dispatch has not been confirmed in MongoDB. `QUEUED` means Redis acknowledged dispatch and MongoDB recorded it; it is not an execution verdict or a live query of job state. If Redis is already known to be unavailable before saving, creation returns 503 with `data: null` and inserts nothing. If dispatch or the status update fails after saving, the record remains recoverable and the 503 response includes its metadata/ID, without code. The outcome can be ambiguous: Redis may have accepted a job before an acknowledgement/status update failed. Do not retry creation as a replacement for dispatch recovery.

POST `/api/v1/submissions/:id/queue` takes the ID from the URL, reloads the saved payload and rechecks current problem existence/language permission for PENDING records. Its request body cannot replace code or language. Repeated/concurrent dispatches reuse the same job ID, so an existing retained job is not duplicated. The status update only matches PENDING records; an already QUEUED record returns unchanged without republishing. If retry validation fails, the existing record remains PENDING. Recovery is manual through this endpoint for now; there is no background pending-record dispatcher. Creation itself has no request idempotency key.

MongoDB and Redis do not share a transaction. A process crash between operations can leave PENDING work for recovery, and a Redis data reset can remove jobs whose records already say QUEUED. Automated reconciliation and idempotent evaluator execution are not implemented yet; retained job IDs prevent duplicate enqueueing only while those jobs remain in Redis. Problem existence and language approval are also point-in-time checks, so later deletions/configuration changes do not remove history. Tests exercise real Redis job contents/state, concurrent retries, Redis loss after MongoDB save, status-write failure after Redis acknowledgement, reconnect and HTTP-process restart persistence. Only uniquely named test databases/queue prefixes are cleaned; the real learning queue is not cleared.

### Evaluator intake worker

Run `npm run start:evaluator` in a third terminal, or `npm run dev:evaluator` for automatic restarting. This background process has no HTTP server or port in this checkpoint. It uses the same `REDIS_URL`, `SUBMISSION_QUEUE_PREFIX`, `PROBLEM_SERVICE_URL` and problem-service timeout as the submission process. `EVALUATOR_API_KEY` must be non-blank and match the problem service's evaluator key. It is sent only as `x-service-key` to the protected GET `/internal/v1/problems/:id/judging`, never copied into Redis jobs, results or logs. Configure at least one judging test case before expecting successful preparation.

| Queue | Job | Meaning |
|---|---|---|
| submission-evaluation | evaluate-submission | Validated submission waiting for evaluator intake |
| evaluation-execution | execute-submission | Prepared source, limits and judging cases waiting for the Docker runner |

The intake worker validates the job name, canonical submission/problem UUIDs, supported language and source limits. Job ID must equal the payload's submission ID. It independently validates current judging limits, language configurations and 1–100 test cases, then rechecks the selected language. Input/output whitespace and hidden flags are preserved. Configuration and validation helpers shared by services live under `shared`; services do not import each other's application modules or read each other's databases.

After preparation it publishes exactly `submissionId`, `problemId`, `language`, `sourceCode`, `timeLimitMs`, `memoryLimitMb` and `testCases` to `evaluation-execution`, using the same submission UUID as job ID. Each test case contains only `input`, `expectedOutput` and `hidden`. This second queue makes the boundary explicit: preparation can consume submissions now while durable work waits for the separate container-execution worker. Hidden judging data stays in trusted backend Redis; it is not added to public APIs or console output. The first successful handoff's judging snapshot is retained; reprocessing a retained job ID does not create duplicate execution work or replace its snapshot.

Only after Redis acknowledges this handoff does the intake job finish with `{ submissionId, stage: "PREPARED", testCaseCount }`. BullMQ `completed` here means preparation completed, not that the program ran or passed. Intake alone leaves the database at `QUEUED`. The separate execution worker consumes the second queue, executes in containers and publishes results for the submission service to persist.

Malformed jobs, mismatched job IDs, deleted problems and languages that are no longer allowed use BullMQ `UnrecoverableError` and fail without repeated attempts. HTTP/auth/timeouts, invalid or empty judging data and unconfirmed handoffs are retryable within the job's configured attempt budget. Failed intake jobs remain in Redis for diagnosis/retry; the existing submission dispatch endpoint does not retry an already-dispatched failed evaluation job. There is no HTTP evaluation-retry API; final results can be read through the protected submission GET endpoint. Logs contain only sanitized job IDs and generic lifecycle/error messages, not source, test data or credentials.

`EVALUATOR_CONCURRENCY` defaults to 1 and accepts integers 1–4. Worker Redis connections use `maxRetriesPerRequest: null` for background reconnection and omit a short command timeout on blocking reads. The execution-queue producer uses a separate fail-fast connection. Initial Redis startup must succeed before the ready message is printed. `EVALUATOR_SHUTDOWN_TIMEOUT_MS` defaults to 10000 and accepts 100–60000: SIGINT/SIGTERM stop intake, await active handoffs, then close owned queues/connections. Duplicate stop signals share the same cleanup. The deadline forces exit code 1 for a hung processor. Forced termination can leave an active job for BullMQ stalled-job recovery, so processing remains at-least-once; retained job IDs deduplicate handoffs while they remain stored.

### Problem service

All problem POST/PATCH/DELETE endpoints now require `x-admin-key` matching `ADMIN_API_KEY`. Public GET endpoints remain anonymous. This is shared-key access control for local development and trusted backend callers, not a user login/role system. Never put either key in frontend code. Use different random secrets for admin and evaluator access. Protected routes return 503 if their key is not configured, and 401 for a missing or incorrect supplied key.

`npm start` and `npm run dev` load an optional local `.env` file. Copy `.env.example` to `.env` only if one does not already exist, and fill in both secrets locally. Generate each secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Real `.env` files are ignored by Git; only the blank template is committed. Restart the server after changing keys.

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
| GET | /api/v1/problems | First page of stored problems (20 by default), with pagination metadata |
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
| PATCH | /api/v1/problems/:id/tags | Replace or clear tags; admin key required; HTTP 200, 400 or 404 |
| DELETE | /api/v1/problems/:id | Delete a problem; HTTP 204 with an empty body, or 404 for a missing problem |

POST accepts JSON such as `{"title":"Palindrome Check","difficulty":"Easy"}`. Title is required and limited to 200 characters after trimming. Difficulty defaults to Easy and must be Easy, Medium or Hard. The server generates the ID. Use the returned UUID to fetch, update or delete the problem. Created problems persist across server restarts.

## Request flow

### Optional sample data

With MongoDB running, execute `npm run seed` from the repository root. The command loads the optional local `.env`, connects to the configured MONGODB_URI (default learning database), validates both samples and inserts missing samples only. It prints inserted/preserved counts and closes the connection. It is a trusted local maintenance script with direct database access, not an HTTP endpoint, so it does not require an admin API key.

The samples are Sum Two Integers (`11111111-1111-4111-8111-111111111111`) and Reverse a String (`22222222-2222-4222-8222-222222222222`). Both include descriptions, formats, constraints, public examples, judging cases, execution limits and starter skeletons for Python/C++/Java. Starter skeletons contain TODOs and are not solutions. Sample judging data is intentionally present in this public source repository; hidden flags demonstrate API isolation rather than secrecy from readers of these fixtures.

The seed uses `$setOnInsert` with stable UUIDs. Running it again does not overwrite any existing document, including edited or empty test-case lists. Existing problems with other IDs are untouched, even if they have the same title. If you delete one of these fixed-ID samples, the next seed recreates only that missing sample. There is no reset/delete command and no automatic migration of prior sample versions. The two writes are not a multi-document transaction; rerunning after a partial failure fills missing samples while preserving existing ones. The command uses the configured database, so verify the intended local MONGODB_URI before running it.

### Pagination and title search

GET `/api/v1/problems?page=2&limit=10&search=sum&difficulty=Easy` combines pagination, optional title substring search and the existing difficulty filter. Defaults are page 1 and limit 20; page must be 1–10000 and limit 1–100, supplied as positive decimal integer strings. Empty, negative, fractional, repeated or out-of-range pagination values return 400. Search must be a single string of at most 100 JavaScript string units after trimming; empty search means no title filter. Repeated search/difficulty values are rejected. Regex metacharacters are escaped, so searches such as `a+b` and `.*` match literal text. Only title is searched.

Responses keep the `data` array and add `pagination: { page, limit, total, totalPages }`. Total counts matching documents, not all stored problems. No matches return HTTP 200, `data: []`, total 0 and totalPages 0. A page beyond available results returns an empty list while retaining the matching total. Results sort by ascending unique `_id` for deterministic ordering; this is not chronological order. Unlike previous unbounded listing, an omitted page/limit now returns at most 20 problems. Callers must request later pages to browse everything.

The page query and count run concurrently with the same filter, without a database snapshot transaction; concurrent writes can change totals or shift page boundaries between requests. This offset approach and unanchored title search suit the learning dataset, and do not promise efficient deep pagination or indexed full-text search for large production datasets. Public mapping continues to exclude all judging cases.

### Supported languages and starter code

Creation accepts `languageConfigs`, an ordered list of 1–3 unique entries with `language` set to `python`, `cpp` or `java` and a string `starterCode` of at most 20,000 JavaScript string units. Starter code is optional only at the list level: omitting the entire list defaults to all three languages with empty code; each explicitly supplied entry requires string starterCode (an empty string is valid). Code whitespace is preserved exactly, and only language/starterCode are copied. Unsupported or duplicate identifiers, missing fields, invalid types and excessive lengths return 400 before saving.

Admin-only PUT `/api/v1/problems/:id/languages` replaces the entire list and requires at least one language; omission and an empty list are invalid. All other fields, limits and judging cases are preserved. Public problem responses and protected judging data include language configurations; older records receive the same three-language default in responses. The evaluator must independently check the selected language and provide the compiler/runtime. This service stores metadata and starter text; it neither executes nor verifies the code, and the identifiers do not pin runtime versions.

### Execution limits

Problem creation accepts `timeLimitMs` (integer 100–10000, default 2000) and `memoryLimitMb` (integer 16–1024, default 256). Strings, nulls, decimals and values outside these ranges return 400 before saving. Limits appear in public problem responses and protected judging data; older records receive the same response defaults without a database migration.

Admin-only PATCH `/api/v1/problems/:id/limits` requires both numeric fields and changes only those fields. It returns 200 on success, 400 for invalid/missing values, 401 without a valid admin key and 404 for a valid request targeting a missing problem. Test cases and all other problem fields are preserved. Limits are metadata in this service: the evaluator must enforce them during execution; storing the values does not itself stop programs.

### Protected judging test cases

Public examples are independent from judging cases. Judging cases are excluded from normal Mongoose queries and explicitly omitted from every public problem response, including write responses. Even cases with `hidden: false` are available only through protected judging endpoints. Public creation cannot set test cases.

| Method | Endpoint | Access | Behavior |
|---|---|---|---|
| GET | /api/v1/admin/problems/:id/test-cases | x-admin-key | Read the ordered judging list |
| PUT | /api/v1/admin/problems/:id/test-cases | x-admin-key | Replace the whole list; an empty list clears it |
| GET | /internal/v1/problems/:id/judging | x-service-key matching EVALUATOR_API_KEY | Fetch judging data for a trusted evaluator |

PUT accepts `{"testCases":[{"input":"2 3\n","expectedOutput":"5\n","hidden":true}]}`. At most 100 cases are allowed, with string input/expectedOutput up to 10,000 characters each and an explicit Boolean hidden flag. Empty input/output strings are valid. Whitespace and order are preserved exactly. Only these three fields are copied; unrelated properties are discarded. The 2 MiB request limit still applies independently, especially for Unicode or escaped JSON. Missing fields, invalid types and excessive counts return 400 before saving; a valid request for a missing problem returns 404. Judging responses use `Cache-Control: no-store`. No code is executed by this service.

### Topic tags

POST accepts optional `tags`, defaulting to `[]`. All public problem responses include the list, with an empty-list fallback for older records. Provide at most 10 unique strings of 1–30 ASCII characters each: lowercase letters and digits, with optional single hyphens between groups (`arrays`, `2d-arrays`, `dynamic-programming`). Order is preserved. Uppercase, whitespace, empty strings, duplicate tags, invalid types and excessive lengths/counts return 400 before saving. Values are not automatically trimmed or lowercased.

Admin-only PATCH `/api/v1/problems/:id/tags` accepts `{"tags":["arrays","math"]}` and replaces the entire list. `{"tags":[]}` clears it; omission is invalid. Other fields, including judging cases, are preserved and unrelated request properties are ignored. A valid request for a missing ID returns 404; invalid input returns 400 before lookup. Success returns 200 with the updated public problem. Schema validation also rejects invalid tag lists during database writes.

GET `/api/v1/problems?tag=arrays&difficulty=Easy&search=sum&page=1&limit=10` combines all filters. `tag` must be one valid slug, matched exactly against an array member. Omit it to include all tags; empty, repeated or invalid values return 400. Counts and pages apply to the combined filter. A valid unknown tag returns 200 with an empty list. Existing untagged records remain visible in unfiltered listing. Tags classify problems and do not control execution or expose judging data. No new database index is introduced in this learning checkpoint; large catalogs may need an index based on observed query patterns.

### Difficulty editing

Admin-only PATCH `/api/v1/problems/:id/difficulty` accepts `{"difficulty":"Hard"}`. The field is required and must be exactly `Easy`, `Medium` or `Hard`; omitted, null, non-string and other values return 400 before database access. A valid request for a missing ID returns 404. Success returns 200 with the updated public problem; repeating the same difficulty is valid. Only difficulty changes: unrelated request fields are ignored, and judging cases remain private and unchanged. MongoDB update validators also enforce the schema enum. Existing difficulty filtering immediately reflects the change, and updates persist across restarts.

### Persistent accounts and ownership

Run `npm run start:auth` and configure the server-only AUTH_SERVICE_KEY/GATEWAY_SERVICE_KEY in the local .env. The [Auth Service guide](services/auth-service/README.md) explains register/login/logout, seven-day Mongo-backed sessions, password hashing, stored submission owners, revocable live tickets and tests. Login and history survive Gateway/Auth restarts. Existing unowned submissions are preserved as admin-only records.

### React frontend and local web gateway

See [frontend setup, live-flow explanation and tests](frontend/README.md). Build with `npm run build:frontend`, then run `npm run start:web` and open http://127.0.0.1:4100 alongside the existing services. The local gateway keeps backend keys server-side, verifies Mongo-backed login sessions through Auth Service and requests owner-filtered submission data. React provides drafts, live result updates, fresh-ticket reconnect and HTTP fallback; the earlier completed frontend directory is unchanged.

### Socket Service

Run `npm run start:socket` alongside the existing services. See [ticket authorization, live events, local watcher, configuration and recovery](services/socket-service/README.md). The local root .env needs a separate SOCKET_SERVICE_KEY shared by the Submission and Socket Services. Tickets scope one connection to one submission; no admin/service keys go into browser code. The Socket Service returns authoritative persisted snapshots, reconciles missed Pub/Sub hints and exposes /health and /ready on port 4104.

### Final execution results

Flow: submission-evaluation → evaluator intake → evaluation-execution → Docker runner → submission-results → Submission Service result worker → MongoDB. The result worker starts automatically with the Submission Service after MongoDB and Redis connect; no additional command is needed. Production /ready also checks its Redis connection and running state. Shutdown drains result writes before closing MongoDB. /health is unchanged.

The runner publishes job save-submission-result with a stable submission UUID as jobId. Its payload contains only submissionId, problemId, language and a whitelisted result. Source, test inputs and expected answers are omitted. Hidden-case stdout/stderr are stripped again at this boundary and before saving; visible diagnostics are bounded untrusted program output. The execution job completes only after Redis acknowledges the handoff. Redelivery is possible: retained job IDs deduplicate publication, and the first terminal MongoDB write wins. An ambiguous handoff may re-execute code on retry; it cannot overwrite a retained result queue job.

MongoDB atomically matches submission ID, problem ID, language and PENDING/QUEUED status, then saves status equal to the verdict, result (verdict/passed/total/cases and an optional generic message), completedAt and updatedAt. PENDING is accepted to handle a result racing ahead of the producer's QUEUED update. That later update cannot regress terminal state. Duplicate identical results acknowledge without changing timestamps. Conflicting, missing-submission, identity-mismatched and malformed results are retained as failed jobs without overwriting data. Results are structurally checked for verdict/count/index/time consistency. This trusts the private backend queue; it is not a public result-upload endpoint.

Terminal statuses: ACCEPTED, WRONG_ANSWER, COMPILATION_ERROR, RUNTIME_ERROR, TIME_LIMIT_EXCEEDED, MEMORY_LIMIT_EXCEEDED, OUTPUT_LIMIT_EXCEEDED and SYSTEM_ERROR. Real execution infrastructure failures retry within the execution job's attempt budget; the last failed attempt publishes a generic SYSTEM_ERROR result. Cancellation remains retryable. Invalid intake/prepared jobs do not invent a verdict. Result publication failures still fail the execution job; if that also exhausts retries, retained failed work needs operator recovery. A Redis acknowledgement is not a guarantee against data loss from an unconfigured Redis persistence failure.

The result queue retains completed and failed jobs and retries transient MongoDB write errors ten times with exponential backoff starting at one second. Durable MongoDB writes happen before acknowledgement; a crash between those steps is safe to replay. An outage longer than the retry budget requires operator retry of retained work after recovery. Retention, monitoring, failed-job reconciliation and automatic backfill of execution jobs completed before this checkpoint remain operational work. No old completed jobs are silently re-run or learning data erased.

GET /api/v1/submissions/:id (x-admin-key required) returns persisted terminal status, result and completedAt, with source still excluded. Nonterminal responses retain their previous shape. POST /api/v1/submissions/:id/queue returns an existing terminal record unchanged; create a new submission to execute again. Creation ignores caller-supplied status/result fields. Poll the protected GET or use the scoped Socket.IO service described below. The React workspace uses its local browser-session gateway for access. Keep admin keys in trusted local clients, not frontend code.

Tests cover real MongoDB disconnect/reconnect, idempotent/racing writes, mismatched context, malformed jobs, retry/backlog, graceful draining, API authorization, final-result persistence across an HTTP process restart, and the full HTTP-to-worker-to-database flow. CI enables actual Docker execution for that full flow; local tests without TEST_DOCKER use an injected execution result while keeping HTTP, MongoDB, Redis, intake and result delivery real.

### Docker execution worker

Prepared submissions can now be executed by a separate Docker worker for Python 3.12, C++17 and Java 21. See [runner setup, limits, result flow and tests](runners/README.md). Run `npm run build:runners` once, then `npm run start:runner` alongside the intake worker. Results are durably handed to the Submission Service and saved in MongoDB before its result job completes.

### Verification

GitHub Actions runs the `Backend CI` workflow on pushes, pull requests and manual dispatches. It checks out the source, sets up Node.js 22, installs dependencies with `npm ci` and runs `npm test` for all current services. Fresh MongoDB 7 and Redis 7 service containers must pass their health checks before steps begin. `TEST_MONGODB_URI` and `TEST_REDIS_URL` are set in the job so real integration tests run rather than being skipped. Tests generate temporary keys themselves; no repository secrets or local `.env` are needed. This workflow validates the backend; it does not deploy the application.

See the repository's [Actions page](https://github.com/aparnadevi1/codearena-backend/actions) for run results and step logs. Jobs have a 10-minute timeout, and a newer run for the same ref cancels the older run. The token has read-only repository contents access, checkout does not persist Git credentials, and checkout/setup-node use verified release commit pins. The npm download cache is keyed from `package-lock.json`; dependencies are still installed fresh. CI uses MongoDB/Redis ports 27017/6379; local verification below uses laptop ports 27018/6380. Making this check mandatory for merges requires a separate branch protection/ruleset configuration.

Run `npm test` for validation, schema and access-control checks. The runner limits concurrent test files to two so child-process and MongoDB checks remain manageable on development laptops. To also run real database integration checks in a uniquely named temporary database:

```powershell
$env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27018"
$env:TEST_REDIS_URL = "redis://127.0.0.1:6380/2"
npm test
Remove-Item Env:TEST_MONGODB_URI
Remove-Item Env:TEST_REDIS_URL
```

Integration tests generate temporary keys in their own process and verify data isolation, exact whitespace, replacement/clearing, persistence, authorization and invalid-request non-mutation. Only uniquely named test databases and guarded `codearena-test-<UUID>` queue prefixes are removed; no Redis FLUSH command is used and the learning data is not modified. Mongo-only tests require TEST_MONGODB_URI; submission/queue integration and lifecycle tests require both variables. Missing integration configuration is reported as skipped, not as verified.

JSON request bodies are limited to 2 MiB (2,097,152 bytes). Oversized bodies return HTTP 413 with a JSON error before controllers run. Field and example-count limits apply separately. Malformed JSON within the size limit returns HTTP 400.

POST accepts optional `examples`, defaulting to an empty array; responses include them with an empty-list fallback for older records. Up to 10 public examples are allowed. Each requires string `input` and `output` of at most 10,000 characters each, preserving whitespace exactly. Optional `explanation` defaults to an empty string and is limited to 5,000 characters after trimming. Only these three example fields are stored and returned. PATCH `/api/v1/problems/:id/examples` requires the list and replaces it completely; `{"examples":[]}` intentionally clears it. Other problem fields are preserved. The current JSON request-body size limit also applies independently of field limits.

POST accepts optional `constraints` text, defaulting to an empty string. All problem responses include it, with an empty-string fallback for older records. It is limited to 5,000 characters after trimming; internal line breaks remain. PATCH `/api/v1/problems/:id/constraints` requires this field and preserves all other fields. An explicit empty string clears it; omission or invalid input returns HTTP 400. Constraints are explanatory text and do not automatically enforce numeric ranges on test inputs.

POST accepts optional `outputFormat` text, defaulting to an empty string. All problem responses include it, with an empty-string fallback for older records. It is limited to 5,000 characters after trimming; internal line breaks remain. PATCH `/api/v1/problems/:id/output-format` requires this field and preserves all other fields. An explicit empty string clears it; omission or invalid input returns HTTP 400.

POST accepts optional `inputFormat` text, defaulting to an empty string. Problem responses include it, with an empty-string fallback for older records. It is limited to 5,000 characters after trimming; internal line breaks remain. PATCH `/api/v1/problems/:id/input-format` requires this field and preserves all other fields. An explicit empty string clears the instructions; omission or invalid input returns HTTP 400.

POST also accepts an optional `description` string, defaulting to an empty string. All problem responses include description; older records without one return an empty string. Description length is limited to 20,000 characters after trimming. PATCH `/api/v1/problems/:id/description` requires a description field: `{"description":""}` intentionally clears it, while omitting the field returns HTTP 400. Description updates preserve title, ID and difficulty.

PATCH accepts JSON such as `{"title":"Add Two Numbers"}`. This learning endpoint updates only the title, using the same title-validation rules as POST. Other fields are not updated. Saved changes persist across server restarts.

server.js loads the validated port and starts the server → app.js mounts a router → the router matches the method/path → the controller validates input → the service calls the repository → the repository queries MongoDB through the Mongoose model → the controller sends the HTTP response.

The repository excludes node_modules, local .env files and logs. Install dependencies from the committed package-lock.json.
