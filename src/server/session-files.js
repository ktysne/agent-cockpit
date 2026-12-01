const fs = require('node:fs/promises');
const path = require('node:path');
const { codexAgentDefinitionPaths } = require('./identity');
const { parseAgentFrontmatter } = require('../shared/agent-frontmatter');

async function readSessionName(sessionId, claudeHome, fileSystem = fs) {
  const directory = path.join(claudeHome, 'sessions');
  let entries;
  try {
    entries = await fileSystem.readdir(directory, { withFileTypes: true });
  } catch {
    return null;
  }

  const jsonFiles = entries
    .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.json')
    .map((entry) => entry.name);
  const matchingFile = jsonFiles.find((name) => path.basename(name, path.extname(name)) === sessionId);
  const candidates = matchingFile ? [matchingFile, ...jsonFiles.filter((name) => name !== matchingFile)] : jsonFiles;

  for (const name of candidates) {
    let value;
    try {
      value = JSON.parse(await fileSystem.readFile(path.join(directory, name), 'utf8'));
    } catch {
      continue;
    }
    if (!value || typeof value !== 'object' || typeof value.name !== 'string') continue;
    const storedId = value.session_id || value.sessionId || value.id;
    if (name === matchingFile || storedId === sessionId) return value.name.slice(0, 200);
  }
  return null;
}

// session_index.jsonl は公開仕様ではないため、読めない場合は名前なしで続ける。
async function readCodexSessionNames(codexHome, cache = {}, fileSystem = fs) {
  const filePath = path.join(codexHome, 'session_index.jsonl');
  let fileStat;
  try {
    fileStat = await fileSystem.stat(filePath);
    if (!fileStat.isFile()) return null;
  } catch {
    return null;
  }

  if (cache.mtimeMs === fileStat.mtimeMs && cache.size === fileStat.size && cache.names instanceof Map) {
    return cache.names;
  }

  let content;
  try {
    content = await fileSystem.readFile(filePath, 'utf8');
  } catch {
    return null;
  }

  const names = new Map();
  const updatedAtById = new Map();
  for (const line of content.split(/\r?\n/)) {
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!value || typeof value !== 'object' || typeof value.id !== 'string' ||
      typeof value.thread_name !== 'string' || value.thread_name.length === 0) continue;

    const parsedUpdatedAt = typeof value.updated_at === 'string' ? Date.parse(value.updated_at) : NaN;
    const updatedAt = Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : null;
    if (names.has(value.id)) {
      const previousUpdatedAt = updatedAtById.get(value.id);
      if (previousUpdatedAt !== null && (updatedAt === null || updatedAt < previousUpdatedAt)) continue;
    }
    names.set(value.id, value.thread_name.slice(0, 200));
    updatedAtById.set(value.id, updatedAt);
  }

  cache.mtimeMs = fileStat.mtimeMs;
  cache.size = fileStat.size;
  cache.names = names;
  return names;
}

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function sessionFileUpdatedAt(value) {
  if (!Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

// ~/.claude/sessions は公開仕様ではないので、読めない項目やファイルは黙って飛ばす。
async function listLiveSessionFiles(claudeHome, { fileSystem = fs, isAlive = processIsAlive } = {}) {
  const directory = path.join(claudeHome, 'sessions');
  let entries;
  try {
    entries = await fileSystem.readdir(directory, { withFileTypes: true });
  } catch {
    return null;
  }
  const sessions = [];
  for (const entry of entries) {
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.json') continue;
    let value;
    try {
      value = JSON.parse(await fileSystem.readFile(path.join(directory, entry.name), 'utf8'));
    } catch {
      continue;
    }
    const sessionId = value && (value.sessionId || value.session_id || value.id);
    if (typeof sessionId !== 'string' || !Number.isInteger(value.pid) || !isAlive(value.pid)) continue;
    const statusUpdatedAt = sessionFileUpdatedAt(value.statusUpdatedAt);
    sessions.push({
      session_id: sessionId,
      pid: value.pid,
      cwd: typeof value.cwd === 'string' ? value.cwd : '',
      name: typeof value.name === 'string' ? value.name.slice(0, 200) : null,
      ...(typeof value.status === 'string' ? { status: value.status.slice(0, 50) } : {}),
      ...(typeof value.kind === 'string' ? { kind: value.kind.slice(0, 50) } : {}),
      updatedAt: sessionFileUpdatedAt(value.updatedAt),
      ...(statusUpdatedAt ? { statusUpdatedAt } : {}),
    });
  }
  return sessions;
}

async function findLiveSessionIdByPid(pid, claudeHome) {
  if (!Number.isInteger(pid) || pid < 1) return null;
  const sessions = await listLiveSessionFiles(claudeHome);
  return sessions?.find((session) => session.pid === pid)?.session_id || null;
}

async function readAgentDefinitionResult(filePath, fileSystem = fs, parseOptions = {}) {
  let content;
  try {
    content = await fileSystem.readFile(filePath, 'utf8');
  } catch (error) {
    return { status: error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'missing' : 'unreadable', values: null };
  }
  const values = parseAgentFrontmatter(content, parseOptions);
  return values ? { status: 'ok', values } : { status: 'invalid', values: null };
}

async function readAgentDefinition(filePath, fileSystem = fs) {
  const result = await readAgentDefinitionResult(filePath, fileSystem);
  return result.status === 'ok' ? result.values : null;
}

function safeDefinitionName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(value)) return null;
  return value;
}

async function claudeAgentDefinition(agentType, claudeHome) {
  const safeName = safeDefinitionName(agentType);
  if (!safeName) return null;
  const values = await readAgentDefinition(path.join(claudeHome, 'agents', `${safeName}.md`));
  if (!values) return null;
  return {
    model: values.model || '',
    effort: values.effort || '',
    source: 'claude-agent-definition',
  };
}

async function codexAgentDefinition(agentName, claudeHome, userHome) {
  const safeName = safeDefinitionName(agentName);
  if (!safeName) return null;
  for (const definitionPath of codexAgentDefinitionPaths(safeName, claudeHome, userHome)) {
    const values = await readAgentDefinition(definitionPath);
    if (values) {
      return {
        model: values.codex_model || '',
        effort: values.codex_reasoning_effort || '',
        source: 'gpt-agent-definition',
      };
    }
  }
  return null;
}

module.exports = {
  processIsAlive,
  readSessionName,
  readCodexSessionNames,
  listLiveSessionFiles,
  findLiveSessionIdByPid,
  readAgentDefinition,
  readAgentDefinitionResult,
  claudeAgentDefinition,
  codexAgentDefinition,
};
