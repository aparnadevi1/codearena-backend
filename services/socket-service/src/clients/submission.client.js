const { parseSnapshot } = require("../../../../shared/validators/submission-snapshot.validator");

async function fetchSnapshot(id, config, signal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, config.timeoutMs);
  try {
    if (signal.aborted) controller.abort();
    const response = await fetch(`${config.submissionUrl}/internal/v1/submissions/${id}/status`, {
      headers: { "x-service-key": config.serviceKey }, redirect: "error", cache: "no-store",
      signal: controller.signal
    });
    if (response.status !== 200) { await response.body?.cancel(); throw new Error("Dependency unavailable"); }
    const body = await response.json();
    const snapshot = body.success === true ? parseSnapshot(body.data, id) : undefined;
    if (!snapshot) throw new Error("Invalid snapshot");
    return snapshot;
  } catch { throw new Error("Submission status temporarily unavailable"); }
  finally { clearTimeout(timer); signal.removeEventListener("abort", cancel); }
}
module.exports = { parseSnapshot, fetchSnapshot };
