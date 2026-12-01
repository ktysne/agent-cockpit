const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startServer } = require('../src/server/server');
const { normalizeHomePath } = require('../src/server/identity');
const { jsonBody, request, uiHeaders } = require('./support/server');
const { temporaryDirectory } = require('./support/temp');

async function configuredServer(t, options = {}) {
  const temporary = temporaryDirectory(t, 'agent-cockpit-account-routing-', { deferCleanup: true });
  const userHome = path.join(temporary.directory, 'user');
  const homeDir = path.join(temporary.directory, 'cockpit');
  const claudeHome = path.join(userHome, '.claude');
  const codexHome = typeof options.codexHome === 'function'
    ? options.codexHome({ directory: temporary.directory, userHome })
    : options.codexHome || path.join(userHome, '.codex');
  await fs.mkdir(userHome, { recursive: true });
  await options.prepare?.({ userHome, homeDir, claudeHome, codexHome, directory: temporary.directory });
  const runtime = await startServer({
    homeDir,
    userHome,
    claudeHome,
    codexHome,
    environment: {},
    port: 0,
    readSourceCommit: async () => null,
    readSourceState: () => 'unknown',
    codexAgentScriptExists: async () => true,
    crossReviewToolExists: async () => true,
    ...options.serverOptions,
  });
  t.after(async () => {
    await runtime.close();
    await temporary.cleanup();
  });
  return { runtime, info: runtime.info, userHome, homeDir, claudeHome, codexHome };
}

function postJson(server, pathname, value, headers = uiHeaders(server.info, `http://127.0.0.1:${server.info.port}`)) {
  return request(server.info.port, {
    method: 'POST',
    path: pathname,
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(value),
  });
}

async function getState(server) {
  const response = await request(server.info.port, { path: '/api/state' });
  assert.equal(response.status, 200);
  return jsonBody(response);
}

test('アカウント一覧は認証ファイルのある .codex* と既定ホームだけを順序付きで返す', async t => {
  const server = await configuredServer(t, {
    codexHome: ({ directory }) => path.join(directory, 'selected-codex-home'),
    prepare: async ({ userHome, codexHome }) => {
      await fs.mkdir(path.join(userHome, '.codex-subagent'), { recursive: true });
      await fs.writeFile(path.join(userHome, '.codex-subagent', 'auth.json'), '{}');
      await fs.mkdir(path.join(userHome, '.codex-empty'), { recursive: true });
      await fs.mkdir(path.join(userHome, '.codex-zeta'), { recursive: true });
      await fs.writeFile(path.join(userHome, '.codex-zeta', 'config.toml'), '');
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
    },
  });
  const accounts = (await getState(server)).accounts;
  assert.deepEqual(accounts.map(account => [account.provider, account.path, account.detected]), [
    ['claude', '~/.claude', true],
    ['codex', normalizeHomePath(server.codexHome), true],
    ['codex', '~/.codex-subagent', true],
    ['codex', '~/.codex-zeta', true],
  ]);
  assert.equal(accounts[1].isDefault, true);
  assert.equal(accounts.some(account => account.path === '~/.codex-empty'), false);
});

test('壊れたアカウント設定は既定値になり、未検出の無効アカウントは有効化で消える', async t => {
  let staleId;
  const server = await configuredServer(t, {
    prepare: async ({ homeDir, userHome, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      staleId = normalizeHomePath(path.join(userHome, '.codex-old'));
      await fs.mkdir(homeDir, { recursive: true });
      await fs.writeFile(path.join(homeDir, 'accounts.json'), JSON.stringify({
        disabled: { claude: [], codex: [`${staleId}/`, staleId] },
      }));
    },
  });
  let accounts = (await getState(server)).accounts;
  const missing = accounts.find(account => account.id === staleId);
  assert.deepEqual([missing.detected, missing.enabled, missing.path], [false, false, '~/.codex-old']);

  const enabled = await postJson(server, '/api/accounts', { provider: 'codex', id: staleId, enabled: true });
  assert.equal(enabled.status, 200);
  assert.equal(jsonBody(enabled).accounts.some(account => account.id === staleId), false);
  const saved = JSON.parse(await fs.readFile(path.join(server.homeDir, 'accounts.json'), 'utf8'));
  assert.deepEqual(saved, { disabled: { claude: [], codex: [] } });

  await fs.writeFile(path.join(server.homeDir, 'accounts.json'), '{broken');
  accounts = (await getState(server)).accounts;
  assert.equal(accounts.find(account => account.provider === 'codex' && account.isDefault).enabled, true);
});

test('アカウント書き込みは秘密値と Origin を照合し、未検出ホームを無効化しない', async t => {
  const server = await configuredServer(t, {
    prepare: async ({ codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
    },
  });
  await getState(server);
  const account = { provider: 'codex', id: normalizeHomePath(path.join(server.userHome, '.codex')), enabled: false };
  assert.equal((await postJson(server, '/api/accounts', account, {})).status, 401);
  assert.equal((await postJson(server, '/api/accounts', account, uiHeaders(server.info, 'http://example.invalid'))).status, 403);
  const missing = await postJson(server, '/api/accounts', {
    provider: 'codex', id: normalizeHomePath(path.join(server.userHome, '.codex-missing')), enabled: false,
  });
  assert.equal(missing.status, 409);
  assert.equal(await fs.readFile(path.join(server.homeDir, 'accounts.json')).then(() => true, () => false), false);
});

test('実効経路はアカウントの再有効化で選択値へ戻る', async t => {
  const server = await configuredServer(t, {
    prepare: async ({ homeDir, userHome, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      await fs.mkdir(homeDir, { recursive: true });
      await fs.writeFile(path.join(homeDir, 'routing.json'), JSON.stringify({ agents: 'codex', review: 'claude' }));
      await fs.writeFile(path.join(homeDir, 'accounts.json'), JSON.stringify({
        disabled: { claude: [], codex: [normalizeHomePath(codexHome)] },
      }));
    },
  });
  const initial = await getState(server);
  assert.deepEqual(initial.routing, { agents: 'claude', review: 'claude' });
  assert.deepEqual(initial.routingAvailability, { agents: false, review: false });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(server.homeDir, 'routing-choice.json'), 'utf8')),
    { agents: 'codex', review: 'claude' });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(server.homeDir, 'routing.json'), 'utf8')),
    { agents: 'claude', review: 'claude' });
  const blockedRoute = await postJson(server, '/api/routing', { key: 'agents', value: 'claude' });
  assert.equal(blockedRoute.status, 409);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(server.homeDir, 'routing-choice.json'), 'utf8')),
    { agents: 'codex', review: 'claude' });

  const enabled = await postJson(server, '/api/accounts', {
    provider: 'codex', id: normalizeHomePath(server.codexHome), enabled: true,
  });
  assert.equal(enabled.status, 200);
  assert.deepEqual(jsonBody(enabled).routing, { agents: 'codex', review: 'claude' });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(server.homeDir, 'routing.json'), 'utf8')),
    { agents: 'codex', review: 'claude' });
});

test('再起動をまたいでも、保存した選択値を再有効化で復元する', async t => {
  const server = await configuredServer(t, {
    prepare: async ({ homeDir, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      await fs.mkdir(homeDir, { recursive: true });
      await fs.writeFile(path.join(homeDir, 'routing.json'), JSON.stringify({ agents: 'claude', review: 'claude' }));
      await fs.writeFile(path.join(homeDir, 'routing-choice.json'), JSON.stringify({ agents: 'codex', review: 'default' }));
      await fs.writeFile(path.join(homeDir, 'accounts.json'), JSON.stringify({
        disabled: { claude: [], codex: [normalizeHomePath(codexHome)] },
      }));
    },
  });
  assert.deepEqual((await getState(server)).routing, { agents: 'claude', review: 'claude' });

  const enabled = await postJson(server, '/api/accounts', {
    provider: 'codex', id: normalizeHomePath(server.codexHome), enabled: true,
  });
  assert.equal(enabled.status, 200);
  assert.deepEqual(jsonBody(enabled).routing, { agents: 'codex', review: 'default' });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(server.homeDir, 'routing.json'), 'utf8')),
    { agents: 'codex', review: 'default' });
});

test('実効値を書けなくても、状態の配信は続ける', async t => {
  const failing = { refresh: async () => { throw Object.assign(new Error('write failed'), { code: 'EACCES' }); },
    snapshot: () => [], routeAvailability: () => ({ agents: true, review: true }) };
  const server = await configuredServer(t, { serverOptions: { accountRouting: failing } });
  const state = await getState(server);
  assert.deepEqual(state.accounts, []);
});

test('複数アカウントの同時切り替えを両方保存する', async t => {
  const server = await configuredServer(t, {
    prepare: async ({ userHome, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      const secondaryHome = path.join(userHome, '.codex-secondary');
      await fs.mkdir(secondaryHome, { recursive: true });
      await fs.writeFile(path.join(secondaryHome, 'config.toml'), '');
    },
  });
  const state = await getState(server);
  const codexAccounts = state.accounts.filter(account => account.provider === 'codex');
  const responses = await Promise.all(codexAccounts.map(account => postJson(server, '/api/accounts', {
    provider: account.provider,
    id: account.id,
    enabled: false,
  })));
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  const saved = JSON.parse(await fs.readFile(path.join(server.homeDir, 'accounts.json'), 'utf8'));
  assert.deepEqual(saved.disabled.codex, codexAccounts.map(account => account.id).sort());
});

test('Claude が無効な段への経路変更は 409 で選択値を保つ', async t => {
  const server = await configuredServer(t, {
    prepare: async ({ homeDir, userHome, claudeHome, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      await fs.mkdir(homeDir, { recursive: true });
      await fs.writeFile(path.join(homeDir, 'routing.json'), JSON.stringify({ agents: 'default', review: 'default' }));
      await fs.writeFile(path.join(homeDir, 'accounts.json'), JSON.stringify({
        disabled: { claude: [normalizeHomePath(claudeHome)], codex: [] },
      }));
    },
  });
  const state = await getState(server);
  assert.equal(state.routingAvailability.agents, false);
  const result = await postJson(server, '/api/routing', { key: 'agents', value: 'claude' });
  assert.equal(result.status, 409);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(server.homeDir, 'routing-choice.json'), 'utf8')),
    { agents: 'default', review: 'default' });
});

test('段の定義が使う Codex ホームを無効にするとその段だけ Claude へ切り替える', async t => {
  const server = await configuredServer(t, {
    prepare: async ({ homeDir, userHome, claudeHome, codexHome }) => {
      const agentHome = path.join(userHome, '.codex-subagent');
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      await fs.mkdir(agentHome, { recursive: true });
      await fs.writeFile(path.join(agentHome, 'auth.json'), '{}');
      await fs.mkdir(path.join(claudeHome, 'gpt-agents'), { recursive: true });
      await fs.writeFile(path.join(claudeHome, 'gpt-agents', 'impl-hard.md'),
        '---\ncodex_home: ~/.codex-subagent\ncodex_model: model\n---\n');
      await fs.mkdir(homeDir, { recursive: true });
      await fs.writeFile(path.join(homeDir, 'routing.json'), JSON.stringify({ agents: 'codex', review: 'codex' }));
      await fs.writeFile(path.join(homeDir, 'accounts.json'), JSON.stringify({
        disabled: { claude: [], codex: [normalizeHomePath(agentHome)] },
      }));
    },
  });
  const state = await getState(server);
  assert.deepEqual(state.routing, { agents: 'claude', review: 'codex' });
  assert.equal(state.routingAvailability.agents, false);
  const account = state.accounts.find(item => item.path === '~/.codex-subagent');
  assert.deepEqual(account.bridge, [{ route: 'agents', state: 'enabled' }]);
});

test('不明な定義と未検出の定義ホームは利用可能とし、すべて停止した定義では段を隠す', async t => {
  const unknown = await configuredServer(t, {
    prepare: async ({ claudeHome, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      const definitions = path.join(claudeHome, 'gpt-agents');
      await fs.mkdir(definitions, { recursive: true });
      await fs.writeFile(path.join(definitions, 'impl-hard.md'), '---\ncodex_home: ~/not-detected\ncodex_model: model\n---\n');
      await fs.writeFile(path.join(definitions, 'impl-standard.md'), '---\ncodex_enabled: unexpected\ncodex_home: ~/.codex\ncodex_model: model\n---\n');
      await fs.writeFile(path.join(definitions, 'impl-light.md'), '定義本文だけ');
    },
  });
  const state = await getState(unknown);
  assert.equal(state.routingAvailability.agents, true);
  assert.equal(state.accounts.some(account => account.path === '~/.not-detected'), false);
  const codex = state.accounts.find(account => account.path === '~/.codex');
  assert.deepEqual(codex.bridge.find(item => item.route === 'agents'), { route: 'agents', state: 'enabled' });

  const stopped = await configuredServer(t, {
    prepare: async ({ homeDir, claudeHome, codexHome }) => {
      await fs.mkdir(codexHome, { recursive: true });
      await fs.writeFile(path.join(codexHome, 'auth.json'), '{}');
      const definitions = path.join(claudeHome, 'gpt-agents');
      await fs.mkdir(definitions, { recursive: true });
      for (const name of ['impl-hard', 'impl-standard', 'impl-light', 'codex-subagent']) {
        await fs.writeFile(path.join(definitions, `${name}.md`), '---\ncodex_enabled: false\ncodex_home: ~/.codex\n---\n');
      }
      await fs.mkdir(homeDir, { recursive: true });
      await fs.writeFile(path.join(homeDir, 'routing.json'), JSON.stringify({ agents: 'codex', review: 'default' }));
    },
  });
  const stoppedState = await getState(stopped);
  assert.equal(stoppedState.routingAvailability.agents, false);
  assert.equal(stoppedState.routing.agents, 'codex');
  assert.deepEqual(stoppedState.accounts.find(account => account.path === '~/.codex').bridge,
    [{ route: 'agents', state: 'stopped' }]);
});
