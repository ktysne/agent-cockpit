const DEFAULT_AGENT_FIELDS = new Set(['model', 'effort', 'codex_model', 'codex_reasoning_effort']);

function parseAgentFrontmatter(content, options = {}) {
  const frontmatter = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontmatter) return null;

  const fields = options.fields ? new Set(options.fields) : DEFAULT_AGENT_FIELDS;
  const values = Object.create(null);
  for (const line of frontmatter[1].split(/\r?\n/)) {
    const match = line.match(options.lineStartOnly
      ? /^([A-Za-z0-9_-]+):(.*)$/
      : /^\s*([A-Za-z0-9_-]+)\s*:(.*)$/);
    if (!match || !fields.has(match[1]) || (options.firstWins && Object.hasOwn(values, match[1]))) continue;
    let value = match[2];
    // コメントは前後の空白を除く前に落とす。値が空でコメントだけの行を、コメントを値として読まないためである。
    if (options.stripComments) value = value.replace(/\s+#.*$/, '');
    value = value.trim().replace(/^(['"])(.*)\1$/, '$2');
    values[match[1]] = value;
  }
  return values;
}

module.exports = { parseAgentFrontmatter };
