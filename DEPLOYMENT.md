# CodeArena operations and deployment

The repository now has a repeatable local stack and a release-artifact workflow. The default target remains a laptop: the runner deliberately needs Docker access, while MongoDB and Redis use persistent named volumes.

## Laptop runbook

```powershell
npm ci
Copy-Item .env.example .env
# Set ADMIN_API_KEY, EVALUATOR_API_KEY, SOCKET_SERVICE_KEY,
# AUTH_SERVICE_KEY and GATEWAY_SERVICE_KEY to different random values.
npm run start:local
```

Open `http://127.0.0.1:4100`, register a local account, and use the **Admin console** button when you need to create, rename or delete problems. The admin API key is typed into the local console, exchanged for a short-lived HttpOnly cookie, and is never bundled into React or stored in browser storage.

Useful checks:

```powershell
npm run check:local
npm run seed
npm run infra:down
```

`check:local` verifies both liveness and readiness. `infra:down` stops only the MongoDB/Redis containers; named volumes preserve the data. Do not remove those volumes unless you intentionally want a new learning database.

## Health contract

| Component | URL | Meaning |
|---|---|---|
| Web Gateway | `/health` | Gateway process is alive |
| Problem Service | `/health`, `/ready` | Process alive; MongoDB connected |
| Submission Service | `/health`, `/ready` | Process alive; MongoDB and Redis ready |
| Auth Service | `/health`, `/ready` | Process alive; Auth MongoDB and Redis ready |
| Socket Service | `/health`, `/ready` | Process alive; Redis/ticket state ready |

The evaluator and Docker runner are workers rather than HTTP servers. Their readiness is represented by the startup log lines and the local launcher exits if either worker stops unexpectedly.

## Production hardening checklist

Before exposing this application beyond a trusted laptop, complete these environment-specific steps:

- Put the gateway behind HTTPS and set Secure, SameSite cookies for the deployment origin.
- Use separate MongoDB databases/users and Redis credentials for problem, submission and auth data; enable backups and encryption at rest.
- Run the Docker runner on isolated worker hosts. Do not expose the Docker socket to a public-facing process, and keep the existing network/filesystem/resource restrictions.
- Replace local shared admin access with an audited role/permission system and an external identity provider or verified email flow.
- Store all service keys in a secret manager, rotate them, and configure distributed rate limits and structured log redaction.
- Add a reverse proxy, centralized logs/metrics, alerting, and rolling health-checked restarts.
- Build and scan immutable runner images in CI; never build images from an unreviewed submission.

Kubernetes is optional for this project. If adopted, run the HTTP services and workers as separate Deployments, use managed MongoDB/Redis or StatefulSets with backups, expose only the gateway through an Ingress, and keep the Docker runner on a restricted node pool.

## Release artifact

Pushing a tag such as `v1.0.0` starts `.github/workflows/release-artifact.yml`. It installs the locked dependencies, builds the React bundle and uploads a source-plus-build artifact without `.env`, `node_modules` or test output. Deployment remains an explicit environment decision; the workflow does not silently publish credentials or deploy to an unknown cloud account.
