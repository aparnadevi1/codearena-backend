function statusChannel(prefix) { return `${prefix}:submission-status`; }
function ticketKey(prefix, digest) { return `${prefix}:socket-ticket:${digest}`; }
module.exports = { statusChannel, ticketKey };
