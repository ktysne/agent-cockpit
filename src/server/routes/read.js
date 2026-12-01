const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { composeUiTemplate, readUiTemplateStamp } = require('../ui-template');
const { readSourceCommit } = require('../source-revision');
const { SECURITY_HEADERS, jsonResponse, textResponse, escapeHtmlAttribute } = require('../http-helpers');
const { APP_NAME } = require('../server-constants');
const { codexAgentScriptPaths } = require('../identity');

const STATE_CACHE_MAX_AGE_MS = 30_000;
const UI_VERSION_CHECK_INTERVAL_MS = 5_000;
const INTEGRATION_CHECK_INTERVAL_MS = 10_000;

function createReadRoutes(ctx) {
  const { state, away, routing, accountRouting, dev, claudeHome, userHome, pullRequestTracker, codexAgentScriptExists, crossReviewToolExists, webPath, perf } = ctx;
  let uiTemplate = ctx.uiTemplate || null;
  const templateVersion = content => crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
  let uiVersion = uiTemplate ? templateVersion(uiTemplate) : null;
  let templateReading = null;
  let installed = null;
  let staleBefore = null;
  let staleInstalled = null;
  function restartRequired() {
    if (!installed) { staleBefore = null; staleInstalled = null; return false; }
    const running = { ...ctx.getRuntime(), uiVersion };
    const required = ['version', 'commit', ...(dev ? [] : ['uiVersion'])].some(key =>
      installed[key] != null && running[key] != null && installed[key] !== running[key]);
    // 再起動待ちの間にさらに更新されたら、その間の点検の結果も古いので、配置済みの版が変わるたびに基準を進める。
    const installedKey = JSON.stringify([installed.version, installed.commit, installed.uiVersion]);
    if (!required) staleBefore = staleInstalled = null;
    else if (installedKey !== staleInstalled) {
      staleBefore = new Date(nowMs()).toISOString();
      staleInstalled = installedKey;
    }
    return required;
  }
  const bootId = crypto.randomUUID();
  let generation = 0;
  let cachedState = null;
  const nowMs = ctx.stateCacheNow || Date.now;

  function externalCache(load, ttlMs) {
    let value;
    let expiresAt = 0;
    let version;
    let pending = null;
    // 確認中に版が進んでも待ち直さない。進んだ版は指紋に入るので、次の取得で確認し直す。
    return async () => {
      if (pending) return pending;
      if (nowMs() < expiresAt && version === state.version) return value;
      const startedVersion = state.version;
      pending = (async () => {
        value = await load();
        version = startedVersion;
        expiresAt = nowMs() + ttlMs;
        return value;
      })().finally(() => { pending = null; });
      return pending;
    };
  }

  let diskUiStamp = null;
  let cachedDiskUiVersion = null;
  // 画面のファイルは大きいので、更新時刻か大きさが変わったときだけ読み直す。
  async function readDiskUiVersion() {
    try {
      const stamp = await readUiTemplateStamp(webPath, diskUiStamp);
      if (stamp.stamp !== diskUiStamp?.stamp) {
        cachedDiskUiVersion = templateVersion(await composeUiTemplate(webPath));
        diskUiStamp = stamp;
      }
      return cachedDiskUiVersion;
    } catch {
      diskUiStamp = null;
      return null;
    }
  }

  const checkInstalled = externalCache(async () => {
    const sourceRoot = ctx.sourceRoot || path.join(__dirname, '../../..');
    const [diskUiVersion, version, commit] = await Promise.all([
      readDiskUiVersion(),
      fs.readFile(path.join(sourceRoot, 'package.json'), 'utf8').then(content => {
        const value = JSON.parse(content).version;
        return typeof value === 'string' ? value : null;
      }).catch(() => null),
      readSourceCommit(sourceRoot),
    ]);
    installed = { version, commit, uiVersion: diskUiVersion };
    if (dev && diskUiVersion != null) uiVersion = diskUiVersion;
    return installed;
  }, UI_VERSION_CHECK_INTERVAL_MS);
  let integrations = { codexAgent: false, crossReview: false };
  const missingCwdResults = new Map();
  const checkIntegrations = externalCache(async () => {
    let codexAgent = false;
    for (const scriptPath of codexAgentScriptPaths(claudeHome, userHome)) {
      if (await codexAgentScriptExists(scriptPath) === true) {
        codexAgent = true;
        break;
      }
    }
    let crossReview = false;
    const knownCwds = new Set(state.knownCwds());
    for (const cwd of missingCwdResults.keys()) {
      if (!knownCwds.has(cwd)) missingCwdResults.delete(cwd);
    }
    for (const cwd of knownCwds) {
      if (await crossReviewToolExists(cwd, fs, missingCwdResults, nowMs()) === true) {
        crossReview = true;
        break;
      }
    }
    integrations = { codexAgent, crossReview };
    // 実効値の書き込みに失敗しても、状態の配信は止めない。次の確認で計算し直す。
    await accountRouting.refresh().catch((error) => {
      void ctx.diagnostics?.record('warn', 'server', 'accounts.refresh.failed', { code: error?.code || 'unknown' });
    });
    return integrations;
  }, INTEGRATION_CHECK_INTERVAL_MS);

  ctx.doctorSnapshot = () => {
    restartRequired();
    return ctx.doctorChecker?.snapshot(staleBefore) || null;
  };

  function fingerprint() {
    return JSON.stringify([state.version, pullRequestTracker?.inFlightSignature?.() || '',
      away.snapshot(), routing.snapshot(), accountRouting.snapshot(), accountRouting.routeAvailability(), state.persistenceStatus?.(), ctx.updateChecker?.snapshot() || null, ctx.doctorSnapshot(), uiVersion, installed, restartRequired(), ctx.restartAvailable(), integrations, ctx.getSourceState()]);
  }

  function generateState(now) {
    const deadline = { at: Infinity, propose(ms) { if (ms > now) this.at = Math.min(this.at, ms); } };
    const snapshot = state.snapshot();
    if (snapshot.sessions.some(session => session.worktree)) deadline.propose(now + 5000);
    const pullRequests = pullRequestTracker?.snapshot(deadline) || [];
    const awayState = away.snapshot(deadline);
    const sinceSeen = state.snapshotSinceSeen(snapshot.sessions, pullRequests, now, awayState.periods, deadline);
    // 既読の初期化が版を進めるため、本文と指紋の版は生成後に確定する。
    snapshot.version = state.version;
    snapshot.generatedAt = state.generatedAt;
    const sessions = snapshot.sessions.map((session) => {
      const seenAt = session.product && sinceSeen.seenAtByProduct[session.product.key];
      const seenMilliseconds = Date.parse(seenAt || '');
      return {
        ...session,
        decisions: session.decisions.map((decision) => ({
          ...decision,
          isNew: Number.isFinite(seenMilliseconds) && Date.parse(decision.createdAt) > seenMilliseconds,
        })),
      };
    });
    return { body: JSON.stringify({ ...snapshot, sessions, pullRequests, sinceSeen: sinceSeen.sinceSeen,
      runtime: { version: ctx.getRuntime().version, commit: ctx.getRuntime().commit,
        sourceState: ctx.getSourceState(), startedAt: ctx.getRuntime().startedAt },
      away: awayState, persistence: state.persistenceStatus?.(), update: ctx.updateChecker?.snapshot() || null, doctor: ctx.doctorSnapshot(), appVersion: ctx.appVersion,
      routing: routing.snapshot(), routingAvailability: accountRouting.routeAvailability(), accounts: accountRouting.snapshot(),
      integrations, uiVersion, installed, restartRequired: restartRequired(), restartAvailable: ctx.restartAvailable() }), fingerprint: fingerprint(),
      expiresAt: Math.min(deadline.at, now + STATE_CACHE_MAX_AGE_MS) };
  }

  function handleHealth({ response }) {
    jsonResponse(response, 200, { app: APP_NAME, ...ctx.getRuntime(), sourceState: ctx.getSourceState() });
  }

  async function handleState({ request, response }) {
    await Promise.all([checkInstalled(), checkIntegrations()]);
    await away.prune?.([...state.seenAtByProduct.values()], nowMs());
    const now = nowMs();
    let reusable = cachedState && cachedState.fingerprint === fingerprint() && now < cachedState.expiresAt;
    let generated;
    if (reusable && process.env.AGENT_COCKPIT_VERIFY_STATE_CACHE === '1') {
      generated = generateState(now);
      if (generated.body !== cachedState.body) {
        void ctx.diagnostics?.record('warn', 'server', 'state.cache.mismatch', {
          etag: cachedState.etag, version: state.version,
        });
        reusable = false;
      }
    }
    if (reusable) perf?.count('stateCacheHit');
    else cachedState = { ...(generated || generateState(now)), etag: `"${bootId}-${++generation}"` };
    const unchanged = request.headers['if-none-match'] === cachedState.etag;
    response.writeHead(unchanged ? 304 : 200, {
      ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', etag: cachedState.etag,
    });
    response.end(unchanged ? undefined : cachedState.body);
  }

  function handleTrayState({ response }) {
    const snapshot = state.snapshot();
    const permissionKeys = [];
    const decisionKeys = [];
    for (const session of snapshot.sessions) {
      for (const wait of session.permissionWaits) {
        if (wait.phase !== 'prompted') continue;
        permissionKeys.push(`${session.session_id}|${wait.agent_id}|${wait.startedAt}`);
      }
      for (const decision of session.decisions) {
        const hasEffectiveAnswer = decision.answer?.sentAt && !decision.answer.ignoredAt;
        if (decision.state === 'waiting' && !decision.hidden && !hasEffectiveAnswer) {
          decisionKeys.push(`${session.session_id}|${decision.id}`);
        }
      }
    }
    jsonResponse(response, 200, {
      permissionKeys,
      decisionKeys,
      awayEnabled: away.snapshot().enabled === true,
    });
  }

  function handleContext({ response, params }) {
    jsonResponse(response, 200, {
      ...away.snapshot(), ...state.planSummary(params[1]), importAppTasks: state.getDisplayPreferences().importAppTasks,
      delegated: state.isDelegatedCodexThread(params[1]),
    });
  }

  function handleDevFields({ response }) {
    if (!dev) {
      textResponse(response, 404, 'Not Found');
      return;
    }
    jsonResponse(response, 200, state.devFields());
  }

  async function handleIndex({ request, response, info }) {
    try {
      let content;
      if (dev) {
        content = await composeUiTemplate(webPath);
        uiVersion = templateVersion(content);
      } else {
        if (!uiTemplate) {
          templateReading ||= composeUiTemplate(webPath).then(bytes => {
            uiTemplate = bytes;
            uiVersion = templateVersion(bytes);
          }).finally(() => { templateReading = null; });
          await templateReading;
        }
        content = uiTemplate;
      }
      const template = content.toString('utf8');
      const html = template.replace(
        '<meta name="cockpit-secret" content="">',
        `<meta name="cockpit-secret" content="${escapeHtmlAttribute(info.uiSecret)}">`,
      ).replace(
        '<meta name="cockpit-ui-version" content="">',
        `<meta name="cockpit-ui-version" content="${uiVersion}">`,
      );
      textResponse(response, 200, html, 'text/html; charset=utf-8');
    } catch (error) {
      request?.setDiagnosticError?.(error);
      textResponse(response, 500, 'Dashboard unavailable');
    }
  }

  const measuredHandleState = perf ? (request) => perf.measureAsync('state', () => handleState(request)) : handleState;
  return { restartRequired, handleHealth, handleState: measuredHandleState, handleTrayState, handleContext, handleDevFields, handleIndex };
}

module.exports = { createReadRoutes };
