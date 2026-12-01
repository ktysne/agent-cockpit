const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { normalizeHomePath } = require('../src/server/identity');
const { bridgeHomeId, readBridgeDefinition } = require('../src/server/account-routing');
const { temporaryDirectory } = require('./support/temp');

const fixtures = path.join(__dirname, '../contracts/gpt-agent-definitions');

for (const name of fs.readdirSync(fixtures).filter(name => name.endsWith('.json')).sort()) {
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtures, name), 'utf8'));
  test(`GPT 側定義の読み取り契約: ${fixture.description}`, async t => {
    const { directory } = temporaryDirectory(t, 'agent-cockpit-gpt-definition-');
    const userHome = path.join(directory, 'user');
    const claudeHome = path.join(userHome, '.claude');
    const definitionPath = path.join(claudeHome, 'gpt-agents', 'impl-standard.md');
    await fsp.mkdir(path.dirname(definitionPath), { recursive: true });
    await fsp.writeFile(definitionPath, fixture.definition);

    const result = await readBridgeDefinition('impl-standard', { claudeHome, userHome, fileSystem: fsp });
    const { home_relative: homeRelative, ...expected } = fixture.expected;
    assert.deepEqual({ status: result.status, reason: result.reason, codex_home: result.codexHome }, expected);
    assert.equal(result.status === 'disabled', fixture.expected.status === 'disabled');
    assert.equal(['invalid', 'unreadable'].includes(result.status), ['invalid', 'unreadable'].includes(fixture.expected.status));
    assert.equal(result.homeId, homeRelative === null ? null : normalizeHomePath(path.join(userHome, homeRelative)));
  });
}

test('Git Bash のドライブ表記を Windows の絶対パスとして正規化する', () => {
  assert.equal(bridgeHomeId('/e/homes/.codex-x', 'C:\\Users\\u', 'win32'), 'e:/homes/.codex-x');
});
