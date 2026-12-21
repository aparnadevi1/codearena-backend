function isValidTag(tag) {
  return typeof tag === "string" && tag.length <= 30 && tag === tag.trim() && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag);
}

function isValidTags(tags) {
  return Array.isArray(tags) && tags.length <= 10 && [...tags].every(isValidTag) && new Set(tags).size === tags.length;
}

module.exports = { isValidTag, isValidTags };
