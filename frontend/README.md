# React practice workspace

This frontend belongs to the incremental learning repository. The separate completed project under D:\CodeArena\codearena-frontend uses another API contract and is not modified by this checkpoint.

## Run the local project

Install from the repository root with npm ci, create the local .env from .env.example and configure the existing admin/evaluator/socket service keys. MongoDB and Redis must be running. Start these commands in separate repository-root terminals:

```powershell
npm start
npm run start:submission
npm run start:evaluator
npm run start:runner
npm run start:socket
npm run start:auth
```

If needed, run npm run seed to create the two existing sample problems; existing records are preserved. Runner images need npm run build:runners once after runner changes. Restart Submission/Socket services when applying this checkpoint. SOCKET_ALLOWED_ORIGINS should include http://127.0.0.1:4100 and http://localhost:4100 in addition to the Vite development origins. The default configuration/example includes them. No secrets are hardcoded or committed.

To serve the built React UI and its browser API from a single local address:

```powershell
npm run build:frontend
npm run start:web
```

Open http://127.0.0.1:4100. Create an account or sign in, select a problem and language, edit stdin/stdout code, and click Submit solution. The queued/final status, passed/total and individual case results update in the result panel. Hidden-case outputs remain private. Public stdout/stderr render as text rather than HTML. The editor is a textarea with preserved source text and per-problem/language drafts; syntax highlighting/Monaco is not part of this learning checkpoint. The workspace displays up to the first 100 problems from the existing listing endpoint.

For React development, keep start:web running as the browser API gateway, then run npm run dev:frontend and open http://127.0.0.1:5173. Vite proxies only /api/browser to port 4100; the browser connects directly to the configured Socket Service. The built UI has no Vite runtime dependency. Vite preview alone does not provide this gateway. Existing services/ports in the completed reference project are unchanged.

WEB_PORT defaults to 4100. PROBLEM_SERVICE_URL defaults to http://127.0.0.1:4101, SUBMISSION_SERVICE_URL to http://127.0.0.1:4102, and SOCKET_PUBLIC_URL to http://127.0.0.1:4104. WEB_ALLOWED_ORIGINS allows the two local Vite origins by default; same-origin requests to the web gateway are also allowed. Service URLs must be fixed HTTP(S) origins, not arbitrary request-supplied destinations. The gateway binds only 127.0.0.1 and checks the Host header. If you change WEB_PORT, also update Socket Service origins. Configure AUTH_SERVICE_KEY/GATEWAY_SERVICE_KEY server-side; the browser gateway no longer uses ADMIN_API_KEY. Never use VITE_ variables or browser storage for these keys.

## Live React flow

App.jsx loads the browser session, public problems and starter code. api.js uses same-origin fetch with an HttpOnly login cookie and a fixed client header; it never sends backend admin/service keys. Submission creation is a single POST, never automatically repeated after an ambiguous failure. A confirmed partial-save/dispatch failure retains the returned submission ID and shows its persisted state. Recovering such PENDING dispatch manually still uses the trusted backend endpoint; the browser gateway does not expose queue/admin-management routes.

useLiveSubmission.js owns one subscription at a time. It requests a single-use ticket, connects Socket.IO with automatic ticket reuse disabled, and requests a fresh ticket after a disconnect/failed handshake with bounded exponential backoff. It also refreshes status over HTTP every three seconds while nonterminal. Events/responses must match the active submission ID. Older timestamps cannot replace newer ones, and a terminal result cannot regress to queued state. Terminal results stop sockets, polling and pending requests. Effect cleanup removes listeners, aborts requests and cancels timers when changing submissions or unmounting; late events from the previous submission are ignored.

The panel distinguishes live connectivity, reconnect/refresh, complete results and expired/lost browser-session access. A page reload keeps the browser cookie, active submission ID and code drafts, then refetches the authoritative saved result. Drafts/selection/submission identifiers are namespaced per user in localStorage; passwords, tokens, keys, tickets and test results are not stored there. If browser storage is unavailable, the editor remains usable within the tab. Drafts are local data, not encrypted backups. Connection errors do not manufacture an execution verdict.

## Persistent login and ownership

See [Auth Service setup, endpoints, password/session storage, ownership and logout](../services/auth-service/README.md). Register/login/logout use a Mongo-backed seven-day session in an HttpOnly/SameSite=Strict cookie. Gateway verifies every protected request through Auth Service and forwards server-verified identity with its separate service key. Submission Service checks the stored owner in MongoDB. Knowing a UUID does not grant access. Restarting Gateway/Auth Service preserves login and history; there is no longer an in-memory ownership allowlist.

Problem browsing and anonymous drafts remain available before login. Signing in enables submission creation, owned status/tickets and a recent-submissions list. Sign out clears private results/history immediately; other tabs synchronize account changes, and late responses cannot reinstate the prior account. Different accounts have separate local draft namespaces. Old unowned submissions remain admin-only; old local drafts remain available in guest mode. User records and session digests use the separate Auth database; passwords and raw tokens are never stored in the frontend. Password reset, email verification, MFA and deployment HTTPS are not implemented here. Keep this local HTTP setup on the laptop until deployment hardening is completed.

## Tests and screenshots

```powershell
npm test
npm run test:frontend
npm run build:frontend
$env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27018"
$env:TEST_REDIS_URL = "redis://127.0.0.1:6380/2"
npm run install:browsers
npm run test:browser
```

Backend integration tests also need the two TEST_ variables set before npm test. React tests cover exact source submission, separate drafts, error states, safe output rendering, fresh-ticket reconnect, fallback polling, stale/foreign-event rejection and cleanup. Auth/ownership tests cover persistent login, cookie flags, credential isolation, cross-site/Host checks, database owner filtering, token expiry/revocation and process restarts. Browser tests use actual Chromium, React, HTTP services, MongoDB, Redis and Socket.IO; they cover forced reconnect, reload recovery, another browser's denied access, blocked WebSocket fallback and mobile layout. Screenshots are written locally under .cache/visual and are not committed.

Set TEST_DOCKER=1 to execute actual code in Docker during browser tests, after building runner images. Without that flag, the browser fixture injects controlled test verdicts and never executes source on the host. CI sets the flag, builds the images/UI, runs all backend/React tests, installs Chromium headless shell and verifies the complete React → gateway → services → Docker → MongoDB → Socket.IO → React flow. Browser test databases and guarded Redis prefixes are unique and cleaned; normal learning data is not erased. Test keys are random and unrelated to the ignored local .env.
