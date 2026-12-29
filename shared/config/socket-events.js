function statusChannel(prefix) { return `${prefix}:submission-status`; }
function ticketKey(prefix, digest) { return `${prefix}:socket-ticket:${digest}`; }
function sessionRevocationChannel(prefix) { return `${prefix}:session-revoked`; }
module.exports = { statusChannel, ticketKey, sessionRevocationChannel };
