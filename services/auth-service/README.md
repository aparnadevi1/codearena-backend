# Persistent accounts and ownership

Start with `npm run start:auth` (or dev:auth) from the repository root, alongside the existing services. It binds only 127.0.0.1:4105. Default AUTH_MONGODB_URI is mongodb://127.0.0.1:27018/codearena_auth_learning, a separate database from problem/submission data. Set AUTH_SERVICE_KEY and GATEWAY_SERVICE_KEY to different random strings of at least 32 characters in the ignored root .env. Restart the Gateway, Submission and Socket services so all use the updated configuration, rebuild the React UI, then open http://127.0.0.1:4100 and create an account. No real user/password is seeded or committed.

AUTH_SERVICE_URL defaults to http://127.0.0.1:4105. Auth Service startup requires MongoDB, Redis and its service key. It creates required indexes without dropping collections/indexes: unique normalized email, session TTL and user lookup. Submission documents gain an indexed, immutable userId field. Existing records without an owner remain unclaimed/admin-only; there is no mass reassignment, database reset or destructive migration. The admin API and trusted local watcher retain their earlier admin access for maintenance. Browser traffic instead uses owner-scoped endpoints and no longer uses ADMIN_API_KEY.

## Passwords and sessions

Registration accepts name (trimmed 1–60 characters), email (trimmed/lowercased ASCII, maximum 254 characters) and password (12–128 characters, preserved exactly, nonblank). Duplicate normalized emails return 409. This is email-as-account-identifier; email verification is not implemented. Login failures use the same generic message for unknown accounts and incorrect passwords. No caller-supplied user ID, role, ownership or expiry is trusted.

Passwords use Node's asynchronous crypto.scrypt with a separate 16-byte random salt for each account, a 64-byte output and versioned parameters N=131072/r=8/p=1, maxmem=256MiB. Hash/salt/version fields are select:false and never returned to browser/API profile callers. A dummy derivation is performed for an unknown user, and matching uses timingSafeEqual. At most two password derivations run concurrently in an Auth Service process; a busy service responds 503. These are established library operations, following the [Node API](https://nodejs.org/docs/latest-v22.x/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback) and [OWASP password-storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt).

Successful register/login creates a new random 32-byte opaque session token. MongoDB stores only its SHA-256 digest, user UUID and expiry, not the bearer token. Sessions have a fixed seven-day lifetime. Expiry is checked in every lookup even if MongoDB's TTL cleanup has not run yet. Login rotates the current browser session and revokes its old token. Logout deletes that session from MongoDB; other independent logged-in devices are not automatically logged out. Password reset/change, global logout, MFA, account deletion and email delivery are later features.

Redis rate limits credential operations using atomic counters with 15-minute expiries: five registration attempts per local gateway address, ten login attempts per address/email. Keys contain hashed bucket identifiers. Invalid login attempts have generic responses; 429 responses indicate the limit. This local gateway does not trust forwarded client-IP headers, so clients behind it share its local address. Distributed production quotas, richer abuse detection and monitoring are separate work. The Auth Service key protects its backend routes; Redis/Mongo outages do not permit anonymous access to protected submissions.

## Browser boundary

Gateway browser endpoints:

| Endpoint | Behavior |
|---|---|
| POST /api/browser/auth/register | Create account and sign in |
| POST /api/browser/auth/login | Verify credentials and rotate login session |
| POST /api/browser/auth/logout | Revoke current session and clear cookie |
| GET /api/browser/session | Public profile/socket URL, or user:null for anonymous/expired login |
| POST /api/browser/submissions | Create a submission for the verified user |
| GET /api/browser/submissions | Latest 20 owned submissions, without source |
| GET /api/browser/submissions/:id | Fetch an owned persisted result |
| POST /api/browser/submissions/:id/socket-ticket | Issue a user/session/submission-bound ticket |

The Gateway puts the raw token only in an HttpOnly/SameSite=Strict cookie scoped to /api/browser. The browser receives a public user profile, never the backend service keys or raw token in JSON. Credentials are sent to the backend only for register/login; passwords/tokens are not put in localStorage. The Gateway validates the current Mongo-backed session through Auth Service for every protected request. It does not cache authorization in RAM or use submission-ID allowlists. Restarting Gateway/Auth Service does not discard the persisted user/session/ownership state. The browser retains login until expiry, logout or cookie removal.

The existing local Host/Origin/custom-header checks still protect browser routes. This remains local HTTP development on 127.0.0.1; deployment requires HTTPS, Secure cookies and deployment-specific origin/proxy settings. There is no internet deployment or blanket production-security claim in this checkpoint.

## Submission ownership and sockets

Auth Service accepts backend x-service-key matching AUTH_SERVICE_KEY. Gateway forwards validated userId/sessionId to `/internal/v1/user-submissions` using its separate GATEWAY_SERVICE_KEY, not an admin key or browser-provided identity. Submission Service validates that service key/context and reads `{_id, userId}` from MongoDB for history/status/ticket access. Owner IDs in request bodies or incoming browser headers are ignored. Nonowners receive the same 404 as a missing record. userId is immutable and survives execution-result updates, retries and process restarts. Queue payloads still contain the earlier execution fields; they do not need passwords/session tokens or mutable owner data.

User socket tickets additionally bind user UUID and session digest. The Socket Service verifies Auth Service before joining a user room and during periodic refresh. Logout publishes a namespaced session-revocation hint that disconnects matching live sockets; periodic authoritative validation also covers missed hints/expired sessions. Unused tickets for revoked sessions cannot authorize new connections. Auth lookup failure fails closed for user sockets. Legacy admin-issued tickets still use their earlier trusted maintenance path, without pretending to be user login.

React has registration/login/logout forms and user-specific recent submission history. Logging out clears the private visible result/history and returns to the guest draft. Each user's drafts/active identifier have separate localStorage namespaces; legacy unowned drafts remain available in guest mode. A guest draft is carried into an account when signing in if that account has no local draft for the same problem/language. No old account draft is copied to another account. Storage/focus synchronization refreshes other tabs after account changes. Late requests from an earlier account cannot restore its result/history into the new account UI. Drafts remain unencrypted local data; source is not restored from the server/history on another laptop/browser.

## Functional verification

Tests use random isolated auth/submission databases and guarded Redis prefixes. They verify normalization, password bounds, independent salted hashes, hidden password fields, generic invalid-login errors, duplicate emails, persistent session lookup after Auth restart, token rotation/expiry/logout, rate limits, immutable owners, forged-body/header rejection, nonowner status/history/ticket denial, legacy-record isolation, Gateway restart, fail-closed auth database failure, and live/unused-ticket revocation. React tests cover forms, credential non-storage, account-specific drafts, cross-tab identity changes and ignoring post-logout responses. Chromium tests cover real registration, live submission results, gateway restart, logout/login recovery and another registered account's denied access. CI uses actual Docker execution for the full browser flow. No real user credentials or existing learning data are used in these tests.
