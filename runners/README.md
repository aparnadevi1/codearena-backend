# Docker execution checkpoint

Build from the repository root with Docker Desktop using Linux containers:

```powershell
npm run build:runners
npm run start:runner
```

Keep problem/submission services and `npm run start:evaluator` running in separate terminals. The intake worker prepares judging data; this additional execution worker consumes `evaluation-execution` using the same Redis URL/prefix. No HTTP port or evaluator API key is needed by the execution worker. All three images must exist at startup. Images use separate `codearena-learning-runner-*:1` tags. Dockerfile-specific ignore files exclude the checkout and `.env` from the build context except the supervisor. Only the trusted backend process accesses Docker; the socket is never mounted into submission containers.

Python 3.12, C++17 (GCC 14), and Java 21 programs use stdin/stdout; Java must declare `Main`. Source is treated as data, never inserted into shell commands. A root-owned supervisor receives the prepared JSON through stdin, compiles once (20-second deadline), then launches a fresh process per test case as UID/GID 10001, with a clean environment. Expected answers stay in supervisor memory. No database, Redis URL or service credentials are passed to the container. Submitted programs do not inherit the supervisor's payload stdin or temporary file descriptors.

Containers have no network, host bind mounts or privileged mode; the root filesystem is read-only. Writable scratch directories are capped tmpfs mounts. The supervisor starts as root only to drop child identity and remove descendant processes; all capabilities are dropped except SETUID/SETGID/CHOWN/KILL. Default Docker seccomp and `no-new-privileges` remain enabled. CPU is capped at one core, process count at 64, and swap allowance equals the memory cap (no additional swap). Container memory is at least 512 MiB to accommodate compilation/supervision, with extra Java overhead. Python/C++ runtime address space follows the problem limit; Java uses that limit as maximum heap, with separate JVM overhead, so these are not identical measurements of resident memory. This is a local learning runner, not a complete isolation boundary for a public hostile multi-tenant judge; dedicated worker hosts, stronger sandboxing and operational controls are separate work.

Each test has the configured wall-clock timeout, CPU/file-descriptor/core/file-size limits, and bounded stdout/stderr files. Processes left behind, including those that call `setsid`, are killed between commands. Runtime stdout/stderr are limited to 65,536 bytes each, with 1,024 characters retained for diagnostics; reaching the output limit yields OUTPUT_LIMIT_EXCEEDED. Compiler artifacts have a separate 16 MiB file-size cap. Python/C++ address-space errors and recognized Java heap errors produce MEMORY_LIMIT_EXCEEDED; an observed container OOM also does. Runtime errors that cannot be identified as memory failures remain RUNTIME_ERROR. Memory measurements are not reported.

Comparison normalizes CRLF to LF and ignores trailing whitespace at the end of the entire output. Leading whitespace and internal spaces/newlines remain significant. There is no numeric tolerance, token checker or custom checker. All cases run in their stored order; the overall verdict is the first non-ACCEPTED verdict, with passed/total counts. Compilation failures have no case results and expose a generic message. Hidden cases retain only index, verdict, timing and hidden flag; their stdout/stderr are omitted from the completed result. Public-case diagnostics are bounded and are untrusted program output.

Execution infrastructure failures throw sanitized errors and use the prepared job's existing retry policy. Invalid jobs use UnrecoverableError. Normal verdicts, including wrong answers and runtime/time/memory failures, are published to submission-results before the execution job completes. Exhausted execution infrastructure failures publish SYSTEM_ERROR; delivery failures remain retryable. Docker calls have request deadlines; a whole-supervisor deadline bounds abnormal execution. The container is force-removed in finally, including failure/cancellation paths. A lost create response is cleaned up by a unique container name. If the daemon is unavailable, cleanup cannot be guaranteed; inspect containers with label `codearena.learning=true` after recovery. Abrupt host/process failure also needs later reconciliation. SIGINT/SIGTERM drains active work for 30 seconds before cancellation, then allows five seconds for cleanup; repeated signals do not start another cleanup.

Results are durably delivered through submission-results and saved by the Submission Service's automatic result worker. Protected GET /api/v1/submissions/:id returns the terminal status, filtered result and completedAt. Results also remain in private BullMQ returnvalue. Prepared jobs still contain source and judging cases, so Redis must stay private. See [final-result delivery, retry and recovery details](../README.md#final-execution-results). Scoped live updates are available through the [Socket Service](../services/socket-service/README.md).


Verification:

```powershell
$env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27018"
$env:TEST_REDIS_URL = "redis://127.0.0.1:6380/2"
$env:TEST_DOCKER = "1"
npm run build:runners
npm test
```

Docker tests run only when TEST_DOCKER=1; missing configuration is explicitly skipped. CI builds all images and enables this flag along with MongoDB/Redis integration tests. Tests cover all three languages, verdict categories, output comparison, hidden-output filtering, resource configuration, network/user/filesystem isolation, container cleanup, queue consumption and retries. Test queues use guarded random prefixes; real learning queues/data are not erased. Builds download base images and compiler dependencies; the runner itself has no network. Base tags track their declared releases and are not digest-pinned in this checkpoint.
