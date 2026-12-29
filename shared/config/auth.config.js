function httpOrigin(value, label) {
  let url; try { url = new URL(value); } catch { throw Error(`Invalid ${label}`); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw Error(`Invalid ${label}`);
  return url.origin;
}
function requireServiceKey(value, label) {
  if (typeof value !== "string" || value.trim().length < 32) throw Error(`Configure ${label} with at least 32 characters`);
  return value;
}
module.exports = { httpOrigin, requireServiceKey };
