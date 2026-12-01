const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { codexHomeFromOptions, discoverCodexHomes, normalizeHomePath } = require('./identity');
const { readAgentDefinitionResult } = require('./session-files');
const { isValidRouting, DEFAULT_ROUTING } = require('./routing');
const { AGENTS_ROUTE_AGENT_TYPES, REVIEW_ROUTE_AGENT_TYPES } = require('../shared/route-agent-types');
const { readWithRetry, storageFailure } = require('./read-retry');

const PROVIDERS = ['claude', 'codex'];
const ROUTE_NAMES = ['agents', 'review'];
const BRIDGE_FIELDS = ['codex_enabled', 'codex_home', 'codex_model'];

function emptyDisabled() {
  return { claude: [], codex: [] };
}

function normalizeAbsoluteId(value) {
  if (typeof value !== 'string' || !value) return null;
  const paths = /^[A-Za-z]:/.test(value) || value.startsWith('\\\\') || value.startsWith('//')
    ? path.win32
    : path;
  if (!paths.isAbsolute(value)) return null;
  return normalizeHomePath(value);
}

function isExactObject(value, keys) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === [...keys].sort().join(','));
}

function normalizeDisabled(value) {
  if (!isExactObject(value, ['disabled']) || !isExactObject(value.disabled, PROVIDERS)) return emptyDisabled();
  const result = emptyDisabled();
  for (const provider of PROVIDERS) {
    if (!Array.isArray(value.disabled[provider])) return emptyDisabled();
    for (const item of value.disabled[provider]) {
      const id = normalizeAbsoluteId(item);
      if (!id) return emptyDisabled();
      if (!result[provider].includes(id)) result[provider].push(id);
    }
  }
  return result;
}

function parseAccountsText(contents) {
  try {
    return normalizeDisabled(JSON.parse(contents));
  } catch {
    return emptyDisabled();
  }
}

function parseChoiceText(contents) {
  try {
    const value = JSON.parse(contents);
    return isValidRouting(value) ? { agents: value.agents, review: value.review } : { ...DEFAULT_ROUTING };
  } catch {
    return { ...DEFAULT_ROUTING };
  }
}

function definitionGroups() {
  return {
    agents: [...AGENTS_ROUTE_AGENT_TYPES],
    review: [...REVIEW_ROUTE_AGENT_TYPES],
  };
}

function pathForAccount(homeDir, userHome) {
  const paths = /^[A-Za-z]:/.test(homeDir) || homeDir.startsWith('\\\\') || homeDir.startsWith('//')
    ? path.win32
    : path;
  const relative = paths.relative(userHome, homeDir);
  if (relative === '') return '~';
  if (relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative)) {
    return `~/${relative.split(paths.sep).join('/')}`;
  }
  return normalizeHomePath(homeDir);
}

function definitionStatus(values) {
  const enabled = values.codex_enabled === undefined ? 'true' : values.codex_enabled;
  if (enabled !== 'true' && enabled !== 'false') {
    return { status: 'invalid', reason: 'bad-enabled', codexHome: values.codex_home || null };
  }
  if (enabled === 'false') return { status: 'disabled', reason: 'codex-disabled', codexHome: values.codex_home || null };
  if (!values.codex_home) return { status: 'invalid', reason: 'codex-home-unset', codexHome: null };
  const codexHome = values.codex_home;
  if (!values.codex_model) return { status: 'disabled', reason: 'model-unset', codexHome };
  return { status: 'ok', reason: null, codexHome };
}

// 展開の規則は bridge のラッパーと同じにする(contracts/gpt-agent-definitions/README.md)。
// 絶対パスにならない値は、どのホームとも対応づけない。
function bridgeHomeId(codexHome, userHome, platform = process.platform) {
  const home = userHome.replace(/\\/g, '/');
  let value = codexHome.replace(/\\/g, '/');
  if (value === '~') value = home;
  else if (value.startsWith('~/')) value = `${home}/${value.slice(2)}`;
  value = value.split('$USERPROFILE').join(home).split('%USERPROFILE%').join(home);
  if (platform === 'win32') value = value.replace(/^\/([A-Za-z])\//, '$1:/');
  return normalizeAbsoluteId(value);
}

async function readBridgeDefinition(agentType, options) {
  const filePath = path.join(options.userHome, '.claude', 'gpt-agents', `${agentType}.md`);
  const result = await readAgentDefinitionResult(filePath, options.fileSystem, {
    fields: BRIDGE_FIELDS,
    firstWins: true,
    lineStartOnly: true,
    stripComments: true,
  });
  if (result.status === 'missing') return null;
  if (result.status === 'unreadable' || result.status === 'invalid') {
    return {
      agentType,
      status: 'unreadable',
      reason: result.status === 'invalid' ? 'front-matter-unreadable-user' : 'unreadable',
      codexHome: null,
      homeId: null,
    };
  }
  const outcome = definitionStatus(result.values);
  return {
    agentType,
    status: outcome.status,
    reason: outcome.reason,
    codexHome: outcome.codexHome,
    homeId: outcome.codexHome ? bridgeHomeId(outcome.codexHome, options.userHome) : null,
  };
}

class AccountRoutingState {
  constructor(options) {
    this.homeDir = options.homeDir;
    this.userHome = path.resolve(options.userHome || require('node:os').homedir());
    this.claudeHome = options.claudeHome;
    this.codexHome = options.codexHome || codexHomeFromOptions(options);
    this.environment = options.environment;
    this.fileSystem = options.fileSystem || fs;
    this.discoveryFileSystem = options.discoveryFileSystem || fsSync;
    this.writer = options.writer;
    this.record = options.record || null;
    this.routing = options.routing;
    this.readRetryOptions = options.readRetryOptions;
    this.disabled = emptyDisabled();
    this.choice = null;
    this.codexHomes = [];
    this.definitions = { agents: [], review: [] };
    this.pending = Promise.resolve();
  }

  static async load(options) {
    const state = new AccountRoutingState(options);
    let accountsText;
    try {
      accountsText = await readWithRetry(() => state.fileSystem.readFile(path.join(state.homeDir, 'accounts.json'), 'utf8'), state.readRetryOptions);
      state.disabled = parseAccountsText(accountsText);
    } catch (error) {
      if (error.code !== 'ENOENT') throw storageFailure(error, 'accounts.json', 'read');
    }

    let choiceText;
    try {
      choiceText = await readWithRetry(() => state.fileSystem.readFile(path.join(state.homeDir, 'routing-choice.json'), 'utf8'), state.readRetryOptions);
      state.choice = parseChoiceText(choiceText);
    } catch (error) {
      if (error.code !== 'ENOENT') throw storageFailure(error, 'routing-choice.json', 'read');
      state.choice = state.routing.snapshot();
      await state.writer.write('routing-choice.json', state.choice);
    }
    await state.refresh();
    return state;
  }

  async readDefinitions() {
    const groups = definitionGroups();
    const result = { agents: [], review: [] };
    for (const route of ROUTE_NAMES) {
      const definitions = await Promise.all(groups[route].map(agentType => readBridgeDefinition(agentType, {
        claudeHome: this.claudeHome,
        userHome: this.userHome,
        fileSystem: this.fileSystem,
      })));
      result[route] = definitions.filter(Boolean);
    }
    return result;
  }

  routeHomeIds(route) {
    const definitions = this.definitions[route];
    if (definitions.length === 0) return [normalizeHomePath(this.codexHome)];
    return [...new Set(definitions.map(definition => definition.homeId).filter(Boolean))];
  }

  routeAvailability() {
    return Object.fromEntries(ROUTE_NAMES.map(route => {
      const definitions = this.definitions[route];
      const allStopped = definitions.length > 0 && definitions.every(definition => definition.status === 'disabled');
      const codex = this.routeHomeIds(route).every(id => !this.disabled.codex.includes(id)) && !allStopped;
      const claude = !this.disabled.claude.includes(normalizeHomePath(this.claudeHome));
      return [route, claude && codex];
    }));
  }

  effectiveRouting() {
    const values = {};
    // ホストのセッションは Claude で、Codex を起動できない段の受け皿も Claude 側である。
    for (const route of ROUTE_NAMES) {
      const codexHomeDisabled = this.routeHomeIds(route).some(id => this.disabled.codex.includes(id));
      const claudeDisabled = this.disabled.claude.includes(normalizeHomePath(this.claudeHome));
      values[route] = codexHomeDisabled ? 'claude' : claudeDisabled ? 'codex' : this.choice[route];
    }
    return values;
  }

  async applyEffectiveRouting() {
    const effective = this.effectiveRouting();
    for (const route of ROUTE_NAMES) {
      if (this.routing.snapshot()[route] !== effective[route]) await this.routing.set(route, effective[route]);
    }
  }

  enqueue(operation) {
    const run = this.pending.then(operation);
    this.pending = run.catch(() => {});
    return run;
  }

  refresh() {
    return this.enqueue(() => this.refreshCurrent());
  }

  async reloadSources() {
    this.codexHomes = discoverCodexHomes({
      userHome: this.userHome,
      codexHome: this.codexHome,
      environment: this.environment,
      fileSystem: this.discoveryFileSystem,
    });
    this.definitions = await this.readDefinitions();
  }

  async refreshCurrent() {
    await this.reloadSources();
    await this.applyEffectiveRouting();
    return this.snapshot();
  }

  // Claude と段の Codex ホームの両方がオフになっている、段とホームの組を返す。
  routeConflicts(disabled) {
    if (!disabled.claude.includes(normalizeHomePath(this.claudeHome))) return [];
    return ROUTE_NAMES.flatMap(route => this.routeHomeIds(route)
      .filter(homeId => disabled.codex.includes(homeId))
      .map(homeId => `${route}:${homeId}`));
  }

  snapshot() {
    const claudeId = normalizeHomePath(this.claudeHome);
    const defaultCodexId = normalizeHomePath(this.codexHome);
    const detected = [
      { provider: 'claude', id: claudeId, homeDir: this.claudeHome, label: 'Claude Code', isDefault: false },
      ...this.codexHomes.map(home => ({ provider: 'codex', ...home })),
    ];
    const entries = new Map(detected.map(account => [`${account.provider}:${account.id}`, { ...account, detected: true }]));
    for (const provider of PROVIDERS) {
      for (const id of this.disabled[provider]) {
        const key = `${provider}:${id}`;
        if (entries.has(key)) continue;
        const paths = /^[A-Za-z]:/.test(id) || id.startsWith('\\\\') || id.startsWith('//') ? path.win32 : path;
        entries.set(key, {
          provider,
          id,
          homeDir: id,
          label: provider === 'claude' ? 'Claude Code' : paths.basename(id),
          isDefault: provider === 'codex' && id === defaultCodexId,
          detected: false,
        });
      }
    }
    const result = [...entries.values()].map(account => {
      const enabled = !this.disabled[account.provider].includes(account.id);
      const bridge = account.provider === 'codex' ? ROUTE_NAMES.flatMap(route => {
        const definitions = this.definitions[route].filter(definition => definition.homeId === account.id);
        return definitions.length ? [{
          route,
          state: definitions.every(definition => definition.status === 'disabled') ? 'stopped' : 'enabled',
        }] : [];
      }) : [];
      return {
        provider: account.provider,
        id: account.id,
        label: account.label,
        path: pathForAccount(account.homeDir, this.userHome),
        enabled,
        detected: account.detected,
        isDefault: account.provider === 'codex' && account.isDefault === true,
        bridge,
      };
    });
    return result.sort((left, right) => {
      const providerOrder = PROVIDERS.indexOf(left.provider) - PROVIDERS.indexOf(right.provider);
      if (providerOrder) return providerOrder;
      if (left.provider === 'codex' && left.isDefault !== right.isDefault) return left.isDefault ? -1 : 1;
      return left.label < right.label ? -1 : left.label > right.label ? 1 : left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
  }

  setAccount(input) {
    return this.enqueue(() => this.updateAccount(input));
  }

  async updateAccount(input) {
    if (!isExactObject(input, ['provider', 'id', 'enabled']) || !PROVIDERS.includes(input.provider) || typeof input.enabled !== 'boolean') {
      const error = new Error('Invalid account update');
      error.statusCode = 400;
      throw error;
    }
    const id = normalizeAbsoluteId(input.id);
    if (!id) {
      const error = new Error('Invalid account id');
      error.statusCode = 400;
      throw error;
    }
    // 定義は判定の前に読み直し、保存が済むまで読み直さない。判定と実効値で同じ定義を使うためである。
    // 実効値は判定の後に、受理するなら変更後の設定で、拒否するなら今の設定で反映する。
    // 変更後の設定では要らない書き込みの失敗で、オンに戻す操作を止めないためである。
    await this.reloadSources();
    const detected = input.provider === 'claude'
      ? id === normalizeHomePath(this.claudeHome)
      : this.codexHomes.some(home => home.id === id);
    if (!detected && !input.enabled) {
      const error = new Error('Account is not detected');
      error.statusCode = 409;
      return this.rejectAccountUpdate(error);
    }
    if (!detected && !this.disabled[input.provider].includes(id)) {
      const error = new Error('Account is not disabled');
      error.statusCode = 404;
      return this.rejectAccountUpdate(error);
    }

    const previous = this.disabled;
    const next = { claude: [...previous.claude], codex: [...previous.codex] };
    if (input.enabled) next[input.provider] = next[input.provider].filter(value => value !== id);
    else if (!next[input.provider].includes(id)) next[input.provider].push(id);
    // 拒否するのは、この操作で両方オフの組が増えるときだけにする。既に残っている組は、無関係な操作を妨げない。
    const conflictsBefore = this.routeConflicts(previous);
    if (!input.enabled && this.routeConflicts(next).some(conflict => !conflictsBefore.includes(conflict))) {
      const error = new Error('Claude and route Codex accounts cannot both be disabled');
      error.statusCode = 409;
      error.reason = 'last-route';
      return this.rejectAccountUpdate(error);
    }
    try {
      await this.writer.write('accounts.json', { disabled: next });
    } catch (error) {
      await this.restoreWrite('accounts.json', { disabled: previous });
      try {
        await this.applyEffectiveRouting();
      } catch (routingError) {
        await this.recordRollbackFailure(routingError);
      }
      throw error;
    }
    this.disabled = next;
    try {
      await this.applyEffectiveRouting();
    } catch (error) {
      this.disabled = previous;
      await this.restoreWrite('accounts.json', { disabled: previous });
      try {
        await this.applyEffectiveRouting();
      } catch (rollbackError) {
        await this.recordRollbackFailure(rollbackError);
      }
      throw error;
    }
    return this.snapshot();
  }

  // 拒否する前に、読み直した定義と今の設定で実効値を反映する。拒否の後に古い経路を残さないためである。
  async rejectAccountUpdate(error) {
    await this.applyEffectiveRouting();
    throw error;
  }

  setRoute(key, value) {
    return this.enqueue(() => this.updateRoute(key, value));
  }

  async updateRoute(key, value) {
    // 定義を読み直して実効値まで反映してから判定する。段を出せるかの判定と実効値で同じ定義を使うためである。
    await this.refreshCurrent();
    if (this.routeAvailability()[key] !== true) {
      const error = new Error('Routing choices are unavailable');
      error.statusCode = 409;
      throw error;
    }
    const previous = { ...this.choice };
    const next = { ...previous, [key]: value };
    if (next[key] !== previous[key]) {
      try {
        await this.writer.write('routing-choice.json', next);
      } catch (error) {
        await this.restoreWrite('routing-choice.json', previous);
        throw error;
      }
    }
    this.choice = next;
    try {
      await this.applyEffectiveRouting();
    } catch (error) {
      this.choice = previous;
      await this.restoreWrite('routing-choice.json', previous);
      try {
        await this.applyEffectiveRouting();
      } catch (rollbackError) {
        await this.recordRollbackFailure(rollbackError);
      }
      throw error;
    }
    return this.routing.snapshot();
  }

  async restoreWrite(fileName, value) {
    try {
      await this.writer.write(fileName, value);
    } catch (error) {
      await this.recordRollbackFailure(error);
    }
  }

  async recordRollbackFailure(error) {
    try {
      await this.record?.(error?.code || 'unknown');
    } catch {}
  }
}

module.exports = {
  AccountRoutingState,
  bridgeHomeId,
  definitionStatus,
  emptyDisabled,
  normalizeAbsoluteId,
  normalizeDisabled,
  parseAccountsText,
  parseChoiceText,
  readBridgeDefinition,
};
