function parsePositiveInteger(value, fallback, maximum) {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : undefined;
}

function parseListQuery(query) {
  const page = parsePositiveInteger(query.page, 1, 10000);
  const limit = parsePositiveInteger(query.limit, 20, 100);
  const search = query.search === undefined ? "" : query.search;

  if (
    page === undefined ||
    limit === undefined ||
    typeof search !== "string" ||
    search.trim().length > 100
  ) {
    return undefined;
  }

  return { page, limit, search: search.trim() };
}

function escapeSearchText(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = { parseListQuery, escapeSearchText };
