'use strict';

// Diagnostic: every holon id a native preview proposed, so a missing replica can be compared with the others.
const previewIds = new Set();
const importWarnings = [];
const { captureAndAudit, auditResult } = require('./sandbox-visual-review.cjs');

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const developmentOrigin = 'https://dev.api.web4.oasisomniverse.one';
const forwardedHeaders = ['accept', 'authorization', 'content-type', 'cookie', 'idempotency-key', 'origin'];

async function serveSandbox({ tls, api, siteRoot, html, onApiRequest }) {
  let origin;
  const server = https.createServer(tls, async (request, response) => {
    try {
      const url = new URL(request.url, origin);
      assert.equal(url.origin, origin);
      if (url.pathname.startsWith('/api/')) {
        const clientDisconnect = new AbortController();
        response.once('close', () => {
          if (!response.writableFinished) clientDisconnect.abort();
        });
        const headers = new Headers();
        for (const name of forwardedHeaders) {
          if (typeof request.headers[name] === 'string') headers.set(name, request.headers[name]);
        }
        headers.set('x-forwarded-proto', 'https');
        const method = request.method;
        onApiRequest?.(method, url.pathname);
        // A focused real-model draft has a longer browser deadline than an ordinary WEB4 request.
        const ceiling = url.pathname === '/api/data/query-cql/ask' ? 185000 : 125000;
        const signal = AbortSignal.any([AbortSignal.timeout(ceiling), clientDisconnect.signal]);
        const options = { method, headers, redirect: 'manual', signal };
        if (method !== 'GET' && method !== 'HEAD') {
          options.body = Readable.toWeb(request);
          options.duplex = 'half';
        }
        const upstream = await fetch(new URL(url.pathname + url.search, api), options);
        assert.ok(upstream.status < 300 || upstream.status >= 400, 'Owned API must not redirect');
        response.statusCode = upstream.status;
        for (const name of ['content-type', 'x-oasis-operation-id', 'x-oasis-cql-path']) {
          if (upstream.headers.has(name)) response.setHeader(name, upstream.headers.get(name));
        }
        const cookies = upstream.headers.getSetCookie();
        if (cookies.length) response.setHeader('set-cookie', cookies);
        if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), response);
        else response.end();
        return;
      }
      if (url.pathname === '/web4-sandbox.html') {
        response.setHeader('content-type', 'text/html; charset=utf-8');
        response.end(html.replaceAll(developmentOrigin, origin));
        return;
      }
      if (/^\/[a-zA-Z0-9_-]+\.js$/.test(url.pathname)) {
        const file = await fs.realpath(path.join(siteRoot, url.pathname.slice(1)));
        assert.equal(path.dirname(file), siteRoot);
        response.setHeader('content-type', 'application/javascript; charset=utf-8');
        response.end(await fs.readFile(file));
        return;
      }
      if (url.pathname === '/index.html') {
        response.setHeader('content-type', 'text/html; charset=utf-8');
        response.end(await fs.readFile(path.join(siteRoot, 'index.html')));
        return;
      }
      response.writeHead(404).end();
    } catch {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'https://127.0.0.1:' + server.address().port;
  return { server, origin };
}

async function run(tls) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  const api = new URL(process.env.OASIS_STARTUP_API_URL);
  assert.equal(api.protocol, 'http:');
  assert.equal(api.hostname, '127.0.0.1');
  assert.ok(api.port);
  assert.equal(api.href, api.origin + '/');
  const siteRoot = await fs.realpath(process.env.OASIS_SANDBOX_SITE_ROOT);
  const runtime = await fs.realpath(process.env.OASIS_PROFILE_BROWSER_RUNTIME);
  const playwright = require(path.join(runtime, 'node_modules/playwright-core'));
  const matrix = process.env.OASIS_SANDBOX_UI_MATRIX === 'true';
  const visualReview = matrix && process.env.OASIS_SANDBOX_FUNCTIONAL_ONLY !== 'true';
  const engine = process.env.OASIS_SANDBOX_UI_ENGINE || 'chromium';
  const size = process.env.OASIS_SANDBOX_UI_SIZE || 'desktop';
  const profiles = {
    desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, hasTouch: false, isMobile: false },
    ipad: playwright.devices['iPad (gen 7)'],
    pixel7: playwright.devices['Pixel 7']
  };
  assert.ok(['chromium', 'firefox', 'webkit'].includes(engine) && Object.hasOwn(profiles, size));
  const visualFailures = [];
  const pageErrors = [];
  const screenshots = process.env.OASIS_SANDBOX_UI_SCREENSHOTS;
  if (matrix) {
    assert.ok(path.isAbsolute(screenshots), 'Use an owned screenshot directory');
    await fs.mkdir(screenshots, { recursive: true });
  }
  const html = await fs.readFile(path.join(siteRoot, 'web4-sandbox.html'), 'utf8');
  if (visualReview) {
    const spacing = [...html.matchAll(/--space-(\d+)\s*:\s*([^;]+);/g)]
      .map(([, token, length]) => [Number(token), length.trim()])
      .sort(([left], [right]) => left - right);
    assert.deepEqual(spacing, [4, 8, 12, 16, 24, 32, 48].map(size => [size, size + 'px']),
      'Define the WEB4 spacing scale exactly once');
    const declarations = html.match(/\b(?:(?:margin|padding)(?:-[a-z-]+)?|(?:row-|column-)?gap)\s*:[^;}"'\n]*/gi) || [];
    const rawLengths = declarations.filter(declaration =>
      /(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|ch|ex|vw|vh|vmin|vmax|svw|svh|lvw|lvh|dvw|dvh|cm|mm|in|pt|pc|%)(?![\w-])/i.test(declaration));
    assert.deepEqual(rawLengths, [], 'Use shared tokens for sandbox padding, margins and gaps');
  }
  assert.ok(html.includes("const SANDBOX = '" + developmentOrigin + "';"));
  const publicProfiles = JSON.parse(process.env.OASIS_SANDBOX_BROWSER_PUBLIC_PROFILES || '[]');
  assert.ok(Array.isArray(publicProfiles));
  assert.ok(publicProfiles.every(({ provider, metadataKey, keys }) =>
    typeof provider === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}OASIS$/.test(provider)
    && Array.isArray(keys) && new Set(keys).size === 3 && keys.length === 3
    && (metadataKey === null
      ? keys.every(key => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key))
      : typeof metadataKey === 'string' && /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(metadataKey))));
  assert.equal(new Set(publicProfiles.map(row => row.provider)).size, publicProfiles.length);
  if (process.env.OASIS_SANDBOX_BROWSER_NATIVE_SQL === 'true')
    assert.ok(publicProfiles.length > 0, 'Native SQL requires at least one owned provider profile');

  const urbitState = process.env.OASIS_SANDBOX_URBIT_BROWSER_STATE;
  const coreStores = process.env.OASIS_SANDBOX_BROWSER_CORE_STORES === 'true';
  const queryOnly = process.env.OASIS_SANDBOX_BROWSER_QUERY_ONLY === 'true';
  if (queryOnly) assert.equal(coreStores, true);
  const visibleRouting = coreStores && !queryOnly && process.env.OASIS_SANDBOX_BROWSER_BALANCING === 'true';
  const routesPreparedCopy = process.env.OASIS_SANDBOX_BROWSER_PREPARED_ROUTING === 'true';
  if (routesPreparedCopy) assert.ok(publicProfiles.length > 0 && !coreStores, 'Prepared routing requires an owned native example');
  assert.ok(!urbitState || !publicProfiles.length, 'Run the private Urbit browser separately');
  assert.ok(!coreStores || (!urbitState && !publicProfiles.length), 'Run the core stores separately');
  let origin;
  const expectedPosts = {
    '/api/sandbox/session': 2,
    '/api/data/save-holon': 1 + 7 * Number(matrix) + 2 * (publicProfiles.length + Number(Boolean(urbitState)) + Number(coreStores)) + Number(visibleRouting),
    '/api/avatar/revoke-token': 2 + Number(matrix)
  };
  const observedPosts = Object.fromEntries(Object.keys(expectedPosts).map(route => [route, 0]));
  const { server, origin: servedOrigin } = await serveSandbox({ tls, api, siteRoot, html,
    onApiRequest(method, route) {
      if (method === 'POST' && Object.hasOwn(expectedPosts, route)) {
        observedPosts[route]++;
        assert.ok(observedPosts[route] <= expectedPosts[route], 'Unexpected repeat of an owned sandbox write');
      }
    } });
  origin = servedOrigin;
  const title = 'Owned CQL ' + randomUUID();
  let browser;
  try {
    browser = await playwright[engine].launch(matrix ? { headless: true } : { channel: 'chrome', headless: true });
    async function session(review = false) {
      const { viewport, deviceScaleFactor, hasTouch, isMobile } = profiles[size];
      const viewportOptions = { viewport, deviceScaleFactor, hasTouch, isMobile: engine !== 'firefox' && isMobile };
      const context = await browser.newContext({ serviceWorkers: 'block', ignoreHTTPSErrors: true,
        ...(matrix ? viewportOptions : {}) });
      await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', error => {
        const location = error.stack?.match(/(?:[a-z0-9_-]+\.(?:js|html))(?:\?[^\s:)]*)?:\d+:\d+/i)?.[0];
        pageErrors.push((review ? 'owner' : 'visitor') + ' ' + error.name + (location ? ' at ' + location : ''));
      });
      const directFailover = matrix && review;
      await page.goto(origin + '/web4-sandbox.html' + (directFailover ? '#panel-failover' : ''));
      assert.deepEqual(pageErrors, [], 'The sandbox failed to initialize');
      if (directFailover) {
        await page.locator('#panel-failover').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#tab-failover').getAttribute('aria-selected'), 'true');
        assert.ok(await page.locator('#fo-offline').isDisabled());
        await page.getByRole('tab', { name: 'HyperDrive Live' }).click();
        await page.locator('#panel-hyperdrive').waitFor({ state: 'visible' });
      }
      if (matrix && review) {
        const authUrl = origin + '/api/avatar/authenticate';
        const account = page.locator('#auth-user');
        const password = page.locator('#auth-pass');
        const signIn = page.locator('#auth-btn');
        await account.fill('unregistered-matrix-' + randomUUID());
        await password.fill(randomUUID());
        let releaseSignIn;
        const pending = new Promise(resolve => { releaseSignIn = resolve; });
        await page.route(authUrl, async route => { await pending; await route.continue(); }, { times: 1 });
        const rejected = page.waitForResponse(reply => reply.url() === authUrl && reply.request().method() === 'POST');
        try {
          await password.press('Enter');
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), /Signing in/);
          assert.ok(await signIn.isDisabled(), 'Sign-in must remain disabled while the server checks the credentials');
        } finally { releaseSignIn(); }
        const reply = await rejected;
        assert.ok(reply.status() < 500, 'WEB4 must reject invalid credentials without an internal error');
        const invalid = await reply.json();
        assert.ok(!reply.ok() || invalid?.result?.isError === true || invalid?.isError === true,
          'The unregistered test username must be rejected by WEB4: ' + reply.status() + ' ' + JSON.stringify(invalid).slice(0, 900));
        await page.locator('#auth-note.err').filter({ hasText: 'Sign-in failed' }).waitFor();
        await page.locator('#sandbox-retry').waitFor({ state: 'visible' });
        assert.equal(await password.inputValue(), '');
        assert.equal(await page.locator('#signout-btn').isVisible(), false);
        assert.ok(!(await context.cookies()).some(cookie => cookie.name === 'refreshToken'));
        await account.clear();

        const apiRoot = await fs.realpath(process.env.OASIS_SANDBOX_API_SOURCE_ROOT);
        const { createOwnedAvatar, readOwnedVerificationToken } = require(
          path.join(apiRoot, 'Scripts/TestHosts/Fixtures/startup-authentication.cjs'));
        const ownedLogin = await createOwnedAvatar(api.href,
          username => readOwnedVerificationToken(process.env.OASIS_SANDBOX_LOGIN_DB, username));
        await account.fill(ownedLogin.username);
        await password.fill(ownedLogin.password);
        const accepted = page.waitForResponse(reply => reply.url() === authUrl && reply.request().method() === 'POST');
        await signIn.click();
        const authentication = await accepted;
        assert.equal(authentication.status(), 200, 'The verified test avatar must sign in through WEB4');
        const signedIn = (await authentication.json()).result;
        assert.equal((signedIn.result ?? signedIn).id, ownedLogin.avatar.id);
        const signOut = page.locator('#signout-btn');
        await signOut.waitFor({ state: 'visible' });
        await signOut.click();
        await signOut.waitFor({ state: 'hidden' });
        assert.ok(!(await context.cookies()).some(cookie => cookie.name === 'refreshToken'));
      }
      const issued = page.waitForResponse(response => response.url() === origin + '/api/sandbox/session'
        && response.request().method() === 'POST');
      const button = page.locator('#demo-btn');
      const retry = page.locator('#sandbox-retry');
      let release;
      if (matrix && review) {
        // Drop one browser request before it reaches WEB4. Retry must issue a real session.
        await page.route(origin + '/api/sandbox/session', route => route.abort('failed'), { times: 1 });
        await button.click();
        await retry.waitFor({ state: 'visible' });
        await page.locator('#auth-note.err').filter({ hasText: 'Could not start a demo session' }).waitFor();
        assert.equal(await page.locator('#sandbox-wait progress').isVisible(), false);
        assert.ok(await button.isEnabled(), 'Demo account control must recover after a transport failure');
        assert.ok(!(await context.cookies()).some(cookie => cookie.name === 'refreshToken'));
        const pending = new Promise(resolve => { release = resolve; });
        await page.route(origin + '/api/sandbox/session', async route => {
          await pending;
          await route.continue();
        }, { times: 1 });
      }
      try {
        if (release) {
          const accepted = page.waitForEvent('dialog').then(async dialog => {
            const message = dialog.message();
            await dialog.accept();
            assert.match(message, /previous request may have completed/i);
          });
          await retry.click();
          await accepted;
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), /demo avatar/i);
          assert.ok(await button.isDisabled(), 'Demo account control must be disabled while waiting');
          assert.equal(await retry.isVisible(), false);
          await page.locator('#sandbox-wait-time').filter({ hasText: /^[1-9][0-9]* s$/ }).waitFor();
        } else {
          await button.click();
        }
      } finally { release?.(); }
      const reply = await issued;
      assert.equal(reply.status(), 200, 'Owned demo session was not issued');
      const { isError, result, metaData } = await reply.json();
      assert.equal(isError, false, 'Owned demo session reported an error');
      assert.match(result.id, /^[0-9a-f-]{36}$/i);
      assert.ok((await context.cookies()).some(cookie => cookie.name === 'refreshToken' && cookie.secure && cookie.httpOnly));
      await page.locator('#signout-btn').waitFor({ state: 'visible' });
      if (matrix) {
        const issued = metaData?.sandboxRoutingProviders;
        assert.equal(typeof issued, 'string', 'WEB4 did not issue an explicit routing roster');
        const providers = issued ? issued.split(',').map(name => name.trim()) : [];
        assert.ok(providers.every(name => /^[A-Za-z][A-Za-z0-9]*$/.test(name)));
        assert.equal(new Set(providers).size, providers.length, 'WEB4 issued duplicate routing targets');
        assert.deepEqual(await page.locator('#fo-provider option').allTextContents(), providers,
          'The browser must display exactly the routing targets issued to this session');
      }
      if (matrix && review) {
        const refresh = page.locator('#refresh-btn');
        await page.waitForFunction(() => !document.querySelector('#refresh-btn').disabled);
        const statusUrl = origin + '/api/hyperdrive/status';
        let finishStatus;
        const heldStatus = new Promise(resolve => { finishStatus = resolve; });
        await page.route(statusUrl, async route => { await heldStatus; await route.continue(); }, { times: 1 });
        const refreshReplies = Promise.all(['status', 'metrics', 'connections', 'best-provider'].map(async path => {
          const reply = await page.waitForResponse(response => response.url() === origin + '/api/hyperdrive/' + path,
            { timeout: 125000 });
          assert.ok(reply.ok(), 'WEB4 HyperDrive ' + path + ' request failed');
          const payload = await reply.json();
          assert.ok(!payload.isError, 'WEB4 HyperDrive ' + path + ' returned an error');
          return payload.result;
        }));
        try {
          await refresh.click();
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), /HyperDrive status/);
          assert.ok(await refresh.isDisabled(), 'HyperDrive Refresh must be disabled while loading');
        } finally { finishStatus(); }
        const [status, metrics, connections, best] = await refreshReplies;
        await page.locator('#hd-note.ok').waitFor({ state: 'visible' });
        await page.waitForFunction(() => !document.querySelector('#refresh-btn').disabled);
        assert.deepEqual(await page.locator('#hd-stats .v').allTextContents(), [
          String(status.mode), status.isEnabled ? 'ON' : 'OFF', status.autoFailoverEnabled ? 'ON' : 'OFF',
          status.autoReplicationEnabled ? 'ON' : 'OFF', status.autoLoadBalancingEnabled ? 'ON' : 'OFF',
          String(status.defaultStrategy), status.activeProviders + ' / ' + status.totalProviders,
          status.effectiveConfigurationSource || '—'
        ]);
        assert.equal(await page.locator('#best-note').textContent(), best ? 'Current best provider: ' + best + '.' : '');
        const providerLists = page.locator('#hd-lists > div');
        for (const [index, providers] of [
          status.failoverProviders, status.replicationProviders, status.loadBalancingProviders, status.enabledProviders
        ].entries()) {
          assert.deepEqual(await providerLists.nth(index).locator('.chip').allTextContents(), providers || []);
        }
        const diagnostics = page.locator('#hd-diag').locator(':scope > *');
        for (const [index, [label, data]] of [
          ['Last provider selection', status.lastProviderSelection],
          ['Last failover', status.lastFailover],
          ['Last replication', status.lastReplication]
        ].entries()) {
          const diagnostic = diagnostics.nth(index);
          if (!data) {
            assert.equal(await diagnostic.textContent(), label + ': none recorded yet.');
            continue;
          }
          const summary = diagnostic.locator('summary');
          assert.equal(await summary.textContent(), label);
          assert.equal(await diagnostic.evaluate(element => element.open), false);
          await summary.click();
          const details = diagnostic.locator('pre');
          await details.waitFor({ state: 'visible' });
          assert.deepEqual(JSON.parse(await details.textContent()), data);
          await summary.click();
          await details.waitFor({ state: 'hidden' });
        }
        const metricRows = Object.entries(metrics || {});
        const rows = page.locator('#hd-metrics tbody tr');
        assert.equal(await rows.count(), metricRows.length);
        for (const [index, [provider, metric]] of metricRows.entries()) {
          const cells = await rows.nth(index).locator('td').allTextContents();
          assert.equal(cells[0], provider === best ? provider + ' · BEST' : provider);
          assert.equal(cells[5], String(connections?.[provider] ?? metric.activeConnections ?? '—'));
        }
        if (!metricRows.length)
          assert.match(await page.locator('#hd-metrics').innerText(), /No provider metrics recorded yet/);
        const autoRefresh = page.locator('#auto');
        let releaseAutomatic;
        const heldAutomatic = new Promise(resolve => { releaseAutomatic = resolve; });
        let automaticRequests = 0;
        let idleFaultRequests = 0;
        const countFaults = request => {
          if (new URL(request.url()).pathname === '/api/sandbox/faults') idleFaultRequests++;
        };
        page.on('request', countFaults);
        await page.route(statusUrl, async route => {
          automaticRequests++;
          await heldAutomatic;
          await route.continue();
        });
        const automaticReply = page.waitForResponse(response => response.url() === statusUrl, { timeout: 135000 });
        try {
          try {
            await autoRefresh.check();
            await page.locator('#sandbox-wait progress').waitFor({ state: 'visible', timeout: 15000 });
            assert.match(await page.locator('#sandbox-wait-message').innerText(), /HyperDrive status/);
            assert.ok(await refresh.isDisabled(), 'Auto-refresh must disable the manual action while loading');
            await autoRefresh.uncheck();
          } finally { releaseAutomatic(); }
          assert.ok((await automaticReply).ok(), 'Automatic HyperDrive status request failed');
          await page.locator('#hd-note.ok').waitFor({ state: 'visible' });
          await delay(10500);
          assert.equal(automaticRequests, 1, 'Unchecking auto-refresh must stop further status requests');
          assert.equal(idleFaultRequests, 0, 'Leaving another screen open must not poll routing faults');
        } finally {
          page.off('request', countFaults);
          await page.unroute(statusUrl);
        }
        await page.route(statusUrl, route => route.abort('failed'), { times: 1 });
        await autoRefresh.check();
        await retry.waitFor({ state: 'visible', timeout: 135000 });
        assert.equal(await autoRefresh.isChecked(), false, 'A failed automatic refresh must pause the timer');
        await page.locator('#hd-note.err').filter({ hasText: 'Could not load status' }).waitFor();
        const retryStatus = page.waitForResponse(response => response.url() === statusUrl, { timeout: 125000 });
        await retry.click();
        assert.ok((await retryStatus).ok(), 'HyperDrive Retry must reach WEB4');
        await page.locator('#hd-note.ok').waitFor({ state: 'visible' });
        await page.locator('#hyperdrive-refresh-time').waitFor({ state: 'visible' });
        await retry.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !document.querySelector('#refresh-btn').disabled);
        assert.equal(await autoRefresh.isChecked(), false, 'Manual retry must leave automatic refresh off');
        const first = page.getByRole('tab', { name: 'HyperDrive Live' });
        await first.focus();
        for (const [key, target] of [['ArrowLeft', 'ask'], ['Home', 'hyperdrive'], ['ArrowRight', 'cql'], ['End', 'ask']]) {
          await page.keyboard.press(key);
          const selected = page.locator('#tab-' + target);
          assert.equal(await selected.getAttribute('aria-selected'), 'true');
          assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-' + target);
          await page.locator('#panel-' + target).waitFor({ state: 'visible' });
        }
        await page.keyboard.press('Home');
        const screens = ['hyperdrive', 'cql', 'failover', 'import', 'cosmic', 'ask'];
        assert.deepEqual((await page.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.dataset.tab))).sort(), [...screens].sort());
        for (const name of screens) {
          await page.locator('[data-tab="' + name + '"]').click();
          await page.locator('#panel-' + name).waitFor({ state: 'visible' });
          if (visualReview) await captureAndAudit(page, name, screenshots, visualFailures);
        }
        await page.locator('[data-tab="hyperdrive"]').click();
      }
      return { context, page, avatarId: result.id };
    }
    const replicaProviders = ['Neo4jOASIS', 'SQLLiteDBOASIS'];
    const allProviders = ['MongoDBOASIS', ...replicaProviders];
    function cqlFailure(endpoint, status, code) {
      const safeCode = typeof code === 'string' && /^[A-Z0-9_]{3,80}$/.test(code) ? code : null;
      const error = new Error('Owned CQL ' + endpoint + ' returned HTTP ' + status + (safeCode ? ' ' + safeCode : ''));
      error.cqlFailure = { status, code: safeCode };
      return error;
    }
    async function queryRows(page, endpoint, trigger = '#cql-run', retryTransport = false) {
      let originalRequest;
      if (retryTransport) {
        let releaseCancellation;
        const held = new Promise(resolve => { releaseCancellation = resolve; });
        await page.route(origin + endpoint, async route => {
          await held;
          await route.abort();
        }, { times: 1 });
        const cancelled = page.locator('#cql-note').filter({ hasText: 'Request cancelled' });
        try {
          await page.locator(trigger).click();
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), /Executing the CQL query on WEB4/);
          for (const control of [trigger, '#cql-provider', '#cql-preset', '#cql-refresh']) {
            assert.ok(await page.locator(control).isDisabled(), control + ' must be disabled during execution');
          }
          await page.locator('#cql-cancel').click();
          await cancelled.waitFor({ state: 'visible' });
          assert.ok(await page.locator('#cql-cancel').isDisabled());
          assert.equal(await page.locator('#cql-results > *').count(), 0);
          assert.equal(await page.locator(trigger).isEnabled(), true, 'A cancelled query must allow a new run');
        } finally {
          releaseCancellation();
        }
        const editor = page.locator('#cql-request');
        const originalText = await editor.inputValue();
        await page.route(origin + endpoint, route => route.abort('failed'), { times: 1 });
        await page.locator(trigger).click();
        await page.locator('#sandbox-retry').waitFor({ state: 'visible' });
        let replayed = false;
        const detectReplay = request => {
          if (request.url() === origin + endpoint && request.method() === 'POST') replayed = true;
        };
        page.on('request', detectReplay);
        try {
          await editor.fill(originalText + ' ');
          await page.locator('#sandbox-retry').click();
          await page.locator('#cql-note').filter({ hasText: 'The query or session changed' }).waitFor();
          assert.equal(replayed, false, 'Retry must not replay a request after the editor changes');
        } finally {
          page.off('request', detectReplay);
          await editor.fill(originalText);
        }
        await page.route(origin + endpoint, route => {
          originalRequest = route.request();
          return route.abort('failed');
        }, { times: 1 });
        await page.locator(trigger).click();
        await page.locator('#sandbox-retry').waitFor({ state: 'visible' });
        assert.ok(originalRequest, 'The query did not attempt to reach WEB4');
      }
      const query = page.waitForResponse(response => response.url() === origin + endpoint
        && response.request().method() === 'POST', { timeout: 125000 });
      await page.locator(retryTransport ? '#sandbox-retry' : trigger).click();
      const reply = await query;
      if (originalRequest) {
        assert.deepEqual(reply.request().postDataJSON(), originalRequest.postDataJSON());
        assert.equal(await reply.request().headerValue('idempotency-key'),
          await originalRequest.headerValue('idempotency-key'), 'Query Retry must retain its usage identity');
      }
      if (reply.status() !== 200) {
        const body = await reply.json().catch(() => null);
        throw cqlFailure(endpoint, reply.status(), body?.result?.errorCode ?? body?.errorCode);
      }
      const operation = await reply.headerValue('x-oasis-operation-id');
      assert.match(operation ?? '', /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
        'The shipping usage ledger did not acknowledge the CQL operation');
      const requestKey = await reply.request().headerValue('idempotency-key');
      assert.match(requestKey ?? '', /^[0-9a-f-]{36}$/i, 'The browser did not attach a query request key');
      const receipt = 'Idempotency-Key: ' + requestKey + '\nOperation ID: ' + operation;
      await page.waitForFunction(expectedReceipt => {
        const run = document.querySelector('#cql-run');
        return !run.disabled && document.querySelector('#cql-response').textContent.length > 0 &&
          document.querySelector('#cql-operation').textContent === expectedReceipt;
      }, receipt, { timeout: 10000 });
      const response = JSON.parse(await page.locator('#cql-response').textContent());
      const result = response.result && typeof response.result.isError === 'boolean' ? response.result : response;
      if (result.isError !== false) throw cqlFailure(endpoint, reply.status(), result.errorCode);
      assert.ok(Array.isArray(result.result?.rows), 'Owned CQL response did not contain rows');
      const rows = result.result.rows;
      const renderedIds = await page.locator('#cql-results tbody tr td:nth-child(5)').allTextContents();
      assert.deepEqual(renderedIds, rows.map(row => (row.selected?.row ?? row).id),
        'The browser did not render the exact CQL row identities');
      await auditOwnerState(page, 'cql-results');
      return rows;
    }
    async function read({ page }, id, provider = 'MongoDBOASIS', paired = false) {
      await page.locator('[data-tab="cql"]').click();
      await page.waitForFunction(() => !document.querySelector('#cql-run').disabled);
      await page.locator('#cql-provider').selectOption(provider);
      const ids = Array.isArray(id) ? id : [id];
      const source = { orderBy: 'Id', take: Math.max(2, ids.length), includeMetadata: true,
        filters: [{ field: 'Id', scalar: 'Guid', operator: 'In', value: ids }] };
      const endpoint = paired ? '/api/data/query-cql/federation' : '/api/data/query-cql';
      if (paired) await page.locator('#cql-preset').selectOption('federation');
      const body = paired
        ? { scope: 'Named', providers: allProviders, source, identityMode: 'PreserveCopies',
          take: Math.max(3, ids.length * allProviders.length), maximumProviderAttempts: 3 }
        : { provider, ...source };
      await page.locator('#cql-request').fill(JSON.stringify(body));
      return queryRows(page, endpoint);
    }
    let sqliteReadinessRetries = 0;
    async function readReplicas(owner, ids, expectedCount, provider) {
      const deadline = performance.now() + 30000;
      for (;;) {
        try {
          const rows = await read(owner, ids, provider);
          if (rows.length >= expectedCount || performance.now() >= deadline) {
            assert.equal(rows.length, expectedCount, provider + ' replica row count did not settle within the owned outbox window.');
            return rows;
          }
        } catch (error) {
          const failure = error.cqlFailure;
          // During outbox delivery, SQLite can refuse a read before the replica is available.
          if (provider !== 'SQLLiteDBOASIS' || failure?.status !== 503 ||
              failure.code !== 'CQL_QUERY_FAILED' || performance.now() >= deadline) throw error;
          sqliteReadinessRetries++;
        }
        await delay(1000);
      }
    }

    function mapboxLayerFacts(row, nativeRecord = false) {
      const metadata = row.metadata;
      assert.equal(metadata?.MapboxStyleId, 'basic-v8');
      const expected = {
        background: ['background', 0, null, null],
        landuse_overlay_national_park: ['fill', 1, 'mapbox', 'landuse_overlay'],
        landuse_park: ['fill', 2, 'mapbox', 'landuse'],
      };
      const layer = metadata.MapboxLayerId;
      assert.ok(Object.hasOwn(expected, layer), 'Unreviewed Mapbox layer');
      if (nativeRecord) {
        const scope = 'mapbox-style-layers:basic-v8:8809296411421fa35d2e07c4d5cc8a729b33b721abae3a8d7b065e7348204582';
        const id = createHash('sha256').update(scope + ':' + layer).digest('hex').slice(0, 32)
          .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
        assert.equal(row.id, id);
      }
      assert.equal(row.name, 'Mapbox Basic style layer ' + layer);
      assert.ok([String(expected[layer][1]), expected[layer][1]].includes(metadata.MapboxLayerOrder));
      const values = [metadata.MapboxLayerType, Number(metadata.MapboxLayerOrder),
        metadata.MapboxLayerSource ?? null, metadata.MapboxSourceLayer ?? null];
      assert.deepEqual(values, expected[layer]);
      return { style: metadata.MapboxStyleId, layer, values };
    }

    function reviewedNativeFacts(row, provider, nativeRecord) {
      const m = row.metadata;
      if (provider === 'InfuraOASIS') {
        const height = Number(m?.EthereumBlockNumber ?? row.name?.match(/^Ethereum block ([0-9]+)$/)?.[1]);
        assert.ok([19694600, 24031164, 24031165].includes(height));
        assert.equal(row.name, 'Ethereum block ' + height);
        assert.match(m.EthereumBlockHash, /^0x[a-f0-9]{64}$/);
        return { key: height, hash: m.EthereumBlockHash };
      }
      if (provider === 'ConnextOASIS') {
        assert.match(m?.ConnextTransferId, /^0x[a-f0-9]{64}$/);
        assert.equal(Number(m.ConnextOriginChainId), 1);
        assert.match(m.ConnextOriginTransactionHash, /^0x[a-f0-9]{64}$/);
        assert.match(m.ConnextOriginBlockHash, /^0x[a-f0-9]{64}$/);
        const height = Number(m.ConnextOriginBlockNumber), index = Number(m.ConnextOriginLogIndex);
        assert.ok(Number.isSafeInteger(height) && height > 0);
        assert.ok(Number.isSafeInteger(index) && index >= 0);
        return { key: m.ConnextTransferId, transaction: m.ConnextOriginTransactionHash,
          block: m.ConnextOriginBlockHash, height, index };
      }
      if (provider === 'OrionProtocolOASIS') {
        assert.match(m?.OrionTransactionHash, /^0x[a-f0-9]{64}$/);
        assert.match(m.OrionBlockHash, /^0x[a-f0-9]{64}$/);
        const height = Number(m.OrionBlockNumber), index = Number(m.OrionLogIndex);
        assert.ok([15500684, 15503530, 19178692].includes(height));
        assert.ok([65, 690, 157].includes(index));
        const key = m.OrionTransactionHash + ':' + index;
        if (nativeRecord) {
          const id = createHash('sha256').update('orion-ethereum-trades:' + key).digest('hex').slice(0, 32)
            .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
          assert.equal(row.id, id);
        }
        return { key, hash: m.OrionBlockHash, height };
      }
      if (provider === 'ZkSyncSSOOASIS' && process.env.UI_SCENARIO === 'zksync-os') {
        assert.match(m?.ZkSyncSsoContractAddress, /^0x[a-f0-9]{40}$/);
        assert.match(m.ZkSyncSsoBytecodeSha256, /^[a-f0-9]{64}$/);
        assert.match(m.ZkSyncSsoFinalizedBlockHash, /^0x[a-f0-9]{64}$/);
        assert.equal(String(m.ZkSyncSsoChainId), '6565');
        assert.equal(m.ZkSyncSsoModuleType, 'validator');
        return { key: m.ZkSyncSsoContractAddress, code: m.ZkSyncSsoBytecodeSha256,
          finalizedHash: m.ZkSyncSsoFinalizedBlockHash };
      }
      return null;
    }

    const connextNative = new Map();
    function assertPublicKeys(rows, profile, count) {
      const keys = rows.map(row => profile.metadataKey === null ? row.id : row.metadata?.[profile.metadataKey]).sort();
      assert.deepEqual(keys, profile.keys.slice(0, count).sort());
      for (const row of rows) {
        if (profile.provider === 'MapboxOASIS') mapboxLayerFacts(row, true);
        const facts = reviewedNativeFacts(row, profile.provider, true);
        if (profile.provider === 'ConnextOASIS') {
          const first = connextNative.get(facts.key);
          if (first) assert.deepEqual(facts, first);
          else connextNative.set(facts.key, facts);
        }
      }
    }
    async function publicRows({ page }, profile, suffix, paired) {
      // Space complete catalogue reads on the anonymous Web3.bio profile tier.
      if (profile.provider === 'ENSOffchainOASIS') await delay(5000);
      await page.locator('#cql-provider').selectOption(profile.provider);
      await page.locator('#cql-preset').selectOption('host:' + (paired ? 'mongo-' : '') + 'public-' + suffix);
      return queryRows(page, '/api/data/query-cql' + (paired ? '/federation' : ''));
    }
    function picked(rows, provider) {
      return rows.map(item => item.selected).filter(item => item.provider === provider).map(item => item.row);
    }
    async function prepareSnapshots(page, expected) {
      await page.locator('#cql-prepare').click();
      await page.waitForFunction(message => {
        const note = document.querySelector('#cql-note');
        return note.textContent.startsWith(message) || note.classList.contains('err');
      }, expected, { timeout: 60000 });
      const note = await page.locator('#cql-note').textContent();
      if (!note.startsWith(expected)) {
        const detail = note.replace(/[A-Za-z0-9_-]{24,}(?:\.[A-Za-z0-9_-]{12,})*/g, '[redacted]');
        throw new Error('Browser snapshot preparation failed: ' + detail.slice(0, 220));
      }
    }
    async function preparePublicCopies(owner, profile, markStage) {
      const { page } = owner;
      await page.locator('[data-tab="cql"]').click();
      markStage('native');
      const native = await publicRows(owner, profile, 'records', false);
      assertPublicKeys(native, profile, 3);
      assertPublicKeys(await publicRows(owner, profile, 'subset', false), profile, 2);
      await page.locator('#cql-preset').selectOption('host:mongo-public-records');
      markStage('preparation');
      if (profile.provider === 'ENSOffchainOASIS') await delay(5000);
      await prepareSnapshots(page, '2 saved · 0 already prepared.');
      markStage('pairing');
      const byId = profile.metadataKey === null;
      const all = byId ? await queryRows(page, '/api/data/query-cql/federation')
        : await publicRows(owner, profile, 'records', true);
      let subset;
      if (byId) {
        await page.locator('#cql-preset').selectOption('host:mongo-public-subset');
        await prepareSnapshots(page, '0 saved · 2 already prepared.');
        subset = await queryRows(page, '/api/data/query-cql/federation');
        await page.locator('#cql-preset').selectOption('host:mongo-public-records');
      } else {
        subset = await publicRows(owner, profile, 'subset', true);
      }
      assert.equal(all.length, 5);
      assert.equal(subset.length, 4);
      assertPublicKeys(picked(all, profile.provider), profile, 3);
      assertPublicKeys(picked(subset, profile.provider), profile, 2);
      const mapFields = {
        GOMapOASIS: ['GOMapRouteKey', 'GOMapRouteJson', 'GOMapResponseSha256', 'GOMapDistanceMetres', 'GOMapDurationSeconds'],
        MapLibreOASIS: ['MapLibreStyleKey', 'MapLibreStyleJson', 'MapLibreStyleJsonSha256', 'MapLibreContentBytes'],
      }[profile.provider] ?? [];
      const mapPayload = row => Object.fromEntries(mapFields.map(key => [key, row.metadata?.[key]]));
      const observedMaps = new Map(mapFields.length ? native.map(row => [row.metadata[mapFields[0]], mapPayload(row)]) : []);
      const checkHolonym = profile.provider === 'HolonymOASIS';
      const holonymFields = ['HolonymNativeId', 'HolonymSchemaId', 'HolonymChainId', 'HolonymAttester',
        'HolonymCircuitIdRaw', 'HolonymPublicValuesJson', 'HolonymDataHex', 'HolonymTransactionHash',
        'HolonymAttestTimestamp', 'HolonymValidUntil', 'HolonymRevoked', 'HolonymRevokeTimestamp', 'HolonymRecipientsJson'];
      const holonymPayload = row => {
        const fields = holonymFields.map(key => {
          assert.ok(Object.hasOwn(row.metadata, key), 'Missing reviewed attestation field ' + key);
          return row.metadata[key];
        });
        return { id: fields[0], digest: createHash('sha256').update(JSON.stringify(fields)).digest('hex') };
      };
      const nativeHolonym = new Map(checkHolonym ? native.map(row => {
        const payload = holonymPayload(row);
        return [payload.id, payload.digest];
      }) : []);
      const checkOwnedNostr = profile.provider === 'NostrOASIS' && process.env.OASIS_SANDBOX_OWNED_NOSTR === 'true';
      const nostrFields = ['NostrEventId', 'NostrPublicKey', 'NostrCreatedAt', 'NostrKind', 'NostrContent',
        'NostrTagsJson', 'NostrSignature', 'NostrObservationPolicy'];
      const signedNote = row => Object.fromEntries(nostrFields.map(key => {
        const value = row.metadata?.[key];
        assert.equal(typeof value, 'string', 'Missing native signed note field ' + key);
        return [key, value];
      }));
      const nativeNotes = new Map(checkOwnedNostr ? native.map(row => [row.metadata.NostrEventId, signedNote(row)]) : []);
      const mapboxNative = new Map(profile.provider === 'MapboxOASIS'
        ? native.map(row => { const facts = mapboxLayerFacts(row, true); return [facts.layer, facts]; }) : []);
      const reviewed = new Map(native.map(row => reviewedNativeFacts(row, profile.provider, true))
        .filter(Boolean).map(facts => [facts.key, facts]));
      const copyFacts = rows => rows.map(row => ({
        id: row.id, name: row.name, description: row.description, version: row.version,
        ...(profile.provider === 'ActivityPubOASIS' ? { repliesCount: row.metadata?.MastodonRepliesCount } : {}),
        ...(checkHolonym ? { holonym: holonymPayload(row) } : {}),
        ...(checkOwnedNostr ? { nostr: signedNote(row) } : {}),
        ...(mapboxNative.size ? { mapbox: mapboxLayerFacts(row) } : {}),
        ...(reviewed.size ? { reviewed: reviewedNativeFacts(row, profile.provider, false) } : {}),
        ...(mapFields.length ? { mapPayload: mapPayload(row) } : {}),
      })).sort((a, b) => a.id.localeCompare(b.id));
      const copies = copyFacts(picked(all, 'MongoDBOASIS'));
      assert.equal(copies.length, 2);
      if (reviewed.size) for (const copy of copies)
        assert.deepEqual(copy.reviewed, reviewed.get(copy.reviewed.key));
      if (mapboxNative.size) for (const copy of copies)
        assert.deepEqual(copy.mapbox, mapboxNative.get(copy.mapbox.layer));
      if (checkOwnedNostr) for (const copy of copies) {
        assert.match(copy.nostr.NostrSignature, /^[0-9a-f]{128}$/);
        assert.deepEqual(copy.nostr, nativeNotes.get(copy.nostr.NostrEventId));
      }
      if (checkHolonym) for (const row of copies) assert.equal(row.holonym.digest, nativeHolonym.get(row.holonym.id));
      if (mapFields.length) {
        for (const copy of copies) {
          assert.equal(typeof copy.mapPayload[mapFields[1]], 'string');
          assert.ok(copy.mapPayload[mapFields[1]].length > 0);
          assert.match(copy.mapPayload[mapFields[2]], /^[0-9a-f]{64}$/i);
          assert.ok(mapFields.slice(3).every(key => Number.isFinite(copy.mapPayload[key])));
          assert.deepEqual(copy.mapPayload, observedMaps.get(copy.mapPayload[mapFields[0]]));
        }
      }
      assert.deepEqual(copyFacts(picked(subset, 'MongoDBOASIS')), copies);
      const ids = copies.map(row => row.id);
      assert.equal(new Set(ids).size, 2);
      assert.ok(copies.every(row => /^[a-f0-9-]{36}$/i.test(row.id) && row.version === 1));
      if (profile.provider === 'ActivityPubOASIS')
        assert.ok(copies.every(row => Number.isSafeInteger(row.repliesCount) && row.repliesCount >= 0));
      markStage('repeat-preparation');
      if (profile.provider === 'ENSOffchainOASIS') await delay(5000);
      await prepareSnapshots(page, '0 saved · 2 already prepared.');
      markStage('replicas');
      for (const provider of replicaProviders) {
        assert.deepEqual(copyFacts(await readReplicas(owner, ids, 2, provider)), copies);
      }
      return { native: [3, 2], paired: [5, 4], copies: ids, replicaProviders, copyFacts: copies };
    }
    async function waitForUrbitOwner(owner) {
      const state = await fs.realpath(urbitState);
      const temp = await fs.realpath(process.env.RUNNER_TEMP);
      assert.equal(path.dirname(state), temp);
      const ownerFile = path.join(state, 'owner.tmp');
      await fs.writeFile(ownerFile, JSON.stringify({ ownerId: owner.avatarId }), { flag: 'wx', mode: 0o600 });
      await fs.rename(ownerFile, path.join(state, 'owner.json'));
      const deadline = performance.now() + 120000;
      do {
        const text = await fs.readFile(path.join(state, 'ready.json'), 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (text) {
          const ready = JSON.parse(text);
          assert.equal(ready.ownerId, owner.avatarId, 'Reconfigured Urbit must preserve the signed-in owner');
          assert.ok(Array.isArray(ready.ids) && ready.ids.length === 3 && new Set(ready.ids).size === 3 &&
            ready.ids.every(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)));
          await owner.page.evaluate(() => window.cqlPlayground.syncAuth());
          return ready.ids;
        }
        await delay(500);
      } while (performance.now() < deadline);
      throw new Error('Owned Urbit API did not acknowledge its private source configuration.');
    }

    async function privateUrbitRows({ page }, ids, paired = false) {
      const provider = 'UrbitOASIS';
      await page.locator('[data-tab="cql"]').click();
      await page.waitForFunction(() => !document.querySelector('#cql-run').disabled);
      await page.locator('#cql-provider').selectOption('MongoDBOASIS');
      const source = { orderBy: 'None', take: 25, includeMetadata: true,
        filters: [{ field: 'Id', scalar: 'Guid', operator: 'In', value: ids }] };
      if (paired) await page.locator('#cql-preset').selectOption('federation');
      await page.locator('#cql-request').fill(JSON.stringify(paired
        ? { scope: 'Named', providers: ['MongoDBOASIS', provider], source, identityMode: 'PreserveCopies',
          take: 25, maximumProviderAttempts: 2 }
        : { provider, ...source }));
      return queryRows(page, paired ? '/api/data/query-cql/federation' : '/api/data/query-cql');
    }

    async function verifyPrivateUrbit(owner, visitor, nativeIds) {
      const provider = 'UrbitOASIS';
      const shape = rows => rows.map(row => ({
        id: row.id, name: row.name, isPublic: row.isPublic, owner: row.createdByAvatarId,
        metadata: Object.fromEntries(Object.entries(row.metadata ?? {}).filter(([key]) => /^(UrbitBookPageId|Contact(Nickname|Bio|Status)|Overlay(Nickname|Bio|Status))$/.test(key)))
      })).sort((a, b) => a.id.localeCompare(b.id));
      const full = shape(await privateUrbitRows(owner, nativeIds));
      const subset = shape(await privateUrbitRows(owner, nativeIds.slice(0, 2)));
      assert.deepEqual(full.map(row => row.id), [...nativeIds].sort());
      assert.deepEqual(subset, full.filter(row => nativeIds.slice(0, 2).includes(row.id)));
      assert.ok(full.every(row => row.owner === owner.avatarId && row.isPublic === false));
      for (const row of full) {
        assert.ok(/^0v[1-3]$/.test(row.metadata.UrbitBookPageId));
        assert.match(row.metadata.OverlayNickname, /^COSMIC synthetic page [1-3]$/);
      }
      const copies = subset.map(row => ({ ...row, id: randomUUID() }));
      for (const copy of copies) {
        const saved = await owner.page.evaluate(async row => {
          const result = await call('POST', 'data/save-holon', {
            operationId: crypto.randomUUID(),
            holon: { id: row.id, name: row.name, isPublic: false, metaData: row.metadata },
            providerType: 'MongoDBOASIS', expectedRevisions: { [row.id]: null }, saveChildren: false,
            autoReplicationMode: 'ON', waitForAutoReplicationResult: true
          });
          return { isSaved: result.isSaved, id: result.result?.id, owner: result.result?.createdByAvatarId };
        }, copy);
        assert.deepEqual(saved, { isSaved: true, id: copy.id, owner: owner.avatarId });
      }
      const ids = copies.map(row => row.id).sort();
      const expectedCopies = copies.sort((a, b) => a.id.localeCompare(b.id));
      for (const [keys, expectedNative] of [[nativeIds, full], [nativeIds.slice(0, 2), subset]]) {
        const paired = await privateUrbitRows(owner, [...keys, ...ids], true);
        assert.equal(paired.length, expectedNative.length + 2);
        assert.deepEqual(shape(picked(paired, provider)), expectedNative);
        assert.deepEqual(shape(picked(paired, 'MongoDBOASIS')), expectedCopies);
      }
      for (const replica of replicaProviders)
        assert.deepEqual(shape(await readReplicas(owner, ids, 2, replica)), expectedCopies);
      await assert.rejects(privateUrbitRows(visitor, nativeIds), error =>
        error.cqlFailure?.status === 403 && error.cqlFailure.code === 'CQL_ACCESS_FORBIDDEN');
      for (const store of allProviders) assert.deepEqual(await read(visitor, ids, store), []);
      const result = { native: [3, 2], paired: [5, 4], copies: ids, replicaProviders, foreignPrivateRows: 0,
        foreignNativeDenied: true, ownerSessionReused: true };
      if (process.env.OASIS_SANDBOX_BROWSER_PRIVATE_ROUTING === 'true') {
        const visitorPage = visitor.page;
        await visitorPage.getByRole('tab', { name: 'Failover & Replication' }).click();
        await visitorPage.getByText('Use an existing private holon', { exact: true }).click();
        await visitorPage.locator('#fo-private-id').fill(expectedCopies[0].id);
        await visitorPage.locator('#fo-private-load').click();
        await visitorPage.waitForFunction(() => document.querySelector('#fo-save-note').textContent.includes('is missing'));
        assert.equal(await visitorPage.getByRole('cell', { name: 'STORED', exact: true }).count(), 0);
        assert.equal(await visitorPage.locator('#fo-load').isDisabled(), true);
        assert.equal(await visitorPage.locator('#fo-balance').isDisabled(), true);
        result.visibleRouting = await verifyVisibleRouting(owner, visitor, { privateRecord: true, copies: expectedCopies });
        result.foreignRoutingDenied = true;
      }
      return result;
    }

    async function finish({ context, page }, switchEnvironment = false) {
      try {
        const url = origin + '/api/avatar/revoke-token';
        let releaseRevocation;
        if (matrix) {
          const held = new Promise(resolve => { releaseRevocation = resolve; });
          await page.route(url, async route => { await held; await route.continue(); }, { times: 1 });
        }
        const revoked = page.waitForResponse(response => response.url() === url && response.request().method() === 'POST');
        const button = page.locator('#signout-btn');
        try {
          if (switchEnvironment) await page.locator('#env').selectOption({ label: 'Production API (view only)' });
          else await button.click();
          if (releaseRevocation) {
            await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
            assert.match(await page.locator('#sandbox-wait-message').innerText(), /Signing out/);
            assert.ok(await button.isDisabled(), 'Sign-out must stay disabled while WEB4 revokes the session');
          }
        } finally { releaseRevocation?.(); }
        const reply = await revoked;
        assert.equal(reply.status(), 200, 'Owned session revocation failed');
        const payload = await reply.json();
        assert.equal(payload.result?.isError, false, 'Owned revocation reported an error');
        assert.ok(!(await context.cookies()).some(cookie => cookie.name === 'refreshToken'));
        if (matrix) {
          const sentCookies = await reply.request().headerValue('cookie');
          const revokedToken = sentCookies?.match(/(?:^|;\s*)refreshToken=([^;]+)/)?.[1];
          assert.ok(Boolean(revokedToken), 'The revoke request did not carry the issued session cookie');
          const renewal = await context.request.post(origin + '/api/avatar/refresh-token', {
            data: { refreshToken: revokedToken }, timeout: 30000, maxRedirects: 0
          });
          const rejected = await renewal.json();
          assert.ok(rejected?.result?.isError === true || rejected?.isError === true,
            'WEB4 accepted a revoked test session');
          assert.ok(!renewal.headersArray().some(header => header.name.toLowerCase() === 'set-cookie' &&
            /^refreshToken=[^;]/i.test(header.value)), 'WEB4 issued a replacement session for a revoked token');
          await page.locator('#signout-btn').waitFor({ state: 'hidden' });
          assert.ok(await page.locator('#refresh-btn').isDisabled(), 'Sign-out must disable HyperDrive Refresh');
          assert.equal(await page.locator('#hd-stats .stat').count(), 0, 'Sign-out must clear HyperDrive statistics');
          await page.locator('[data-tab=cosmic]').click();
          assert.equal(await page.locator('#orm-steps button:disabled').count(), 4);
          assert.equal(await page.locator('#orm-steps details').count(), 0, 'Signed-out view must clear ORM responses');
        }
      } finally {
        await context.close();
      }
    }

    async function assertSavedConnectionIsolation(owner, visitor) {
      const source = 'MongoDBOASIS';
      const name = 'matrix-owned-connection';
      const route = origin + '/api/native-data/' + source + '/connections';
      const path = route + '/' + name;
      const ownerPage = owner.page, visitorPage = visitor.page;
      async function open(page) {
        await page.locator('[data-tab=import]').click();
        const listed = page.waitForResponse(response => response.url() === route && response.request().method() === 'GET');
        await page.getByLabel('Import my own database').check();
        const reply = await listed;
        assert.ok(reply.ok(), 'WEB4 could not list saved import connections');
        const list = await reply.json();
        assert.equal(list.isError, false);
        assert.ok(Array.isArray(list.result));
        await page.waitForFunction(() => !document.querySelector('#im-saved').disabled);
        return list.result;
      }
      const option = ownerPage.locator('#im-saved option').filter({ hasText: name });
      await open(ownerPage);
      await ownerPage.locator('#im-c-uri').fill('mongodb://track9-fixture.invalid:27017');
      const approvedDatabase = process.env.OASIS_SANDBOX_LOGIN_DB;
      assert.ok(approvedDatabase, 'The owned browser fixture must supply its approved database from DNA');
      await ownerPage.locator('#im-c-database').fill(approvedDatabase);
      await ownerPage.locator('#im-save-name').fill(name);
      async function changeConnection(method, buttonId, stage) {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        await ownerPage.route(path, async route => {
          assert.equal(route.request().method(), method);
          await pending;
          await route.continue();
        }, { times: 1 });
        const response = ownerPage.waitForResponse(reply => reply.url() === path && reply.request().method() === method);
        const control = ownerPage.locator(buttonId);
        try {
          await control.click();
          await ownerPage.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await ownerPage.locator('#sandbox-wait-message').innerText(), stage);
          assert.ok(await control.isDisabled(), 'Connection write control must be disabled while waiting');
        } finally { release(); }
        return response;
      }
      const save = await changeConnection('PUT', '#im-save-conn', /Saving/);
      assert.ok(save.ok(), 'WEB4 could not save the owned connection');
      assert.equal((await save.json()).isError, false);
      await ownerPage.waitForFunction(value => document.querySelector('#im-saved').value === value, name);
      assert.equal(await option.count(), 1);
      const picker = ownerPage.locator('#im-saved');
      const deleteButton = ownerPage.locator('#im-delete-conn');
      await picker.selectOption('');
      assert.ok(await deleteButton.isDisabled(), 'Delete must require a selected saved connection');
      await picker.selectOption(name);
      assert.equal(await picker.inputValue(), name);
      assert.ok(await deleteButton.isEnabled(), 'Selecting a saved connection must enable its Delete action');
      assert.ok(!(await open(visitorPage)).includes(name), 'The visitor API response exposed the owner’s connection');
      assert.equal(await visitorPage.locator('#im-saved option').filter({ hasText: name }).count(), 0);
      await auditOwnerState(ownerPage, 'import-saved-connection');
      const deletion = await changeConnection('DELETE', '#im-delete-conn', /Deleting/);
      assert.ok(deletion.ok(), 'WEB4 could not delete the owned connection');
      assert.equal((await deletion.json()).isError, false);
      await option.waitFor({ state: 'detached' });
      await ownerPage.locator('#im-saved-note.ok').filter({ hasText: "Deleted '" + name + "'." }).waitFor();
      await ownerPage.getByLabel('Try the demo shop').check();
      const persisted = await open(ownerPage);
      assert.ok(!persisted.includes(name), 'Reopening the owned connection list must confirm the persisted deletion');
      assert.equal(await option.count(), 0);
      assert.ok(await deleteButton.isDisabled());
    }

    async function assertEmptySqliteImport({ page, avatarId }) {
      const sourceRoot = process.env.OASIS_SANDBOX_API_SOURCE_ROOT;
      assert.ok(sourceRoot && path.isAbsolute(sourceRoot));
      const archive = path.join(sourceRoot, 'Providers/Storage/TestProjects/NextGenSoftware.OASIS.API.Providers.SQLLiteDBOASIS.TestHarness/OASISSqlLiteDb.db');
      const fixture = await fs.readFile(archive);
      assert.equal(fixture.subarray(0, 16).toString('ascii'), 'SQLite format 3\0');
      await page.locator('[data-tab=import]').click();
      await page.getByLabel('Import my own database').check();
      await page.locator('#im-provider').selectOption('SQLLiteDBOASIS');
      await page.locator('#im-c-file').setInputFiles(archive);
      const list = page.locator('#im-sources');
      await page.waitForFunction(() => !document.querySelector('#im-sources').disabled);
      const url = origin + '/api/native-data/SQLLiteDBOASIS/sources';
      let releaseList;
      const pending = new Promise(resolve => { releaseList = resolve; });
      await page.route(url, async route => { await pending; await route.continue(); }, { times: 1 });
      const response = page.waitForResponse(reply => reply.url() === url && reply.request().method() === 'POST');
      try {
        await list.click();
        await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
        assert.match(await page.locator('#sandbox-wait-message').innerText(), /Listing sources/);
        assert.ok(await list.isDisabled(), 'Listing sources must disable its control during a real upload');
      } finally { releaseList(); }
      const reply = await response;
      assert.equal(reply.status(), 200);
      const upload = reply.request().postDataJSON();
      assert.ok(Buffer.from(upload.connection.fileBase64, 'base64').equals(fixture), 'WEB4 must receive the existing SQLite test archive');
      const body = await reply.json();
      assert.equal(body.isError, false);
      assert.deepEqual(body.result, []);
      await page.locator('#im-preview-note').filter({ hasText: 'Connected, but no sources were found.' }).waitFor();
      for (const id of ['im-preview', 'im-import', 'im-save-mapping']) {
        assert.ok(await page.locator('#' + id).isDisabled(), 'An empty SQLite archive cannot enable ' + id);
      }
      await auditOwnerState(page, 'import-empty-sqlite');

      const populated = process.env.OASIS_SANDBOX_SQLITE_UPLOAD;
      assert.ok(populated && path.isAbsolute(populated), 'CI must supply a populated SQLite source');
      const bytes = await fs.readFile(populated);
      await page.locator('#im-c-file').setInputFiles(populated);
      async function uploadAction(button, endpoint, stage) {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        await page.route(endpoint, async route => { await pending; await route.continue(); }, { times: 1 });
        const response = page.waitForResponse(reply => reply.url() === endpoint && reply.request().method() === 'POST');
        try {
          await button.click();
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), stage);
          assert.ok(await button.isDisabled());
        } finally { release(); }
        const reply = await response;
        assert.equal(reply.status(), 200);
        const request = reply.request().postDataJSON();
        assert.ok(Buffer.from(request.connection.fileBase64, 'base64').equals(bytes));
        const body = await reply.json();
        const result = body.result && typeof body.result.isError === 'boolean' ? body.result : body;
        assert.equal(result.isError, false);
        return result.result;
      }
      await uploadAction(list, url, /Listing sources/);
      await page.locator('#im-source option[value=suppliers]').waitFor({ state: 'attached' });
      await page.locator('#im-source').selectOption('suppliers');
      const sourceUrl = url + '/suppliers';
      const rows = await uploadAction(page.locator('#im-preview'), sourceUrl + '/preview?count=3', /Reading native records/);
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map(row => row.native.fields.name).sort(), ['Sandbox North', 'Sandbox South']);
      const report = await uploadAction(page.locator('#im-import'), sourceUrl + '/import', /Importing and replicating/);
      assert.equal(report.recordsRead, 2);
      assert.equal(report.holonsCreated, 2);
      assert.equal(report.recordsFailed, 0);
      assert.ok(rows.some(row => row.holonId === report.firstImportedHolonId));
      await page.waitForFunction(() => !document.querySelector('#im-verify').disabled);
      const expectedProviders = await page.locator('#fo-provider option').allTextContents();
      assert.ok(expectedProviders.length >= 3);
      const probes = [];
      const collect = reply => {
        if (reply.url() === origin + '/api/data/load-holon' && reply.request().method() === 'POST') probes.push(reply);
      };
      page.on('response', collect);
      try {
        await page.locator('#im-verify').click();
        await page.locator('#im-copies tbody tr').first().waitFor();
      } finally { page.off('response', collect); }
      const confirmed = new Set();
      const predicted = rows.find(row => row.holonId === report.firstImportedHolonId);
      for (const reply of probes) {
        const request = reply.request().postDataJSON();
        assert.equal(request.id, report.firstImportedHolonId);
        assert.equal(request.autoFailOverMode, 'OFF');
        assert.equal(request.autoLoadBalanceMode, 'OFF');
        const record = (await reply.json()).result?.result;
        if (!record) continue;
        assert.equal(reply.status(), 200);
        assert.equal(record.id, report.firstImportedHolonId);
        assert.equal(record.name, predicted.holonName);
        assert.equal(record.createdByAvatarId, avatarId);
        assert.equal(record.isPublic, false);
        confirmed.add(request.providerType);
      }
      assert.deepEqual([...confirmed].sort(), [...expectedProviders].sort());
      assert.equal(await page.locator('#im-copies').getByText('STORED', { exact: true }).count(), expectedProviders.length);
      await auditOwnerState(page, 'import-populated-sqlite');
    }

    async function assertSqlExamples({ page }) {
      await page.locator('[data-tab=cql]').click();
      const refresh = page.locator('#cql-refresh');
      await page.waitForFunction(() => !document.querySelector('#cql-refresh').disabled);
      const catalogueUrl = origin + '/api/data/query-cql/providers?examplesVersion=2';
      let releaseCatalogue;
      const heldCatalogue = new Promise(resolve => { releaseCatalogue = resolve; });
      await page.route(catalogueUrl, async route => {
        await heldCatalogue;
        await route.continue();
      }, { times: 1 });
      const catalogueReply = page.waitForResponse(reply => reply.url() === catalogueUrl &&
        reply.request().method() === 'GET', { timeout: 125000 });
      try {
        await refresh.click();
        await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
        assert.match(await page.locator('#sandbox-wait-message').innerText(), /Checking which WEB4 providers are available/);
        assert.ok(await refresh.isDisabled() && await page.locator('#cql-provider').isDisabled(),
          'Provider controls must remain disabled while the catalogue is loading');
      } finally { releaseCatalogue(); }
      assert.ok((await catalogueReply).ok(), 'Refreshing providers must reach the owned WEB4 catalogue');
      await page.locator('#cql-sources').filter({ hasText: /[1-9]\d* available hosted sources/ }).waitFor();
      await page.waitForFunction(() => !document.querySelector('#cql-refresh').disabled);
      const sqlDisclosure = page.locator('#cql-text-editor');
      if (!(await sqlDisclosure.evaluate(node => node.open))) await sqlDisclosure.locator('summary').first().click();
      const editor = page.locator('#cql-text');
      const preview = page.locator('#cql-compile');
      const parameterButton = page.locator('#cql-load-parameter-example');
      const parameterDisclosure = parameterButton.locator('xpath=ancestor::details[1]');
      if (!(await parameterDisclosure.evaluate(node => node.open))) await parameterDisclosure.locator('summary').first().click();
      await parameterButton.click();
      const parameterEditor = page.locator('#cql-text-parameters');
      assert.deepEqual(JSON.parse(await parameterEditor.inputValue()), { name: 'Coffee', minimum: 2 });
      assert.match(await editor.inputValue(), /Name = @name AND Version >= @minimum/);
      const parameterReply = page.waitForResponse(reply => reply.url() === origin + '/api/data/query-cql/sql' &&
        reply.request().method() === 'POST' && reply.request().postDataJSON()?.parameters?.name === 'Coffee');
      await preview.click();
      assert.equal((await parameterReply).status(), 200, 'WEB4 must compile the example with its named parameter values');

      const typedEditor = page.locator('#cql-request');
      await page.locator('#cql-reset').click();
      const sample = await typedEditor.inputValue();
      await typedEditor.fill('{"take":1}');
      await page.locator('#cql-reset').click();
      assert.equal(await typedEditor.inputValue(), sample, 'Reset restores the selected typed example');

      await page.locator('#cql-walkthroughs > summary').click();
      const launcher = page.locator('#cql-oracle-open');
      const preset = page.locator('#cql-oracle-preset');
      for (const [key, copies] of Object.entries({ name: 2, description: 4, metadata: 4, combined: 2 })) {
        await preset.selectOption(key);
        assert.equal(await launcher.getAttribute('href'), 'http://127.0.0.1:5090/?preset=' + key);
        assert.match(await page.locator('#cql-oracle-note').innerText(), new RegExp(copies + ' expected physical copies'));
      }
      const solid = page.locator('#cql-solid-catalogue');
      assert.equal(await solid.evaluate(summary => summary.parentElement.open), false);
      await page.locator('a[href="#cql-solid-catalogue"]').click();
      assert.equal(new URL(page.url()).hash, '#cql-solid-catalogue');
      assert.equal(await solid.evaluate(summary => summary.parentElement.open), true);
      await solid.click();
      assert.equal(await solid.evaluate(summary => summary.parentElement.open), false);

      const examples = [
        'grouped', 'grouped-distinct', 'join', 'distinct-count', 'child-join', 'version-join',
        'length', 'boolean', 'computed', 'cte', 'derived', 'staged-set', 'tuple-distinct',
        'entity-set-selection', 'late-set-composition', 'top', 'timestamp',
      ];
      for (const example of examples) {
        const button = page.locator('#cql-load-' + example + '-example');
        const disclosure = button.locator('xpath=ancestor::details[1]');
        if (!(await disclosure.evaluate(node => node.open))) await disclosure.locator('summary').first().click();
        await button.click();
        const expected = (await page.locator('#cql-' + example + '-example').textContent()).trim();
        assert.ok(expected);
        assert.equal(await editor.inputValue(), expected);
        assert.deepEqual(JSON.parse(await parameterEditor.inputValue()), {}, 'Loading an example must discard the previous named parameters');
        const compiled = page.waitForResponse(reply => reply.url() === origin + '/api/data/query-cql/sql' &&
          reply.request().method() === 'POST' && reply.request().postDataJSON()?.query === expected);
        await preview.click();
        const reply = await compiled;
        assert.equal(reply.status(), 200, example + ' SQL preview');
        const payload = await reply.json();
        const result = typeof payload.result?.isError === 'boolean' ? payload.result : payload;
        assert.equal(result.isError, false, example + ' SQL preview');
        assert.ok(result.result?.path, example + ' compiled request path');
        await page.waitForFunction(() => !document.querySelector('#cql-compile').disabled);
      }
    }

    async function assertDemoShopImport(owner, visitor) {
      const { page } = owner;
      const sourcesUrl = origin + '/api/native-data/MongoDBOASIS/sources';
      const source = sourcesUrl + '/products';
      async function openDemo(target) {
        await target.locator('[data-tab=import]').click();
        await target.getByLabel('Try the demo shop').check();
        if (await target.locator('#im-provider').inputValue() !== 'MongoDBOASIS')
          await target.locator('#im-provider').selectOption('MongoDBOASIS');
        await target.waitForFunction(() => !document.querySelector('#im-sources').disabled);
      }
      async function action(buttonId, method, url, stage, whileWaiting) {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        await page.route(url, async route => { await pending; await route.continue(); }, { times: 1 });
        const response = page.waitForResponse(reply => reply.url() === url && reply.request().method() === method);
        const button = page.locator('#' + buttonId);
        try {
          await button.click();
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), stage);
          assert.ok(await button.isDisabled(), buttonId + ' must be disabled while WEB4 responds');
          if (whileWaiting) await whileWaiting();
        } finally { release(); }
        const reply = await response;
        assert.equal(reply.status(), 200, buttonId + ' must succeed in real WEB4');
        const body = await reply.json();
        const result = body.result && typeof body.result.isError === 'boolean' ? body.result : body;
        assert.equal(result.isError, false);
        return result.result;
      }

      await openDemo(page);
      const seeded = await action('im-seed', 'POST', origin + '/api/sandbox/native-demo', /Writing the demo shop/);
      assert.equal(seeded.products, 4);
      await page.locator('#im-source option[value=products]').waitFor({ state: 'attached' });
      async function previewShopSources() {
        const previews = {};
        await page.locator('#im-provider').selectOption('MongoDBOASIS');
        for (const name of ['customers', 'products', 'orders']) {
          const sourcePicker = page.locator('#im-source');
          await sourcePicker.locator('option[value="' + name + '"]').waitFor({ state: 'attached' });
          await sourcePicker.selectOption(name);
          const route = origin + '/api/native-data/MongoDBOASIS/sources/' + name + '/preview?count=3';
          const rows = await action('im-preview', 'POST', route, /Reading native records/);
          assert.ok(seeded[name] > 0, name + ' must be seeded');
          assert.equal(rows.length, Math.min(seeded[name], 3));
          previews[name] = rows.map(row => {
            assert.match(row.holonId, /^[a-f0-9-]{36}$/i);
            assert.ok(row.native.nativeKey, name + ' row must expose its native key');
            return [row.native.nativeKey, row.holonId];
          });
        }
        return previews;
      }
      const originalShopPreviews = await previewShopSources();
      await page.waitForFunction(() => !document.querySelector('#im-seed').disabled);
      const reseeded = await action('im-seed', 'POST', origin + '/api/sandbox/native-demo', /Writing the demo shop/);
      assert.deepEqual(reseeded, seeded, 'Creating the demo again must preserve the existing source counts');
      assert.deepEqual(await previewShopSources(), originalShopPreviews,
        'Reseeding must preserve native keys and predicted holon IDs across the demo shop');
      const sourcePicker = page.locator('#im-source');
      await sourcePicker.selectOption('products');
      const previewButton = page.locator('#im-preview');
      const pendingPreviewUrl = origin + '/api/native-data/MongoDBOASIS/sources/products/preview?count=3';
      let releasePreview;
      const heldPreview = new Promise(resolve => { releasePreview = resolve; });
      await page.route(pendingPreviewUrl, async route => {
        await heldPreview;
        await route.continue();
      }, { times: 1 });
      const pendingPreview = page.waitForResponse(reply => reply.url() === pendingPreviewUrl &&
        reply.request().method() === 'POST', { timeout: 125000 });
      try {
        await previewButton.click();
        await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
        await sourcePicker.selectOption('customers');
        await sourcePicker.selectOption('products');
      } finally {
        releasePreview();
      }
      assert.ok((await pendingPreview).ok(), 'The delayed product preview must complete against real WEB4');
      await page.waitForFunction(() => !document.querySelector('#im-preview').disabled);
      assert.equal(await page.locator('#im-previews > *').count(), 0,
        'A preview requested before changing sources must never repopulate the result panel');
      assert.equal(seeded['sqlite:suppliers'], 4);
      const graphSource = Object.keys(seeded).find(key => key.startsWith('neo4j:'));
      assert.ok(graphSource, 'The owned demo must contain a Neo4j-style source');
      assert.equal(seeded[graphSource], 3);
      for (const profile of [
        { provider: 'SQLLiteDBOASIS', source: 'suppliers', key: '1', name: 'Babbage & Sons' },
        { provider: 'Neo4jOASIS', source: graphSource.slice('neo4j:'.length), key: 'ada', name: 'Ada Lovelace' },
      ]) {
        await page.locator('#im-provider').selectOption(profile.provider);
        await page.locator('#im-source').selectOption(profile.source);
        const url = origin + '/api/native-data/' + profile.provider + '/sources/' +
          encodeURIComponent(profile.source) + '/preview?count=3';
        const predictions = await action('im-preview', 'POST', url, /Reading native records/);
        assert.equal(predictions.length, 3);
        assert.equal(predictions[0].native.nativeKey, profile.key);
        assert.equal(predictions[0].holonName, profile.name);
        assert.match(predictions[0].holonId, /^[a-f0-9-]{36}$/i);
      }
      await page.locator('#im-provider').selectOption('MongoDBOASIS');
      await page.locator('#im-source option[value=products]').waitFor({ state: 'attached' });
      await page.locator('#im-source').selectOption('products');
      await page.locator('#im-namefield').fill('title');
      await page.locator('#im-exclude').fill('tags');
      await action('im-save-mapping', 'PUT', source + '/mapping', /Saving mapping/,
        () => page.locator('#im-source').selectOption('customers'));
      await page.locator('#im-preview-note.ok').filter({ hasText: 'Mapping saved for products' }).waitFor();
      assert.equal(await page.locator('#im-source').inputValue(), 'customers');
      await page.locator('#im-source').selectOption('products');
      await page.locator('#im-namefield').clear();
      await page.locator('#im-exclude').clear();
      const predictions = await action('im-preview', 'POST', source + '/preview?count=3', /Reading native records/);
      assert.equal(predictions.length, 3);
      assert.equal(predictions[0].native.nativeKey, 'SKU-ENGINE');
      assert.equal(predictions[0].holonName, 'Analytical Engine kit');
      assert.ok(Object.hasOwn(predictions[0].native.fields, 'tags'));
      assert.equal(predictions[0].holonMetaData.title, 'Analytical Engine kit');
      assert.ok(!Object.hasOwn(predictions[0].holonMetaData, 'tags'), 'The saved exclusion must hide tags from the mapped preview');
      assert.match(predictions[0].holonId, /^[a-f0-9-]{36}$/i);
      await page.locator('#im-previews').getByText(/Analytical Engine kit/).first().waitFor();

      const report = await action('im-import', 'POST', source + '/import', /Importing and replicating/);
      assert.equal(report.recordsRead, 4);
      assert.equal(report.holonsCreated, 4);
      assert.equal(report.firstImportedHolonId, predictions[0].holonId, 'WEB4 must return the persisted holon ID in the import receipt');
      assert.equal(report.recordsFailed, 0);
      await page.waitForFunction(() => !document.querySelector('#im-verify').disabled);
      const repeated = await action('im-import', 'POST', source + '/import', /Importing and replicating/);
      assert.equal(repeated.recordsRead, 4);
      assert.equal(repeated.holonsCreated, 0);
      assert.equal(repeated.holonsUpdated + repeated.holonsUnchanged, 4);
      assert.equal(repeated.firstImportedHolonId, report.firstImportedHolonId, 'Repeated import must return the same persisted holon ID');
      assert.equal(repeated.recordsFailed, 0);
      await page.waitForFunction(() => !document.querySelector('#im-verify').disabled);
      const expectedProviders = await page.locator('#fo-provider option').allTextContents();
      assert.ok(expectedProviders.length >= 3);
      const probes = [];
      const collect = reply => {
        if (reply.url() === origin + '/api/data/load-holon' && reply.request().method() === 'POST')
          probes.push(reply);
      };
      page.on('response', collect);
      try {
        await page.locator('#im-verify').click();
        await page.locator('#im-copies tbody tr').first().waitFor();
      } finally { page.off('response', collect); }
      assert.ok(probes.length >= expectedProviders.length && probes.length <= expectedProviders.length * 4);
      const confirmed = new Set();
      for (const reply of probes) {
        const request = reply.request().postDataJSON();
        assert.equal(request.id, repeated.firstImportedHolonId);
        assert.equal(request.autoFailOverMode, 'OFF');
        assert.equal(request.autoLoadBalanceMode, 'OFF');
        assert.ok(expectedProviders.includes(request.providerType));
        const record = (await reply.json()).result?.result;
        if (!record) continue;
        assert.equal(reply.status(), 200);
        assert.equal(record.id, repeated.firstImportedHolonId);
        const metadata = record.metaData ?? record.metadata;
        assert.equal(metadata.title, 'Analytical Engine kit');
        assert.ok(!Object.hasOwn(metadata, 'tags'), 'The imported replica retained an excluded native field');
        assert.equal(record.createdByAvatarId, owner.avatarId);
        assert.equal(record.isPublic, false);
        confirmed.add(request.providerType);
      }
      assert.deepEqual([...confirmed].sort(), [...expectedProviders].sort());
      assert.equal(await page.locator('#im-copies').getByText('STORED', { exact: true }).count(), expectedProviders.length);
      await auditOwnerState(page, 'import-demo-results');

      await sourcePicker.selectOption('customers');
      await page.locator('#im-virtual-fields').fill('name=name,tier=tier');
      const mapping = await action('im-save-virtual', 'POST',
        origin + '/api/native-data/MongoDBOASIS/virtual-mappings/prepare', /Creating mapping/);
      assert.equal(mapping.createdByAvatarId, owner.avatarId);
      assert.equal(mapping.isPublic, false);
      await page.locator('#im-virtual-note').filter({ hasText: 'Mapping ' + mapping.id + ' saved' }).waitFor();

      await page.locator('[data-tab=cql]').click();
      const sqlDisclosure = page.locator('#cql-text-editor');
      if (!(await sqlDisclosure.evaluate(node => node.open))) await sqlDisclosure.locator('summary').first().click();
      await action('cql-list-mappings', 'POST', origin + '/api/data/query-cql/projection', /Loading mappings/);
      await page.locator('#cql-saved-mapping').selectOption(mapping.id);
      assert.equal(await page.locator('#cql-virtual-mapping').inputValue(), mapping.id);
      await action('cql-virtual-example', 'POST', origin + '/api/data/query-cql/sql', /Compiling the virtual query/);
      await page.waitForFunction(() => document.querySelector('#cql-text').value.includes("metadata.tier = 'gold'"));
      const mapped = await action('cql-run-text', 'POST', origin + '/api/data/query-cql/projection/mixed', /Compiling|Executing/);
      assert.ok(JSON.stringify(mapped).includes('Ada Lovelace'), 'The saved mapping must query the same gold customer through the real WEB4 SQL path');
      const snapshot = page.locator('#cql-results tbody tr').filter({ hasText: 'Ada Lovelace' }).getByRole('button', { name: 'Save snapshot' });
      const snapshotUrl = origin + '/api/native-data/virtual-mappings/snapshot/prepare';
      const saveUrl = origin + '/api/data/save-holon';
      let releaseSnapshot;
      const heldSnapshot = new Promise(resolve => { releaseSnapshot = resolve; });
      let resolveLostSave;
      const lostSave = new Promise(resolve => { resolveLostSave = resolve; });
      await page.route(saveUrl, async route => {
        await heldSnapshot;
        try {
          const reply = await route.fetch();
          resolveLostSave({ status: reply.status(), body: route.request().postDataJSON(),
            key: await route.request().headerValue('idempotency-key') });
        } catch (error) {
          resolveLostSave({ error });
        } finally {
          await route.abort('failed');
        }
      }, { times: 1 });
      const preparedSnapshot = page.waitForResponse(reply => reply.url() === snapshotUrl && reply.request().method() === 'POST');
      try {
        await snapshot.click();
        const preparedReply = await preparedSnapshot;
        assert.equal(preparedReply.status(), 200, 'WEB4 must prepare the selected virtual row through the fixed route');
        const selection = preparedReply.request().postDataJSON();
        assert.equal(selection.mappingId, mapping.id);
        await page.locator('#sandbox-wait-message').filter({ hasText: 'Saving the private snapshot…' }).waitFor();
        await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
        assert.ok(await snapshot.isDisabled(), 'Snapshot saving must disable the action while WEB4 responds');
      } finally { releaseSnapshot(); }
      const lost = await lostSave;
      assert.ifError(lost.error);
      assert.equal(lost.status, 200, 'The first save committed on WEB4 before the browser lost its response');
      const retrySnapshot = page.locator('#sandbox-retry');
      await retrySnapshot.waitFor({ state: 'visible' });
      const retryReply = page.waitForResponse(reply => reply.url() === saveUrl && reply.request().method() === 'POST');
      await retrySnapshot.click();
      const committedSnapshot = await retryReply;
      assert.equal(committedSnapshot.status(), 200);
      assert.deepEqual(committedSnapshot.request().postDataJSON(), lost.body);
      assert.equal(await committedSnapshot.request().headerValue('idempotency-key'), lost.key);
      await page.locator('#cql-results').getByRole('button', { name: 'Snapshot saved' }).waitFor();
      const snapshotId = lost.body.holon.id;
      const authority = lost.body.providerType;
      assert.match(snapshotId, /^[a-f0-9-]{36}$/i);
      assert.ok(authority, 'The snapshot save must name the storing provider');
      const [snapshotCopy] = await readReplicas(owner, snapshotId, 1, authority);
      assert.equal(snapshotCopy.id, snapshotId);
      assert.equal(snapshotCopy.createdByAvatarId, owner.avatarId);
      assert.equal(snapshotCopy.isPublic, false);
      assert.equal(snapshotCopy.metadata.name, 'Ada Lovelace');
      assert.deepEqual(await readReplicas(visitor, snapshotId, 0, authority), []);
      await page.locator('#cql-virtual-mapping').clear();

      for (const example of [
        { provider: 'SQLLiteDBOASIS', bindings: 'name=name,country=country',
          button: 'cql-sqlite-virtual-example', text: 'AS Supplier', wanted: 'Babbage & Sons' },
        { provider: 'Neo4jOASIS', bindings: 'name=name,tier=tier',
          button: 'cql-neo-virtual-example', text: 'AS Member', wanted: 'Grace Hopper' }
      ]) {
        await page.locator('[data-tab=import]').click();
        const nativeUrl = origin + '/api/native-data/' + example.provider;
        const listing = page.waitForResponse(reply => reply.url() === nativeUrl + '/sources' && reply.request().method() === 'GET');
        await page.locator('#im-provider').selectOption(example.provider);
        const sourcesReply = await listing;
        assert.equal(sourcesReply.status(), 200);
        const sources = (await sourcesReply.json()).result;
        assert.equal(sources.length, 1);
        await page.locator('#im-source').selectOption(sources[0].name);
        await page.locator('#im-virtual-fields').fill(example.bindings);
        const definition = await action('im-save-virtual', 'POST', nativeUrl + '/virtual-mappings/prepare', /Creating mapping/);
        assert.equal(definition.createdByAvatarId, owner.avatarId);
        assert.equal(definition.isPublic, false);
        await page.locator('#im-virtual-note').filter({ hasText: 'Mapping ' + definition.id + ' saved' }).waitFor();

        await page.locator('[data-tab=cql]').click();
        await action('cql-list-mappings', 'POST', origin + '/api/data/query-cql/projection', /Loading mappings/);
        await page.locator('#cql-saved-mapping').selectOption(definition.id);
        await action(example.button, 'POST', origin + '/api/data/query-cql/sql', /Compiling the virtual query/);
        await page.waitForFunction(text => document.querySelector('#cql-text').value.includes(text), example.text);
        const rows = await action('cql-run-text', 'POST', origin + '/api/data/query-cql/projection/mixed', /Compiling|Executing/);
        assert.ok(JSON.stringify(rows).includes(example.wanted), example.provider + ' must return the mapped demo row');
        await page.locator('#cql-virtual-mapping').clear();
      }



      await openDemo(visitor.page);
      const listing = visitor.page.waitForResponse(reply => reply.url() === sourcesUrl && reply.request().method() === 'GET');
      await visitor.page.locator('#im-sources').click();
      const foreign = await listing;
      assert.equal(foreign.status(), 200);
      assert.deepEqual((await foreign.json()).result, [], 'The visitor must not see the owner’s demo sources');
      await visitor.page.waitForFunction(() => !document.querySelector('#im-sources').disabled);
      assert.deepEqual(await visitor.page.locator('#im-source option').allTextContents(), ['No sources yet']);
      for (const control of ['im-preview', 'im-import', 'im-save-mapping']) {
        assert.ok(await visitor.page.locator('#' + control).isDisabled(),
          control + ' must stay disabled for an unseeded visitor');
      }
      assert.equal(await visitor.page.locator('#im-previews').getByText('Analytical Engine kit', { exact: true }).count(), 0);
      for (const provider of expectedProviders)
        assert.deepEqual(await readReplicas(visitor, repeated.firstImportedHolonId, 0, provider), []);
    }

    async function assertOrmJourney({ page }) {
      await page.locator('[data-tab=cosmic]').click();
      const endpoints = ['save-holon', 'load-holon', 'load-holons-for-parent', 'load-holon-by-metadata'];
      const stages = [/Saving the bookshelf/, /Loading the bookshelf/, /Loading books by parent ID/, /Finding the bookshelf by metadata/];
      let shelfId;
      for (const [index, endpoint] of endpoints.entries()) {
        const url = origin + '/api/data/' + endpoint;
        const control = page.locator('#orm-run-' + index);
        const retry = page.locator('#sandbox-retry');
        let dropped;
        if (index === 0) {
          await page.route(url, route => {
            dropped = route.request();
            return route.abort('failed');
          }, { times: 1 });
          await control.click();
          await retry.waitFor({ state: 'visible' });
        }
        let release;
        const waiting = new Promise(resolve => { release = resolve; });
        await page.route(url, async route => { await waiting; await route.continue(); }, { times: 1 });
        const reply = page.waitForResponse(response => response.url() === url && response.request().method() === 'POST');
        try {
          if (dropped) {
            page.once('dialog', dialog => dialog.accept());
            await retry.click();
          } else {
            await control.click();
          }
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), stages[index]);
          assert.ok(await control.isDisabled(), 'ORM action must be disabled while waiting');
        } finally { release(); }
        const response = await reply;
        assert.ok(response.ok(), 'ORM ' + endpoint + ' HTTP ' + response.status());
        const envelope = await response.json();
        const payload = envelope.result;
        assert.equal(payload?.isError, false, 'ORM ' + endpoint + ' failed');
        if (index === 0) {
          assert.ok(dropped, 'The first bookshelf request must be interrupted before Retry');
          assert.deepEqual(response.request().postDataJSON(), dropped.postDataJSON());
          assert.equal(await response.request().headerValue('idempotency-key'),
            await dropped.headerValue('idempotency-key'));
          assert.equal(payload.isSaved, true, 'ORM graph save was not acknowledged');
          assert.match(payload.result.id, /^[0-9a-f-]{36}$/i);
          shelfId = payload.result.id;
        } else if (index === 2) {
          assert.deepEqual(payload.result.map(book => book.name).sort(), ['Dune', 'Neuromancer']);
        } else {
          assert.equal(payload.result.id, shelfId);
          if (index === 1) assert.deepEqual(payload.result.children.map(book => book.name).sort(), ['Dune', 'Neuromancer']);
        }
        await page.locator('#orm-out-' + index + ' .ok').waitFor({ state: 'visible' });
      }
      await auditOwnerState(page, 'cosmic-results');
      await page.locator('[data-tab=hyperdrive]').click();
      return shelfId;
    }

    const owner = await session(true);
    const auditOwnerState = async (page, state) => {
      if (visualReview && page === owner.page) await auditResult(page, state, screenshots, visualFailures);
    };
    let urbitIds;
    let privateUrbit;
    let coreStorage, nativeGuidFederation;
    const id = randomUUID();
    let visitorId;
    let version;
    const publicSources = {};
    const publicFailures = [];
    const failedPublicStages = {};
    const failedPublicQueries = {};
    async function readNativeKeySql({ page }, profile) {
      const key = profile.metadataKey === null ? 'Id' : 'metadata.' + profile.metadataKey;
      const value = profile.keys[0].replace(/'/g, "''");
      const endpoint = '/api/data/query-cql/sql';
      await page.locator('[data-tab="cql"]').click();
      await page.locator('#cql-text-editor').evaluate(editor => { editor.open = true; });
      await page.locator('#cql-text').fill("SELECT * FROM " + profile.provider + " WHERE " + key + " = '" + value + "' LIMIT 1");
      assert.deepEqual(JSON.parse(await page.locator('#cql-text-parameters').inputValue()), {});
      const response = page.waitForResponse(reply => reply.url() === origin + endpoint
        && reply.request().method() === 'POST');
      await page.locator('#cql-compile').click();
      const reply = await response;
      const responseBody = await reply.json();
      if (reply.status() !== 200)
        throw cqlFailure(endpoint, reply.status(), responseBody?.result?.errorCode ?? responseBody?.errorCode);
      const compiled = responseBody.result;
      assert.equal(compiled?.path, 'data/query-cql');
      assert.equal(compiled?.body?.provider, profile.provider);
      await page.waitForFunction(expected => JSON.stringify(JSON.parse(document.querySelector('#cql-request').value))
        === JSON.stringify(expected), compiled.body);
      const rows = await queryRows(page, '/api/data/query-cql');
      assertPublicKeys(rows, profile, 1);
      if (matrix) {
        await page.locator('#cql-provider').selectOption(profile.provider);
        await page.locator('#cql-preset').selectOption('host:public-records');
        const editor = page.locator('#cql-text');
        const keyedQuery = await editor.inputValue();
        await page.locator('#cql-load-text-example').click();
        const publicQuery = await editor.inputValue();
        assert.match(publicQuery, /^SELECT\b/i);
        assert.ok(publicQuery.includes(profile.provider), 'Public sample must target the selected provider');
        assert.notEqual(publicQuery, keyedQuery, 'Public sample must replace the previously entered keyed query');
        assert.deepEqual(JSON.parse(await page.locator('#cql-text-parameters').inputValue()), {});
        const publicRows = await queryRows(page, '/api/data/query-cql', '#cql-run-text');
        assertPublicKeys(publicRows, profile, 3);
      }
      return { source: profile.provider, field: key, rows: rows.length };
    }
    async function readSqlFederation({ page }, record, providers = allProviders) {
      const endpoint = '/api/data/query-cql/sql';
      const sql = "SELECT * FROM " + providers.join(', ') + " WHERE Id = '" + record + "'"
        + (providers === allProviders ? ' ORDER BY Id' : '') + ' LIMIT ' + providers.length;
      const request = page.waitForResponse(reply => reply.url() === origin + endpoint
        && reply.request().method() === 'POST');
      const result = await page.evaluate(query => call('POST', 'data/query-cql/sql', { query, execute: true }), sql);
      const reply = await request;
      assert.equal(reply.status(), 200, 'The backend SQL federation endpoint failed');
      assert.equal(await reply.headerValue('x-oasis-cql-path'), 'data/query-cql/federation');
      assert.equal(result.isError, false);
      assert.ok(Array.isArray(result.result?.rows), 'Backend SQL federation did not return rows');
      const executed = result.result.rows.map(item => item.selected);
      await page.locator('[data-tab="cql"]').click();
      await page.locator('#cql-text-editor').evaluate(editor => { editor.open = true; });
      await page.locator('#cql-text').fill(sql);
      assert.deepEqual(JSON.parse(await page.locator('#cql-text-parameters').inputValue()), {});
      const requests = [];
      const federationEndpoint = '/api/data/query-cql/federation';
      const countRequest = request => {
        if (request.method() === 'POST' && [origin + endpoint, origin + federationEndpoint].includes(request.url()))
          requests.push(request);
      };
      page.on('request', countRequest);
      let rendered;
      try {
        rendered = await queryRows(page, federationEndpoint, '#cql-run-text');
        await page.waitForFunction(() => !document.querySelector('#cql-run-text').disabled);
      } finally {
        page.off('request', countRequest);
      }
      assert.deepEqual(requests.map(request => request.url()), [origin + endpoint, origin + federationEndpoint],
        'Run SQL must compile once and execute the compiled federation request once');
      assert.equal(requests[0].postDataJSON().execute, false);
      assert.deepEqual(rendered.map(item => item.selected), executed,
        'SQL written in the browser must render the exact backend SQL result');
      return executed;
    }

    async function warmOwnedAsk(page, providers, publicExample = false) {
      const bridge = new URL(process.env.OASIS_SANDBOX_OLLAMA_WARM_URL);
      assert.equal(bridge.protocol, 'http:');
      assert.equal(bridge.hostname, '127.0.0.1');
      const catalogue = await page.evaluate(() => call('GET', 'data/query-cql/providers'));
      assert.ok(Array.isArray(catalogue.result) && catalogue.result.some(source => source.available));
      const sourceRoot = process.env.OASIS_SANDBOX_API_SOURCE_ROOT;
      assert.ok(sourceRoot && path.isAbsolute(sourceRoot), 'Use the pinned WEB4 API source checkout');
      const webApi = path.join(sourceRoot, 'ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Services/Cql');
      const compiler = await fs.readFile(path.join(webApi, 'CqlTextCompiler.cs'), 'utf8');
      const promptName = publicExample ? 'SystemPromptScript' : 'PointLookupPromptScript';
      const compiled = compiler.match(new RegExp(String.raw`private const string ${promptName} = @"([\s\S]*?)";\r?\n`));
      assert.ok(compiled, 'The owned fixture must use the shipped WEB4 Ask prompt');
      const vm = require('node:vm');
      const context = vm.createContext({ sourcesJson: JSON.stringify(catalogue.result),
        pointProvidersJson: JSON.stringify(providers), only: providers[0], example: publicExample, mappingId: '' });
      for (const filename of ['cql-text.js', 'cql-ask.js'])
        vm.runInContext(await fs.readFile(path.join(webApi, 'Text', filename), 'utf8'), context);
      const content = vm.runInContext(compiled[1].replace(/""/g, '"'), context);
      assert.equal(typeof content, 'string');
      assert.ok(publicExample ? content.includes('For this public example') && content.length <= 3500
        : content.includes('For this ID lookup') && content.length <= 1400);
      const health = await fetch(new URL('/api/tags', bridge), { signal: AbortSignal.timeout(10000) });
      assert.equal(health.status, 200, 'The owned Ollama bridge did not reach the model runtime');
      const started = Date.now();
      const response = await fetch(new URL('/v1/chat/completions', bridge), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'llama3.2', messages: [
          { role: 'system', content }, { role: 'user', content: 'Say hello.' },
        ], max_tokens: 1, temperature: 0, stream: false })
      }).catch(error => {
        throw new Error('Owned Ollama canonical-prompt warm-up failed after ' + Math.round((Date.now() - started) / 1000)
          + 's for ' + content.length + ' characters (' + error.name + ')');
      });
      assert.equal(response.status, 200, 'The pinned runner model failed to warm with the canonical system prompt');
      const warm = await response.json();
      assert.ok(Number.isSafeInteger(warm.usage?.prompt_tokens) && warm.usage.prompt_tokens > 0
        && warm.choices?.length === 1, 'The real model did not acknowledge the warm request');
      return warm.usage.prompt_tokens;
    }

    async function readAskFederation({ page }, record, providers = allProviders, prefilled = false) {
      const endpoint = '/api/data/query-cql/ask';
      const warmPromptTokens = await warmOwnedAsk(page, providers);
      await page.locator('[data-tab=cql]').click();
      const textEditor = page.locator('#cql-text-editor');
      if (!(await textEditor.evaluate(element => element.open))) await textEditor.locator('summary').first().click();
      const parameterInput = page.locator('#cql-text-parameters');
      const parameterDisclosure = parameterInput.locator('xpath=ancestor::details[1]');
      if (!(await parameterDisclosure.evaluate(element => element.open))) await parameterDisclosure.locator('summary').first().click();
      await parameterInput.fill('{"previousQuery":true}');
      await page.locator('[data-tab="ask"]').click();
      const selected = page.locator('#ask-point-lookup-providers');
      if (prefilled) {
        assert.ok((await page.locator('#ask-question').inputValue()).includes(record));
        assert.deepEqual((await selected.evaluate(el => Array.from(el.selectedOptions, option => option.value))).sort(), [...providers].sort());
      } else {
        const disclosure = selected.locator('..');
        if (!(await disclosure.evaluate(element => element.open))) await disclosure.locator('summary').click();
        assert.equal((await selected.selectOption(providers)).length, providers.length);
        await page.locator('#ask-question').fill(
          'Show all fields for the record whose ID is ' + record + ' in ' + providers.join(', ') +
          '. Keep one copy per provider and return up to ' + providers.length + ' copies.');
      }
      const response = page.waitForResponse(reply => reply.url() === origin + endpoint
        && reply.request().method() === 'POST', { timeout: 185000 });
      const generate = page.locator('#ask-generate');
      const retry = page.locator('#sandbox-retry');
      let releaseDraft, firstDraftKey;
      if (matrix) {
        const question = page.locator('#ask-question');
        const originalQuestion = await question.inputValue();
        let releaseObsolete;
        const held = new Promise(resolve => { releaseObsolete = resolve; });
        await page.route(origin + endpoint, async route => {
          await held;
          await route.abort();
        }, { times: 1 });
        const isDraft = request => request.url() === origin + endpoint && request.method() === 'POST';
        try {
          await Promise.all([
            page.waitForRequest(isDraft, { timeout: 15000 }),
            generate.click({ timeout: 15000 })
          ]);
          const cancelled = page.waitForEvent('requestfailed', { predicate: isDraft, timeout: 15000 });
          await question.fill(originalQuestion + ' Show only the matching record.');
          await cancelled;
          await page.waitForFunction(() => !document.querySelector('#ask-generate').disabled);
          assert.equal(await page.locator('#ask-draft').textContent(), '');
          assert.ok(await page.locator('#ask-preview').isDisabled());
          assert.ok(await retry.isHidden(), 'Changing the question must not offer to retry the obsolete draft');
          await question.fill(originalQuestion);
        } finally {
          releaseObsolete();
        }
        await page.route(origin + endpoint, route => {
          firstDraftKey = route.request().headers()['idempotency-key'];
          return route.abort('failed');
        }, { times: 1 });
        await generate.click();
        await retry.waitFor({ state: 'visible' });
        assert.match(await page.locator('#sandbox-wait-message').innerText(), /Could not reach WEB4/);
        assert.ok(await generate.isEnabled(), 'Ask must recover after a transport failure');
        assert.ok(await page.locator('#ask-preview').isDisabled(), 'A failed draft cannot be previewed');
        assert.match(firstDraftKey, /^[a-f0-9-]{36}$/i);
        const pending = new Promise(resolve => { releaseDraft = resolve; });
        await page.route(origin + endpoint, async route => { await pending; await route.continue(); }, { times: 1 });
      }
      try {
        if (releaseDraft) {
          page.once('dialog', dialog => dialog.accept());
          await retry.click();
          await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          assert.match(await page.locator('#sandbox-wait-message').innerText(), /Drafting.*WEB6/);
          assert.ok(await generate.isDisabled(), 'Ask must disable Draft query while the real model is pending');
        } else {
          await generate.click();
        }
      } finally { releaseDraft?.(); }
      const reply = await response;
      if (matrix) assert.equal(reply.request().headers()['idempotency-key'], firstDraftKey,
        'Ask Retry must reuse the original request identity');
      const body = await reply.json().catch(() => null);
      if (reply.status() !== 200) {
        const error = cqlFailure(endpoint, reply.status(), body?.result?.errorCode ?? body?.errorCode);
        const message = body?.result?.message ?? body?.message ?? '';
        const reasons = [
          ['remaining daily AI token allowance', 'daily token allowance'],
          ['Free AI drafting is temporarily unavailable', 'free route unavailable'],
          ['could not confirm usage', 'usage settlement'],
          ['did not answer in time', 'WEB6 deadline'],
          ['WEB6 could not be reached', 'WEB6 connectivity'],
          ['WEB6 returned no CQL statement', 'empty model response'],
          ['The drafted statement is not valid CQL', 'model produced invalid CQL'],
        ];
        const reason = reasons.find(([phrase]) => message.includes(phrase))?.[1];
        if (reason) error.message += ' (' + reason + ')';
        throw error;
      }
      await page.waitForFunction(() => document.querySelector('#ask-preview').disabled === false);
      await auditOwnerState(page, 'ask-draft');
      await page.locator('#ask-preview').click();
      await page.locator('#panel-cql').waitFor({ state: 'visible' });
      assert.deepEqual(JSON.parse(await parameterInput.inputValue()), {}, 'The Ask draft must replace parameters from the previous SQL query');
      await page.getByText('POST /api/data/query-cql/federation', { exact: true }).waitFor();
      const rows = await queryRows(page, '/api/data/query-cql/federation');
      return { copies: rows.map(item => item.selected), warmPromptTokens };
    }

    async function verifyPublicNativeAsk({ page }, profile) {
      const field = profile.metadataKey === null ? 'Id' : 'metadata.' + profile.metadataKey;
      if (profile.metadataKey !== null) assert.match(profile.metadataKey, /^[A-Za-z][A-Za-z0-9_]*$/);
      const warmPromptTokens = await warmOwnedAsk(page, [profile.provider], true);
      await page.locator('[data-tab="ask"]').click();
      await page.locator('#ask-example-provider').selectOption(profile.provider);
      await page.locator('#ask-use-example').click();
      const question = await page.locator('#ask-question').inputValue();
      const keys = profile.keys.filter(key => question.includes("'" + key.replace(/'/g, "''") + "'"));
      if (['MapboxOASIS', 'ConnextOASIS'].includes(profile.provider))
        assert.deepEqual(keys, profile.keys, 'The reviewed example must name every fixture key');
      else
        assert.ok(keys.length > 0, 'The public example should name actual fixture keys');
      const asked = page.waitForResponse(reply => reply.url() === origin + '/api/data/query-cql/ask'
        && reply.request().method() === 'POST', { timeout: 125000 });
      await page.locator('#ask-generate').click();
      const reply = await asked;
      assert.deepEqual(reply.request().postDataJSON(), { question, execute: false, provider: profile.provider, publicExample: true });
      const askBody = await reply.json().catch(() => null);
      if (reply.status() !== 200)
        throw cqlFailure('/api/data/query-cql/ask', reply.status(), askBody?.result?.errorCode ?? askBody?.errorCode);
      const statement = askBody?.result?.sql;
      assert.ok(typeof statement === 'string' && statement.trim());
      await page.waitForFunction(() => !document.querySelector('#ask-preview').disabled);
      const compiled = page.waitForResponse(response => response.url() === origin + '/api/data/query-cql/sql'
        && response.request().method() === 'POST' && response.request().postDataJSON()?.execute === false);
      await auditOwnerState(page, 'ask-native-draft');
      await page.locator('#ask-preview').click();
      const compilation = await compiled;
      assert.equal(compilation.status(), 200);
      assert.equal(compilation.request().postDataJSON().query, statement);
      await page.waitForFunction(text => document.querySelector('#cql-text').value === text, statement);
      await page.getByText('POST /api/data/query-cql', { exact: true }).waitFor();
      const rows = await queryRows(page, '/api/data/query-cql');
      assertPublicKeys(rows, { ...profile, keys }, keys.length);
      return { source: profile.provider, field, rows: rows.length, warmPromptTokens,
        keys: rows.map(row => profile.metadataKey === null ? row.id : row.metadata[profile.metadataKey]).sort(),
        web6Digest: process.env.OASIS_SANDBOX_ASK_WEB6_DIGEST };
    }

    async function verifyNativeGuidFederation({ page }) {
      const names = publicProfiles.some(profile => profile.provider === 'PostgreSQLOASIS')
        ? { ElasticsearchOASIS: 'Owned Elasticsearch record 1', PostgreSQLOASIS: 'Owned postgres record 1' }
        : { LocalFileOASIS: 'LocalFile teaching row 1' };
      const providers = names.PostgreSQLOASIS ? Object.keys(names) : ['LocalFileOASIS', 'ReservoirOASIS'];
      assert.deepEqual(publicProfiles.map(profile => profile.provider).sort(), providers);
      const record = publicProfiles.find(profile => profile.provider === providers[0]).keys[0];
      assert.equal(publicProfiles.find(profile => profile.provider === providers[1]).keys[0], record);
      const exact = copies => {
        assert.deepEqual(copies.map(copy => copy.provider).sort(), providers);
        for (const copy of copies) {
          assert.equal(copy.row.id, record);
          assert.equal(copy.row.isPublic, true);
        }
        for (const [provider, name] of Object.entries(names))
          assert.equal(copies.find(copy => copy.provider === provider).row.name, name);
        if (providers.includes('ReservoirOASIS'))
          assert.equal(copies.find(copy => copy.provider === 'ReservoirOASIS').row.metadata?.ReservoirTokenId, '91');
      };
      await page.locator('[data-tab="cql"]').click();
      await page.locator('#cql-preset').selectOption('federation');
      const body = { scope: 'Named', providers, identityMode: 'PreserveCopies', take: 2,
        maximumProviderAttempts: 2, source: { orderBy: 'None', take: 2, includeMetadata: true,
          filters: [{ field: 'Id', scalar: 'Guid', operator: 'Equal', value: record }] } };
      await page.locator('#cql-request').fill(JSON.stringify(body));
      exact((await queryRows(page, '/api/data/query-cql/federation')).map(copy => copy.selected));
      exact(await readSqlFederation({ page }, record, providers));
      const receipt = { providers, typedCqlCopies: 2, sqlCopies: 2 };
      if (process.env.OASIS_SANDBOX_BROWSER_ASK === 'true') {
        const { copies, warmPromptTokens } = await readAskFederation({ page }, record, providers);
        exact(copies);
        receipt.warmPromptTokens = warmPromptTokens;
        const web6Digest = process.env.OASIS_SANDBOX_ASK_WEB6_DIGEST;
        assert.match(web6Digest ?? '', /^sha256:[a-f0-9]{64}$/);
        receipt.askCopies = 2;
        receipt.web6Digest = web6Digest;
      }
      return receipt;
    }

    async function readTypedSqlServerCohort({ page }, record, providers) {
      const body = { scope: 'Named', providers, identityMode: 'PreserveCopies',
        take: providers.length, maximumProviderAttempts: providers.length,
        source: { orderBy: 'None', includeMetadata: true, take: 1,
          filters: [{ field: 'Id', scalar: 'Guid', operator: 'Equal', value: record }] } };
      await page.locator('[data-tab="cql"]').click();
      await page.locator('#cql-preset').selectOption('federation');
      await page.locator('#cql-request').fill(JSON.stringify(body));
      return (await queryRows(page, '/api/data/query-cql/federation')).map(item => item.selected);
    }

    async function verifyVisibleRouting(owner, visitor, prepared = null) {
      const page = owner.page;
      const additionalStore = process.env.OASIS_SANDBOX_BROWSER_ROUTING_STORE;
      const routingProviders = additionalStore && additionalStore !== 'none' ? [...allProviders, additionalStore] : allProviders;
      let demoName = title + ' routing';
      let routedRecordId;
      if (prepared) {
        if (prepared.privateRecord) {
          await page.getByRole('tab', { name: 'Failover & Replication' }).click();
          await page.getByText('Use an existing private holon', { exact: true }).click();
          await page.locator('#fo-private-id').fill(prepared.copies[0].id);
        } else {
          await page.locator('[data-tab="cql"]').click();
        }
        const direct = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/data/load-holon'
          && reply.request().method() === 'POST');
        if (prepared.privateRecord) await page.locator('#fo-private-load').click();
        else {
          const target = page.getByRole('button', { name: 'TRY HYPERDRIVE ON MY ' + prepared.provider + ' COPY' });
          let releaseCopy;
          const pending = new Promise(resolve => { releaseCopy = resolve; });
          await page.route(origin + '/api/data/load-holon', async route => { await pending; await route.continue(); }, { times: 1 });
          try {
            await target.click();
            await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
            assert.match(await page.locator('#sandbox-wait-message').innerText(), /Checking the prepared copy/);
            assert.ok(await page.locator('#cql-route-copy').isDisabled(), 'Routing must remain disabled while the exact copy is read');
          } finally { releaseCopy(); }
        }
        const response = await direct;
        const receipt = await response.json();
        const id = response.request().postDataJSON().id;
        const exact = prepared.copies.find(copy => copy.id === id);
        assert.ok(exact, 'The routing control must use an acknowledged original-owner copy');
        assert.equal(response.status(), 200);
        assert.equal(receipt.result.result.id, exact.id);
        assert.equal(receipt.result.result.name, exact.name);
        assert.equal(receipt.result.result.createdByAvatarId, owner.avatarId);
        assert.equal(receipt.result.result.isPublic, false);
        demoName = exact.name;
        routedRecordId = exact.id;
      } else {
        await page.getByRole('tab', { name: 'Failover & Replication' }).click();
        await page.locator('#fo-name').fill(demoName);
        const write = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/data/save-holon'
          && reply.request().method() === 'POST');
        const save = page.locator('#fo-save');
        let releaseReplica;
        if (matrix) {
          const pending = new Promise(resolve => { releaseReplica = resolve; });
          await page.route(origin + '/api/data/load-holon', async route => {
            await pending;
            await route.continue();
          }, { times: 1 });
        }
        let saved;
        try {
          await save.click();
          saved = await write;
          if (releaseReplica) {
            const stage = page.locator('#fo-save-note').filter({ hasText: /Checking the copy on .+\(1 of .+, attempt 1 of 4\)/ });
            await stage.waitFor({ state: 'visible' });
            const stageText = await stage.innerText();
            assert.ok(routingProviders.some(provider => stageText.includes('on ' + provider + ' (')));
            assert.ok(await save.isDisabled(), 'Save must remain disabled during replica checks');
            await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
          }
        } finally { releaseReplica?.(); }
        assert.equal(saved.status(), 200, 'The visible replication save failed');
        const envelope = await saved.json();
        routedRecordId = envelope.result?.result?.id;
        assert.match(routedRecordId ?? '', /^[a-f0-9-]{36}$/i);
      }
      assert.deepEqual((await page.locator('#fo-provider option').allTextContents()).sort(), [...routingProviders].sort());
      for (const provider of routingProviders) {
        const row = page.locator('#fo-copies tbody tr').filter({ hasText: provider });
        await row.getByText('STORED', { exact: true }).waitFor({ timeout: 30000 });
        assert.equal(await row.getByText(demoName, { exact: true }).count(), 1);
      }

      const failoverSources = [];
      for (const provider of routingProviders) {
        await page.locator('#fo-provider').selectOption(provider);
        try {
          const offline = page.locator('#fo-offline');
          let releaseOffline, releaseStatus;
          if (matrix) {
            const url = origin + '/api/sandbox/providers/' + provider + '/offline?seconds=60';
            const pending = new Promise(resolve => { releaseOffline = resolve; });
            const pendingStatus = new Promise(resolve => { releaseStatus = resolve; });
            await page.route(url, async route => { await pending; await route.continue(); }, { times: 1 });
            await page.route(origin + '/api/sandbox/faults', async route => {
              await pendingStatus;
              await route.continue();
            }, { times: 1 });
          }
          try {
            await offline.click();
            if (releaseOffline) {
              const message = page.locator('#sandbox-wait-message');
              await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
              assert.equal(await message.innerText(), 'Taking ' + provider + ' offline…');
              const online = page.locator('#fo-online');
              assert.ok(await offline.isDisabled() && await online.isDisabled(),
                'Both fault controls must be disabled while an outage request is pending');
              releaseOffline();
              await message.filter({ hasText: 'Checking provider status…' }).waitFor({ timeout: 125000 });
              assert.ok(await offline.isDisabled() && await online.isDisabled(),
                'Both fault controls must stay disabled while WEB4 checks the provider status');
            }
          } finally {
            releaseOffline?.();
            releaseStatus?.();
          }
          await page.locator('#fo-faults').getByText(new RegExp(provider + ' OFFLINE')).waitFor();
          await visitor.page.getByRole('tab', { name: 'HyperDrive Live' }).click();
          const visitorStatus = visitor.page.waitForResponse(reply =>
            new URL(reply.url()).pathname === '/api/sandbox/faults' && reply.request().method() === 'GET');
          await visitor.page.getByRole('tab', { name: 'Failover & Replication' }).click();
          const visitorFaults = await visitorStatus;
          await visitor.page.locator('#fo-faults').getByText('All providers online', { exact: true }).waitFor();
          assert.equal(visitorFaults.status(), 200);
          const visitorState = await visitorFaults.json();
          assert.equal(visitorState.isError, false);
          assert.deepEqual(visitorState.result, {}, 'A demo fault crossed browser sessions');
          const loadButton = page.locator('#fo-load');
          let releaseLoad;
          if (matrix) {
            const heldLoad = new Promise(resolve => { releaseLoad = resolve; });
            await page.route(origin + '/api/data/load-holon', async route => {
              await heldLoad;
              await route.continue();
            }, { times: 1 });
          }
          const read = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/data/load-holon'
            && reply.request().method() === 'POST', { timeout: 125000 });
          try {
            await loadButton.click();
            if (releaseLoad) {
              await page.locator('#sandbox-wait-message').filter({ hasText: 'Loading the holon with HyperDrive failover…' })
                .waitFor({ timeout: 125000 });
              assert.ok(await page.locator('#sandbox-wait progress').isVisible() && await loadButton.isDisabled(),
                'The failover load must show progress and hold the button disabled');
            }
          } finally { releaseLoad?.(); }
          const loaded = await read;
          const result = (await loaded.json().catch(() => null))?.result;
          const route = JSON.parse(result?.metaData?.hyperDriveRoute || 'null');
          const failover = JSON.parse(result?.metaData?.hyperDriveFailoverDiagnostic || 'null');
          const observed = {
            attempts: failover?.Attempts?.map(attempt => ({ provider: attempt.Provider, errorCode: attempt.ErrorCode })),
            status: loaded.status(),
            requested: route?.RequestedProvider,
            initial: route?.InitialProvider,
            served: route?.ServingProvider,
            succeeded: route?.Succeeded,
            errorCode: result?.errorCode,
          };
          assert.equal(loaded.request().postDataJSON().providerType, provider);
          assert.equal(loaded.request().postDataJSON().id, routedRecordId);
          assert.equal(result?.result?.id, routedRecordId);
          assert.equal(result?.result?.createdByAvatarId, owner.avatarId);
          assert.equal(result?.result?.isPublic, false);
          assert.equal(loaded.status(), 200, JSON.stringify(observed));
          assert.equal(route?.InitialProvider, provider, JSON.stringify(observed));
          assert.ok(routingProviders.includes(route?.ServingProvider) && route.ServingProvider !== provider,
            JSON.stringify(observed));
          await page.locator('#fo-trace').getByText(new RegExp('Failover happened:.*' + provider + ' refused')).waitFor();
          assert.ok((await page.locator('#fo-load-note').textContent()).includes('Loaded "' + demoName + '"'));
          failoverSources.push(provider);
        } finally {
          await page.locator('#fo-online').click();
          await page.locator('#fo-faults').getByText('All providers online', { exact: true }).waitFor();
        }
      }
      await auditOwnerState(page, 'failover-trace');
      let balancedReads;
      if (process.env.OASIS_SANDBOX_BROWSER_BALANCING === 'true') {
        const replies = [];
        const collect = reply => {
          if (reply.url() === origin + '/api/data/load-holon' && reply.request().method() === 'POST' &&
              reply.request().postDataJSON()?.loadBalancingStrategy === 'RoundRobin') replies.push(reply);
        };
        page.on('response', collect);
        try {
          await page.locator('#fo-balance').click();
          await page.locator('#fo-balance-note').getByText(routingProviders.length + ' of ' + routingProviders.length + ' sandbox providers served these reads.', { exact: true }).waitFor();
        } finally { page.off('response', collect); }
        assert.equal(replies.length, routingProviders.length);
        const serving = [];
        for (const reply of replies) {
          assert.equal(reply.status(), 200);
          assert.equal(reply.request().postDataJSON().id, routedRecordId);
          const result = (await reply.json()).result;
          assert.equal(result.result.id, routedRecordId);
          assert.equal(result.result.createdByAvatarId, owner.avatarId);
          assert.equal(result.result.isPublic, false);
          const route = JSON.parse(result.metaData.hyperDriveRoute);
          assert.equal(route.RequestedStrategy, 'RoundRobin');
          assert.equal(route.Succeeded, true);
          serving.push(route.ServingProvider);
        }
        assert.deepEqual([...serving].sort(), [...routingProviders].sort());
        balancedReads = await page.locator('#fo-balance-results tbody tr td:nth-child(2)').allTextContents();
        assert.deepEqual([...balancedReads].sort(), [...routingProviders].sort());
        await auditOwnerState(page, 'failover-balanced-reads');
      }
      let routedLookup;
      if (matrix && (visibleRouting || (prepared && process.env.OASIS_SANDBOX_BROWSER_ASK === 'true'))) {
        assert.equal(process.env.OASIS_SANDBOX_BROWSER_ASK, 'true', 'The owned routing matrix must exercise real WEB6 Ask');
        const endpoint = '/api/data/query-cql/federation';
        const verifyCopies = copies => {
          assert.deepEqual(copies.map(copy => copy.provider).sort(), [...routingProviders].sort());
          for (const copy of copies) {
            assert.equal(copy.row.id, routedRecordId);
            assert.equal(copy.row.name, demoName);
            assert.equal(copy.row.isPublic, false);
            assert.equal(copy.row.createdByAvatarId, owner.avatarId);
          }
        };
        await page.locator('#fo-query-copy').click();
        await page.locator('#panel-cql').waitFor({ state: 'visible' });
        const selectedSql = await page.locator('#cql-text').inputValue();
        assert.ok(selectedSql.includes(routedRecordId));
        const previewUrl = origin + '/api/data/query-cql/sql';
        let releasePreview;
        const pendingPreview = new Promise(resolve => { releasePreview = resolve; });
        await page.route(previewUrl, async route => { await pendingPreview; await route.continue(); }, { times: 1 });
        const previewReply = page.waitForResponse(response => response.url() === previewUrl &&
          response.request().method() === 'POST', { timeout: 125000 });
        const previewButton = page.locator('#cql-compile');
        const runButton = page.locator('#cql-run-text');
        const unexpectedReads = [];
        const observe = request => { if (request.url() === origin + endpoint) unexpectedReads.push(request.method()); };
        page.on('request', observe);
        try {
          try {
            await previewButton.click();
            await page.locator('#sandbox-wait progress').waitFor({ state: 'visible' });
            assert.match(await page.locator('#sandbox-wait-message').innerText(), /Compiling the SQL/);
            assert.ok(await previewButton.isDisabled() && await runButton.isDisabled(),
              'Both SQL actions must be disabled while the real compiler is pending');
          } finally { releasePreview(); }
          const preview = await previewReply;
          assert.ok(preview.ok(), 'WEB4 SQL Preview failed');
          assert.deepEqual(preview.request().postDataJSON(), { query: selectedSql, parameters: {}, execute: false });
          await page.waitForFunction(() => !document.querySelector('#cql-compile').disabled);
          assert.deepEqual(unexpectedReads, [], 'SQL Preview must only compile, without executing the query');
        } finally { page.off('request', observe); }
        verifyCopies((await queryRows(page, endpoint, '#cql-run-text')).map(row => row.selected));
        verifyCopies((await queryRows(page, endpoint, '#cql-run', matrix)).map(row => row.selected));
        await page.locator('[data-tab=failover]').click();
        await page.locator('#fo-ask-copy').click();
        await page.locator('#panel-ask').waitFor({ state: 'visible' });
        const asked = await readAskFederation(owner, routedRecordId, routingProviders, true);
        verifyCopies(asked.copies);
        const draftedQuery = JSON.parse(await page.locator('#cql-request').inputValue());

        await visitor.page.locator('[data-tab=cql]').click();
        await visitor.page.locator('#cql-preset').selectOption('federation');
        await visitor.page.locator('#cql-request').fill(JSON.stringify(draftedQuery));
        assert.deepEqual(await queryRows(visitor.page, endpoint), [], 'The owner Ask draft leaked a private copy');
        assert.deepEqual(await readSqlFederation(visitor, routedRecordId, routingProviders), [],
          'The exact browser SQL lookup leaked a private copy');

        await visitor.page.locator('[data-tab=failover]').click();
        await visitor.page.getByText('Use an existing private holon', { exact: true }).click();
        await visitor.page.locator('#fo-private-id').fill(routedRecordId);
        await visitor.page.locator('#fo-private-load').click();
        await visitor.page.locator('#fo-save-note.err').waitFor({ state: 'visible', timeout: 60000 });
        assert.equal(await visitor.page.locator('#fo-copies').getByText('STORED', { exact: true }).count(), 0);
        assert.ok(await visitor.page.locator('#fo-query-copy').isDisabled());
        assert.ok(await visitor.page.locator('#fo-ask-copy').isDisabled());
        routedLookup = {typedCopies: routingProviders.length, sqlCopies: routingProviders.length,
          askCopies: asked.copies.length, warmPromptTokens: asked.warmPromptTokens, visitorPrivateCopies: 0};
      }
      return { storedCopies: routingProviders, failoverSources, visitorFaultsIsolated: true,
        ...(routedLookup ? { routedLookup } : {}),
        ...(balancedReads ? { balancedReads } : {}) };
    }


    async function savePrivateRecord(id, name) {
      const saved = await owner.page.evaluate(async ({ id, name }) => {
        const response = await call('POST', 'data/save-holon', {
          operationId: crypto.randomUUID(),
          holon: { id, name, description: 'Owned browser qualification', isPublic: false },
          providerType: 'MongoDBOASIS', expectedRevisions: { [id]: null },
          saveChildren: false, autoReplicationMode: 'ON', waitForAutoReplicationResult: true
        });
        const holon = response.result;
        return { saved: response.isSaved, id: holon?.id, ownerId: holon?.createdByAvatarId,
          isPublic: holon?.isPublic, version: holon?.version };
      }, { id, name });
      assert.deepEqual(saved, { saved: true, id, ownerId: owner.avatarId, isPublic: false, version: 1 });
      return saved;
    }
    try {
      if (matrix) {
        await assertSqlExamples(owner);
        const firstShelf = await assertOrmJourney(owner);
        assert.match(firstShelf, /^[0-9a-f-]{36}$/i);
        assert.notEqual(await assertOrmJourney(owner), firstShelf, 'A second bookshelf must resolve to its own record');
      }
      if (urbitState) urbitIds = await waitForUrbitOwner(owner);
      const saved = await savePrivateRecord(id, title);
      version = saved.version;
      function exactCopy(row) {
        assert.equal(row?.id, id);
        assert.equal(row.name, title);
        assert.equal(row.description, 'Owned browser qualification');
        assert.equal(row.version, saved.version);
      }
      const sourceRows = await read(owner, id);
      assert.equal(sourceRows.length, 1);
      exactCopy(sourceRows[0]);
      await owner.page.locator('#cql-results').getByText(title, { exact: true }).waitFor();
      for (const provider of replicaProviders) {
        const rows = await readReplicas(owner, id, 1, provider);
        exactCopy(rows[0]);
      }
      const paired = await read(owner, id, 'MongoDBOASIS', true);
      assert.deepEqual(paired.map(item => item.selected.provider).sort(), [...allProviders].sort());
      for (const item of paired) exactCopy(item.selected.row);
      assert.equal(await owner.page.locator('#cql-results').getByText(title, { exact: true }).count(), 3);
      assert.equal(observedPosts['/api/data/save-holon'], 1 + 2 * Number(matrix));
      const visitor = await session();
      visitorId = visitor.avatarId;
      try {
        if (matrix) {
          await assertSavedConnectionIsolation(owner, visitor);
          await assertEmptySqliteImport(owner);
          await assertDemoShopImport(owner, visitor);
        }
        assert.notEqual(visitor.avatarId, owner.avatarId);
        assert.deepEqual(await read(visitor, id, 'MongoDBOASIS', true), []);
        assert.equal(await visitor.page.locator('#cql-results').getByText(title, { exact: true }).count(), 0);
        if (urbitIds) privateUrbit = await verifyPrivateUrbit(owner, visitor, urbitIds);
        if (coreStores) {
          const cohort = new Map([[id, title], [randomUUID(), title + ' second'], [randomUUID(), title + ' third']]);
          for (const [record, name] of [...cohort].slice(1)) await savePrivateRecord(record, name);
          const ids = [...cohort.keys()];
          const subset = ids.slice(0, 2);
          function exactRows(rows, expected) {
            assert.deepEqual(rows.map(row => row.id).sort(), [...expected].sort());
            for (const row of rows) {
              assert.equal(row.name, cohort.get(row.id));
              assert.equal(row.description, 'Owned browser qualification');
              assert.equal(row.version, 1);
            }
          }
          for (const provider of allProviders) {
            exactRows(await readReplicas(owner, ids, 3, provider), ids);
            exactRows(await read(owner, subset, provider), subset);
            assert.deepEqual(await readReplicas(visitor, ids, 0, provider), []);
          }
          for (const selected of [ids, subset]) {
            const physical = await read(owner, selected, 'MongoDBOASIS', true);
            assert.equal(physical.length, selected.length * allProviders.length);
            for (const provider of allProviders) {
              exactRows(physical.map(row => row.selected).filter(row => row.provider === provider)
                .map(row => row.row), selected);
            }
          }
          assert.deepEqual(await read(visitor, ids, 'MongoDBOASIS', true), []);
          let sqlFederation;
          if (queryOnly || visibleRouting) {
            const sqlCopies = await readSqlFederation(owner, id);
            assert.deepEqual(sqlCopies.map(copy => copy.provider).sort(), [...allProviders].sort());
            for (const copy of sqlCopies) exactCopy(copy.row);
            assert.deepEqual(await readSqlFederation(visitor, id), []);
            sqlFederation = { providers: allProviders, exactCopies: sqlCopies.length, foreignRows: 0 };
          }
          let ordinarySqlServerFederation;
          if (process.env.OASIS_SANDBOX_BROWSER_ROUTING_STORE === 'SQLServerDBOASIS') {
            const providers = [...allProviders, 'SQLServerDBOASIS'];
            for (const copies of [await readTypedSqlServerCohort(owner, id, providers), await readSqlFederation(owner, id, providers)]) {
              assert.deepEqual(copies.map(copy => copy.provider).sort(), [...providers].sort());
              for (const copy of copies) exactCopy(copy.row);
            }
            assert.deepEqual(await readTypedSqlServerCohort(visitor, id, providers), []);
            assert.deepEqual(await readSqlFederation(visitor, id, providers), []);
            ordinarySqlServerFederation = { providers, sqlCopies: 4, typedCqlCopies: 4, foreignRows: 0 };
          }
          coreStorage = { ids, providers: allProviders, native: [3, 2], federation: [9, 6],
            replicas: replicaProviders, exactReplicaRows: 3, foreignPrivateRows: 0,
            ...(sqlFederation ? { sqlFederation } : {}),
            ...(ordinarySqlServerFederation ? { ordinarySqlServerFederation } : {}) };
          if (visibleRouting) coreStorage.visibleRouting = await verifyVisibleRouting(owner, visitor);
        }
        if (process.env.OASIS_SANDBOX_BROWSER_NATIVE_GUID_FEDERATION === 'true') nativeGuidFederation = await verifyNativeGuidFederation(owner);
        for (const profile of publicProfiles) {
          const before = observedPosts['/api/data/save-holon'];
          let stage = 'native';
          try {
            const { copyFacts, ...result } = await preparePublicCopies(owner, profile, current => { stage = current; });
            if (process.env.OASIS_SANDBOX_BROWSER_NATIVE_SQL === 'true') {
              stage = 'native-sql';
              result.nativeSql = await readNativeKeySql(owner, profile);
            }
            if (process.env.OASIS_SANDBOX_BROWSER_ASK === 'true' &&
                process.env.OASIS_SANDBOX_BROWSER_NATIVE_GUID_FEDERATION !== 'true') {
              stage = 'native-ask';
              result.publicAsk = await verifyPublicNativeAsk(owner, profile);
            }
            if (routesPreparedCopy) {
              stage = 'prepared-copy-routing';
              result.visibleRouting = await verifyVisibleRouting(owner, visitor, { provider: profile.provider, copies: copyFacts });
            }
            stage = 'privacy';
            const foreign = await publicRows(visitor, profile, 'records', true);
            assert.equal(foreign.length, 3);
            assertPublicKeys(picked(foreign, profile.provider), profile, 3);
            assert.deepEqual(picked(foreign, 'MongoDBOASIS'), []);
            for (const provider of allProviders) await readReplicas(visitor, result.copies, 0, provider);
            assert.equal(observedPosts['/api/data/save-holon'] - before, 2);
            publicSources[profile.provider] = { ...result, foreignPrivateRows: 0 };
          } catch (error) {
            publicFailures.push(profile.provider);
            failedPublicStages[profile.provider] = stage;
            if (error.cqlFailure) failedPublicQueries[profile.provider] = error.cqlFailure;
            process.stderr.write(profile.provider + ': ' + String(error.stack || error).slice(0, 650) + '\n');
          }
        }
      } finally {
        await finish(visitor, matrix);
      }
    } finally {
      await finish(owner);
    }
    assert.equal(observedPosts['/api/sandbox/session'], 2);
    assert.equal(observedPosts['/api/avatar/revoke-token'], 2);
    if (!publicFailures.length) assert.deepEqual(observedPosts, expectedPosts);
    process.stdout.write(JSON.stringify({ originalOwnerRenderedPrivateRow: true, pairedPhysicalCopies: 3,
      replicaProviders, sqliteReadinessRetries, foreignPrivateRows: 0, sandboxSessionsRevoked: 2,
      publicSources, ...(nativeGuidFederation ? { nativeGuidFederation } : {}), ...(privateUrbit ? { privateUrbit } : {}), ...(coreStorage ? { coreStorage } : {}),
      failedPublicSources: publicFailures, failedPublicStages, failedPublicQueries,
      cohort: { ownerAvatarId: owner.avatarId, visitorAvatarId: visitorId, recordId: id, version } }) + '\n');
    assert.deepEqual(pageErrors, [], 'The sandbox raised uncaught browser exceptions');
    assert.equal(visualFailures.length, 0, visualFailures.join('\n'));
    if (publicFailures.length) {
      throw new Error('Public browser checks failed for ' + publicFailures.join(', '));
    }
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    }
  }
}

async function withCertificate(work) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  const temp = await fs.realpath(process.env.RUNNER_TEMP);
  const directory = await fs.mkdtemp(path.join(temp, 'oasis-sandbox-tls-'));
  try {
    const key = path.join(directory, 'loopback.key');
    const cert = path.join(directory, 'loopback.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
      '-keyout', key, '-out', cert], { stdio: 'ignore' });
    await work({ key: await fs.readFile(key), cert: await fs.readFile(cert) });
  } finally {
    await fs.rm(directory, { recursive: true });
  }
}

require('@playwright/test').test('real WEB4 sandbox', () => withCertificate(run));

// ---------------------------------------------------------------------------------------------
// Every user action on every screen. One independent test per screen, each with its own demo
// session against the same real WEB4 API. Failures inside a screen are collected, so one fault
// does not hide the rest. A failure is forced only by aborting the one request under test.
// Nothing here may write to stdout: the CI runner parses it as the journey test's JSON proof.

const busyBar = '#sandbox-wait progress';
const idle = page => page.locator(busyBar).waitFor({ state: 'hidden', timeout: 130000 });
const shows = (page, selector, text, timeout = 60000) =>
  page.locator(selector).filter({ hasText: text }).first().waitFor({ timeout });
const enabled = (page, id, timeout = 60000) =>
  page.waitForFunction(key => !document.getElementById(key).disabled, id, { timeout });

async function disabled(page, ids) {
  const usable = [];
  for (const id of ids) if (!await page.locator('#' + id).isDisabled()) usable.push(id);
  assert.deepEqual(usable, [], 'These controls must be disabled');
}

// Holds the real request, checks the waiting state, aborts it, then checks the failure state.
async function fails(page, { path: route, control, act, stage, error, text, reenabled = true }) {
  const button = control ? page.locator(control) : null;
  await idle(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const matches = url => route instanceof RegExp ? route.test(url.pathname) : url.pathname === route;
  const block = async held => { await gate; await held.abort('failed').catch(() => {}); };
  const problems = [];
  await page.route(matches, block);
  try {
    try {
      const sent = page.waitForRequest(request => matches(new URL(request.url())));
      sent.catch(() => {});
      if (act) await act(); else await button.click();
      await sent;
      if (!await page.locator(busyBar).isVisible()) problems.push('no busy indicator');
      const message = await page.locator('#sandbox-wait-message').textContent();
      if (!stage.test(message)) problems.push('stage message was "' + message + '"');
      if (button && !await button.isDisabled()) problems.push(control + ' stayed enabled while waiting');
    } finally { release(); }
    await shows(page, error, text);
    await idle(page);
    if (reenabled && button && !await button.isEnabled()) problems.push(control + ' was not re-enabled');
  } finally { await page.unroute(matches, block); }
  // Collected, not thrown, so the success path after a failed request is still exercised.
  if (problems.length) (page.waitingProblems ??= []).push('waiting and failure state: ' + problems.join('; '));
}

async function openDemo(page) {
  await page.locator('#demo-btn').click();
  await page.locator('#signout-btn').waitFor({ state: 'visible', timeout: 130000 });
  await idle(page);
}

const tab = (page, name) => page.locator('#tab-' + name).click();

// Every button, link and input a screen offers, read from the page, against the ones a test actually pressed or filled.
function pageControls({ panel, record }) {
  const selector = 'button, input:not([type=hidden]), textarea, select, summary, a[href]';
  const key = el => el.id ? '#' + el.id : el.tagName.toLowerCase() + ' ' +
    (el.getAttribute('href') || el.textContent.trim() || el.name || el.value || el.getAttribute('aria-label') || '').slice(0, 80);
  const inside = el => panel ? !!el.closest('#' + panel) : !el.closest('.panel');
  if (record) {
    for (const type of ['click', 'input', 'change']) document.addEventListener(type, event => {
      const control = event.target.closest?.(selector);
      // selectOption and setInputFiles raise untrusted input and change events; only a script click is not a press.
      if (control && (event.isTrusted || type !== 'click') && inside(control)) window.oasisPressed(key(control));
    }, true);
    return;
  }
  return [...document.querySelectorAll(selector)].filter(inside).map(el => [key(el), el.target === '_blank']);
}

async function pressSummaries(page, panel) {
  const summaries = page.locator('#' + panel + ' summary');
  for (let index = 0; index < await summaries.count(); index++) {
    const summary = summaries.nth(index);
    // Open whatever is folded around this one; its own state is what the press changes.
    await summary.evaluate(node => {
      for (let outer = node.parentElement.parentElement; outer; outer = outer.parentElement)
        if (outer.tagName === 'DETAILS') outer.open = true;
    });
    if (!await summary.isVisible()) continue;
    const open = () => summary.evaluate(node => node.parentElement.open);
    const before = await open();
    await summary.click();
    assert.equal(await open(), !before, 'section ' + index + ' did not toggle');
    await summary.click();
    assert.equal(await open(), before, 'section ' + index + ' did not toggle back');
  }
}

function screen(name, body, panel) {
  require('@playwright/test').test('sandbox screen: ' + name, () => withCertificate(async tls => {
    const api = new URL(process.env.OASIS_STARTUP_API_URL);
    assert.equal(api.hostname, '127.0.0.1');
    const siteRoot = await fs.realpath(process.env.OASIS_SANDBOX_SITE_ROOT);
    const runtime = await fs.realpath(process.env.OASIS_PROFILE_BROWSER_RUNTIME);
    const playwright = require(path.join(runtime, 'node_modules/playwright-core'));
    const engine = process.env.OASIS_SANDBOX_UI_ENGINE || 'chromium';
    const size = process.env.OASIS_SANDBOX_UI_SIZE || 'desktop';
    const profile = size === 'desktop' ? { viewport: { width: 1440, height: 900 } }
      : playwright.devices[size === 'ipad' ? 'iPad (gen 7)' : 'Pixel 7'];
    const { viewport, deviceScaleFactor, hasTouch, isMobile } = profile;
    const html = await fs.readFile(path.join(siteRoot, 'web4-sandbox.html'), 'utf8');
    const { server, origin } = await serveSandbox({ tls, api, siteRoot, html });
    let browser;
    try {
      browser = await playwright[engine].launch(process.env.OASIS_SANDBOX_UI_MATRIX === 'true'
        ? { headless: true } : { channel: 'chrome', headless: true });
      const context = await browser.newContext({ serviceWorkers: 'block', ignoreHTTPSErrors: true, viewport,
        deviceScaleFactor, hasTouch, isMobile: engine !== 'firefox' && isMobile });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      const offered = new Map();
      const pressed = new Set();
      const listControls = async () => {
        for (const [key, external] of await page.evaluate(pageControls, { panel })) offered.set(key, external);
      };
      await page.exposeFunction('oasisPressed', key => { pressed.add(key); });
      await page.addInitScript(pageControls, { panel, record: true });
      await page.reload().catch(() => {});
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message.slice(0, 160)));
      await page.goto(origin + '/web4-sandbox.html');
      // Diagnostic: every holon id a native preview proposed, so a missing replica can be compared with the others.
      page.on('response', async reply => {
        if (new URL(reply.url()).pathname.endsWith('/import')) {
          const warnings = (await reply.json().catch(() => null))?.result?.warnings;
          if (warnings?.length) importWarnings.push(warnings[0]);
        }
        if (!new URL(reply.url()).pathname.endsWith('/preview')) return;
        const body = await reply.json().catch(() => null);
        for (const row of body?.result || []) if (row.holonId) previewIds.add(row.holonId);
      });
      const failures = [];
      async function step(label, work) {
        try { await work(); } catch (error) {
          failures.push(label + ': ' + String(error.message || error).replace(/\s+/g, ' ').slice(0, 220));
          const shown = await page.evaluate(() => [...document.querySelectorAll('.err, #sandbox-wait-message, [id$="-note"], #ask-status, #im-copies tbody tr, #fo-copies tbody tr')]
            .filter(node => node.offsetParent && node.textContent.trim())
            .map(node => (node.id || node.className) + '=' + node.textContent.replace(/\s+/g, ' ').trim().slice(0, 160))).catch(() => []);
          if (shown.length) failures.push(label + ': page showed ' + shown.slice(0, 16).join(' | '));
        } finally {
          await listControls().catch(() => {});
          for (const problem of page.waitingProblems?.splice(0) ?? []) failures.push(label + ': ' + problem.slice(0, 220));
          await page.unrouteAll({ behavior: 'ignoreErrors' });
        }
      }
      try {
        await body({ page, step, origin });
        if (panel) await step('every folded section opens and closes', () => pressSummaries(page, panel));
      } finally {
        await step('sign out after the screen', async () => {
          if (!await page.locator('#signout-btn').isVisible()) return;
          await page.locator('#signout-btn').click();
          await page.locator('#signout-btn').waitFor({ state: 'hidden' });
        });
      }
      const tested = [...offered.keys()].filter(key => pressed.has(key));
      const untested = [...offered].filter(([key]) => !pressed.has(key));
      process.stderr.write('CONTROLS ' + name + ': ' + tested.length + '/' + offered.size + ' pressed or filled; ' +
        untested.filter(([, external]) => external).length + ' of the rest open another site; untested: ' +
        untested.filter(([, external]) => !external).map(([key]) => key).join(' | ').slice(0, 4000) + '\n');
      if (pageErrors.length) failures.push('uncaught page errors: ' + pageErrors.join(' | '));
      assert.ok(!failures.length, name + ' screen\n' + failures.join('\n'));
    } finally {
      try { if (browser) await browser.close(); } finally {
        server.closeAllConnections();
        server.close();
        await once(server, 'close');
      }
    }
  }));
}

screen('header, tabs and account', async ({ page, step, origin }) => {
  await step('navigation and footer links', async () => {
    for (const [selector, href] of [['a.nav-brand', 'index.html'], ['.nav-links a:has-text("WEB4 HOME")', 'index.html'],
      ['.nav-links a:has-text("HYPERDRIVE")', 'index.html#hyperdrive'],
      ['.nav-links a:has-text("GITHUB")', 'https://github.com/NextGenSoftwareUK/OASIS'],
      ['#auth-note a', 'https://oportal.oasisomniverse.one'], ['footer a:has-text("WEB4 home")', 'index.html'],
      ['footer a:has-text("One World of Data")', 'https://github.com/NextGenSoftwareUK/OASIS/blob/master/Docs/WEB4_One_World_Of_Data.md']])
      assert.equal(await page.locator(selector).first().getAttribute('href'), href, selector);
  });
  await step('the links to the home page open it', async () => {
    for (const selector of ['a.nav-brand', '.nav-links a:has-text("WEB4 HOME")', '.nav-links a:has-text("HYPERDRIVE")',
      'footer a:has-text("WEB4 home")']) {
      const link = page.locator(selector).first();
      const target = new URL(await link.getAttribute('href'), page.url()).href;
      const answered = page.waitForResponse(reply => reply.url() === target.split('#')[0]);
      await link.click();
      assert.ok((await answered).ok(), selector);
      assert.equal(page.url(), target);
      await page.goto(origin + '/web4-sandbox.html');
    }
  });
  const names = ['hyperdrive', 'cql', 'failover', 'import', 'cosmic', 'ask'];
  const selected = async name => {
    await page.locator('#panel-' + name).waitFor({ state: 'visible' });
    assert.equal(await page.locator('#tab-' + name).getAttribute('aria-selected'), 'true', name);
    assert.equal(await page.locator('.panel:visible').count(), 1);
  };
  await step('tab clicks', async () => {
    for (const name of [...names].reverse()) { await tab(page, name); await selected(name); }
  });
  await step('tab keyboard', async () => {
    await tab(page, 'hyperdrive');
    for (const [key, name] of [['ArrowLeft', 'ask'], ['ArrowRight', 'hyperdrive'], ['End', 'ask'], ['Home', 'hyperdrive']]) {
      await page.keyboard.press(key);
      await selected(name);
    }
  });
  await step('hash opens its tab', async () => {
    for (const name of names) {
      await page.evaluate(id => { location.hash = id; }, 'panel-' + name);
      await selected(name);
    }
    await tab(page, 'hyperdrive');
  });
  await step('sign in with empty fields', async () => {
    for (const [user, field] of [['', 'auth-user'], ['someone', 'auth-pass']]) {
      await page.locator('#auth-user').fill(user);
      await page.locator('#auth-btn').click();
      await shows(page, '#auth-note.err', 'Enter your username and password.');
      assert.equal(await page.evaluate(() => document.activeElement.id), field);
    }
  });
  const credentials = async () => {
    await page.locator('#auth-user').fill('unregistered-' + randomUUID());
    await page.locator('#auth-pass').fill(randomUUID());
  };
  await step('sign in transport failure', async () => {
    await credentials();
    await fails(page, { path: '/api/avatar/authenticate', control: '#auth-btn', stage: /Signing in/,
      error: '#auth-note.err', text: 'Sign-in failed' });
  });
  await step('Retry after a failed sign in asks for the password again', async () => {
    await credentials();
    await fails(page, { path: '/api/avatar/authenticate', control: '#auth-btn', stage: /Signing in/,
      error: '#auth-note.err', text: 'Sign-in failed' });
    // The password is never kept, so Retry cannot resend it.
    await page.locator('#sandbox-retry').click();
    await shows(page, '#auth-note.err', 'Enter your username and password.');
    await idle(page);
  });
  await step('demo session failure and Retry', async () => {
    await fails(page, { path: '/api/sandbox/session', control: '#demo-btn', stage: /Creating a demo avatar/,
      error: '#auth-note.err', text: 'Could not start a demo session' });
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#sandbox-retry').click();
    await page.locator('#signout-btn').waitFor({ state: 'visible', timeout: 130000 });
    await shows(page, '#auth-note.ok', /Signed in as .+ \(demo avatar\)\./);
  });
  await step('sign out failure is reported', async () => {
    if (!await page.locator('#signout-btn').isVisible()) await openDemo(page);
    await fails(page, { path: '/api/avatar/revoke-token', control: '#signout-btn', stage: /Signing out/,
      error: '#auth-note.err', text: 'WEB4 could not confirm revocation', reenabled: false });
    assert.ok(!await page.locator('#signout-btn').isVisible(), 'The page is signed out locally');
    await disabled(page, ['refresh-btn', 'cql-run', 'fo-save', 'orm-run-0', 'im-seed']);
  });
  await step('changing environment signs out and says why', async () => {
    await openDemo(page);
    await page.locator('#env').selectOption({ label: 'Production API (view only)' });
    await page.locator('#signout-btn').waitFor({ state: 'hidden' });
    await idle(page);
    assert.equal(await page.locator('#auth-note').textContent(), 'Environment changed: sign in again.');
  });
  await step('a demo session returns to the sandbox environment', async () => {
    await page.locator('#env').selectOption({ label: 'Production API (view only)' });
    await openDemo(page);
    assert.equal(await page.locator('#env').inputValue(), origin);
  });
});

screen('HyperDrive Live', async ({ page, step }) => {
  await step('signed out', async () => {
    await disabled(page, ['refresh-btn']);
    await shows(page, '#hd-note', 'Sign in to load live HyperDrive state.');
  });
  await openDemo(page);
  await step('refresh failure', async () => {
    await enabled(page, 'refresh-btn');
    await fails(page, { path: /^\/api\/hyperdrive\//, control: '#refresh-btn', stage: /Loading HyperDrive status/,
      error: '#hd-note.err', text: 'Could not load status' });
    await shows(page, '#hd-metrics p.err', 'Could not load metrics');
    await shows(page, '#best-note', 'Best provider unavailable');
  });
  await step('Retry and refresh load the real state', async () => {
    await page.locator('#sandbox-retry').click();
    await shows(page, '#hd-note.ok', 'Live · updated');
    await idle(page);
    await page.locator('#refresh-btn').click();
    await shows(page, '#hd-note.ok', 'Live · updated');
    assert.equal(await page.locator('#hd-stats .stat').count(), 8);
    assert.equal(await page.locator('#hd-lists .list-title').count(), 4);
  });
  await step('decision details open', async () => {
    assert.equal(await page.locator('#hd-diag > details, #hd-diag > p').count(), 3);
    for (const summary of await page.locator('#hd-diag summary').all()) {
      await summary.click();
      assert.ok(await summary.evaluate(node => node.parentElement.open));
    }
  });
  await step('auto refresh on and off', async () => {
    const status = request => new URL(request.url()).pathname === '/api/hyperdrive/status';
    const next = page.waitForRequest(status, { timeout: 15000 });
    next.catch(() => {});
    await page.locator('#auto').check();
    await next;
    await idle(page);
    await page.locator('#auto').uncheck();
    let requested = false;
    const count = request => { requested ||= status(request); };
    page.on('request', count);
    await delay(11000);
    page.off('request', count);
    assert.equal(requested, false, 'Unchecked auto refresh must stop requesting');
  });
}, 'panel-hyperdrive');

screen('CQL Playground', async ({ page, step }) => {
  await tab(page, 'cql');
  const gated = ['cql-run', 'cql-compile', 'cql-run-text', 'cql-load-text-example', 'cql-refresh', 'cql-preset',
    'cql-provider', 'cql-reset', 'cql-cancel'];
  const openEditors = () => page.evaluate(() => {
    for (const node of document.querySelectorAll('#panel-cql details')) node.open = true;
  });
  await openEditors();
  await step('signed out controls', async () => {
    await disabled(page, gated);
    await shows(page, '#cql-note', 'Start a demo session or sign in above');
  });
  await step('signed out virtual query says to sign in', async () => {
    await page.locator('#cql-virtual-example').click();
    await shows(page, '#cql-note.err', /sign in/i, 10000);
  });
  await step('signed out saved mappings says to sign in', async () => {
    await idle(page);
    await page.locator('#cql-list-mappings').click();
    await shows(page, '#cql-mapping-note', 'Sign in to list your mappings.');
  });
  await step('every in-page link has a target', async () => {
    const broken = await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')]
      .map(link => link.getAttribute('href')).filter(href => !document.getElementById(href.slice(1))));
    assert.deepEqual(broken, []);
  });
  await step('search the walkthroughs', async () => {
    await page.locator('#cql-walkthroughs').evaluate(node => { node.open = true; });
    const cards = page.locator('#cql-walkthroughs .walkthroughs > .card:visible');
    const all = await cards.count();
    await page.locator('#cql-walkthrough-search').fill('solana');
    assert.ok(await cards.count() > 0 && await cards.count() < all);
    await page.locator('#cql-walkthrough-search').fill('no such provider');
    await shows(page, '#cql-walkthrough-count', '0 of ');
    await page.locator('#panel-cql p.note a[href="#cql-solid-catalogue"]').first().click();
    await page.locator('#cql-solid-catalogue').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#cql-walkthrough-search').inputValue(), '');
  });
  await step('walkthrough jump links and catalogue links', async () => {
    for (const id of ['cql-eosio-catalogue', 'cql-solid-catalogue', 'cql-ton-catalogue', 'cql-hedera-catalogue']) {
      await page.locator('#panel-cql p.note a[href="#' + id + '"]').first().click();
      await page.locator('#' + id).waitFor({ state: 'visible' });
      assert.equal(await page.locator('#tab-cql').getAttribute('aria-selected'), 'true');
    }
    await page.locator('#panel-cql a[href="#panel-cql"]:visible').first().click();
    assert.equal(await page.locator('#tab-cql').getAttribute('aria-selected'), 'true');
    const invalid = await page.evaluate(() => [...document.querySelectorAll('#panel-cql a[target="_blank"]')]
      .map(link => link.getAttribute('href')).filter(href => !/^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(href || '')));
    assert.deepEqual(invalid, []);
  });
  await step('local Oracle preset picker', async () => {
    await openEditors();
    await page.locator('#cql-walkthroughs').evaluate(node => { node.open = false; });
    await page.locator('#cql-walkthroughs > summary').click();
    for (const value of await page.locator('#cql-oracle-preset option').evaluateAll(all => all.map(o => o.value))) {
      await page.locator('#cql-oracle-preset').selectOption(value);
      assert.equal(await page.locator('#cql-oracle-open').getAttribute('href'), 'http://127.0.0.1:5090/?preset=' + value);
      await shows(page, '#cql-oracle-note', 'expected physical copies');
    }
  });
  await openDemo(page);
  const choose = async (provider = 'MongoDBOASIS', preset = 'browse') => {
    await enabled(page, 'cql-run', 130000);
    await page.locator('#cql-provider').selectOption(provider);
    await page.locator('#cql-preset').selectOption(preset);
  };
  await step('refresh providers failure and Retry', async () => {
    await enabled(page, 'cql-refresh', 130000);
    await fails(page, { path: '/api/data/query-cql/providers', control: '#cql-refresh',
      stage: /Checking which WEB4 providers/, error: '#cql-note.err', text: /./ });
    await page.locator('#sandbox-retry').click();
    await enabled(page, 'cql-run', 130000);
    await shows(page, '#cql-sources', 'available hosted sources');
  });
  await step('provider, example and reset', async () => {
    await choose();
    for (const provider of ['SQLLiteDBOASIS', 'Neo4jOASIS', 'MongoDBOASIS']) {
      await page.locator('#cql-provider').selectOption(provider);
      assert.ok((await page.locator('#cql-request').inputValue()).includes(provider));
    }
    for (const preset of ['name', 'description', 'metadata', 'either', 'count', 'federation', 'browse']) {
      await page.locator('#cql-preset').selectOption(preset);
      assert.match(await page.locator('#cql-endpoint').textContent(), /^POST \/api\/data\/query-cql/);
      JSON.parse(await page.locator('#cql-request').inputValue());
    }
    const original = await page.locator('#cql-request').inputValue();
    await page.locator('#cql-request').fill('{}');
    await page.locator('#cql-reset').click();
    assert.equal(await page.locator('#cql-request').inputValue(), original);
  });
  await step('run failure, then Retry returns rows', async () => {
    await choose();
    await fails(page, { path: '/api/data/query-cql', control: '#cql-run', stage: /Executing the CQL query/,
      error: '#cql-note.err', text: /./ });
    await page.locator('#sandbox-retry').click();
    await shows(page, '#cql-note', 'returned rows');
    assert.equal(await page.locator('#cql-results table').count(), 1);
    await shows(page, '#cql-operation', 'Idempotency-Key:');
  });
  await step('cancel a running query', async () => {
    await choose();
    await idle(page);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const matches = url => url.pathname === '/api/data/query-cql';
    await page.route(matches, async held => { await gate; await held.abort('failed').catch(() => {}); });
    try {
      await page.locator('#cql-run').click();
      await page.locator(busyBar).waitFor({ state: 'visible' });
      await disabled(page, ['cql-run']);
      await page.locator('#cql-cancel').click();
      await shows(page, '#cql-note.err', 'Request cancelled. Server work may already have executed.');
      await idle(page);
      await enabled(page, 'cql-run');
      await disabled(page, ['cql-cancel']);
    } finally { release(); }
  });
  await step('invalid request JSON', async () => {
    await choose();
    await page.locator('#cql-request').fill('{');
    await page.locator('#cql-run').click();
    await shows(page, '#cql-note.err', /JSON|property/i);
    await page.locator('#cql-reset').click();
  });
  const sql = 'SELECT Id, Name FROM MongoDBOASIS ORDER BY Name LIMIT 5';
  const write = async (text = sql, parameters = '{}') => {
    await choose();
    await openEditors();
    await page.locator('#cql-text').fill(text);
    await page.locator('#cql-text-parameters').fill(parameters);
  };
  for (const [id, success] of [['cql-compile', 'Review the compiled request'], ['cql-run-text', 'returned rows']]) {
    await step(id + ' failure and success', async () => {
      await write();
      await fails(page, { path: '/api/data/query-cql/sql', control: '#' + id, stage: /Compiling the SQL query/,
        error: '#cql-note.err', text: /./ });
      await page.locator('#' + id).click();
      await shows(page, '#cql-note', success);
    });
  }
  await step('parameters must be an object', async () => {
    await write(sql, '[]');
    await page.locator('#cql-compile').click();
    await shows(page, '#cql-note.err', 'Query parameters must be a JSON object.');
  });
  await step('every Load example button fills the editor', async () => {
    await openEditors();
    for (const button of await page.locator('[id^="cql-load-"][id$="-example"]').all()) {
      const id = await button.getAttribute('id');
      if (id === 'cql-load-text-example') continue;
      await page.locator('#cql-text').fill('');
      await button.click();
      assert.notEqual(await page.locator('#cql-text').inputValue(), '', id);
    }
  });
  await step('load the public SQL example', async () => {
    await choose();
    await page.locator('#cql-text').fill('');
    await page.locator('#cql-load-text-example').click();
    await shows(page, '#cql-note', /Review the SQL-like example|has no SQL-like public example on this host/);
  });
  for (const id of ['cql-virtual-example', 'cql-sqlite-virtual-example', 'cql-neo-virtual-example']) {
    await step(id + ' failure and success', async () => {
      await choose();
      await openEditors();
      await fails(page, { path: '/api/data/query-cql/sql', control: '#' + id, stage: /Compiling the virtual query/,
        error: '#cql-note.err', text: /./ });
      await page.locator('#cql-text').fill('');
      await page.locator('#' + id).click();
      await page.waitForFunction(() => document.querySelector('#cql-text').value.startsWith('SELECT Id'));
    });
  }
  await step('saved mappings failure and success', async () => {
    await idle(page);
    await openEditors();
    await fails(page, { path: '/api/data/query-cql/projection', control: '#cql-list-mappings', stage: /Loading mappings/,
      error: '#cql-mapping-note.err', text: /./ });
    await page.locator('#cql-list-mappings').click();
    await shows(page, '#cql-mapping-note.ok', /No mappings found|Choose a mapping|first 100/);
  });
  await step('prepare my sample records', async () => {
    await choose();
    await fails(page, { path: '/api/data/query-cql/demo-identities', control: '#cql-prepare', stage: /Sav|Prepar/,
      error: '#cql-note.err', text: /./ });
    await page.locator('#cql-prepare').click();
    await shows(page, '#cql-note', /saved · \d+ already prepared/, 130000);
  });
  await step('try HyperDrive on my prepared copy', async () => {
    await idle(page);
    // Only a federation example makes a single Mongo copy to route; sample records do not.
    await choose('SQLLiteDBOASIS', 'federation');
    await enabled(page, 'cql-prepare');
    await page.locator('#cql-prepare').click();
    await shows(page, '#cql-note', /saved · \d+ already prepared/, 130000);
    await page.locator('#cql-route-copy').click();
    await page.locator('#panel-failover').waitFor({ state: 'visible' });
    await shows(page, '#fo-save-note.ok', 'is present on every demo store.', 130000);
    await tab(page, 'cql');
  });
  await step('pick a saved virtual mapping', async () => {
    await tab(page, 'import');
    await page.locator('#im-seed').click();
    await shows(page, '#im-preview-note.ok', 'sources found in your demo shop.', 130000);
    await idle(page);
    await page.locator('#im-source option[value="customers"]').waitFor({ state: 'attached' });
    await page.locator('#im-source').selectOption('customers');
    await page.locator('#im-virtual-panel summary').click();
    await page.locator('#im-virtual-fields').fill('name=name,tier=tier');
    await page.locator('#im-save-virtual').click();
    await shows(page, '#im-virtual-note.ok', /Mapping .+ saved\./);
    await idle(page);
    await tab(page, 'cql');
    await openEditors();
    await page.locator('#cql-virtual-mapping').fill('');
    await page.locator('#cql-list-mappings').click();
    await shows(page, '#cql-mapping-note.ok', /Choose a mapping|first 100/);
    const id = await page.locator('#cql-saved-mapping option').evaluateAll(all => all.map(o => o.value).find(Boolean));
    assert.ok(id, 'The mapping saved above must be listed');
    await page.locator('#cql-saved-mapping').selectOption(id);
    assert.equal(await page.locator('#cql-virtual-mapping').inputValue(), id);
  });
}, 'panel-cql');

screen('Failover & Replication', async ({ page, step }) => {
  await tab(page, 'failover');
  await step('signed out', () => disabled(page, ['fo-save', 'fo-private-load', 'fo-offline', 'fo-online', 'fo-load',
    'fo-balance', 'fo-query-copy', 'fo-ask-copy']));
  await openDemo(page);
  await shows(page, '#fo-faults', 'All providers online').catch(() => {});
  await step('provider status read failure', async () => {
    await tab(page, 'hyperdrive');
    await fails(page, { path: '/api/sandbox/faults', act: () => tab(page, 'failover'), stage: /Loading provider status/,
      error: '#fo-fault-note.err', text: 'Could not read provider faults' });
    await tab(page, 'hyperdrive');
    await tab(page, 'failover');
    await shows(page, '#fo-faults', 'All providers online');
  });
  const present = async () => {
    await shows(page, '#fo-save-note.ok', 'is present on every demo store.', 130000);
    await idle(page);
  };
  let saved;
  await step('save and replicate: failure then success', async () => {
    await page.locator('#fo-name').fill('Screen check holon');
    await fails(page, { path: '/api/data/save-holon', control: '#fo-save', stage: /Saving the holon/,
      error: '#fo-save-note.err', text: /./ });
    await page.locator('#fo-save').click();
    await present();
    saved = (await page.locator('#fo-save-note').textContent()).match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)[0];
    assert.equal(await page.locator('#fo-copies').getByText('STORED', { exact: true }).count(),
      await page.locator('#fo-provider option').count());
  });
  await step('check my private copies: bad ID, failure, success', async () => {
    await page.locator('#panel-failover details summary').first().click();
    await page.locator('#fo-private-id').fill('not-an-id');
    await page.locator('#fo-private-load').click();
    await shows(page, '#fo-save-note.err', 'Enter the ID of a private holon you own.');
    assert.ok(saved, 'Needs the holon saved above');
    await page.locator('#fo-private-id').fill(saved);
    await fails(page, { path: '/api/data/load-holon', control: '#fo-private-load', stage: /Checking the private holon/,
      error: '#fo-save-note.err', text: 'is missing from one or more demo stores.' });
    await page.locator('#fo-private-load').click();
    await present();
  });
  const provider = await page.locator('#fo-provider').inputValue();
  await step('take offline: failure then success', async () => {
    await page.locator('#fo-provider').selectOption(provider);
    await fails(page, { path: /^\/api\/sandbox\/providers\//, control: '#fo-offline', stage: /Taking .+ offline/,
      error: '#fo-fault-note.err', text: /./ });
    await page.locator('#fo-offline').click();
    await shows(page, '#fo-faults', provider + ' OFFLINE until');
    await idle(page);
  });
  await step('load: failure then failover', async () => {
    await enabled(page, 'fo-load');
    await fails(page, { path: '/api/data/load-holon', control: '#fo-load', stage: /Loading the holon/,
      error: '#fo-load-note.err', text: /./ });
    await page.locator('#fo-load').click();
    await shows(page, '#fo-trace', 'Failover happened: ' + provider);
    await shows(page, '#fo-load-note.ok', 'Loaded "Screen check holon"');
    for (const name of ['This request’s failover', 'This request’s provider route']) {
      const summary = page.locator('#fo-trace summary', { hasText: name });
      const open = () => summary.evaluate(node => node.parentElement.open);
      const before = await open();
      await summary.click();
      assert.equal(await open(), !before, name + ' must open and close');
    }
    await idle(page);
  });
  await step('bring back: failure then success', async () => {
    await fails(page, { path: /^\/api\/sandbox\/providers\//, control: '#fo-online', stage: /Bringing .+ online/,
      error: '#fo-fault-note.err', text: /./ });
    await page.locator('#fo-online').click();
    await shows(page, '#fo-faults', 'All providers online');
    await idle(page);
  });
  await step('save while a store is offline: the queued copy arrives when it returns', async () => {
    await page.locator('#fo-provider').selectOption('Neo4jOASIS');
    await page.locator('#fo-offline').click();
    await shows(page, '#fo-faults', 'Neo4jOASIS OFFLINE until');
    await idle(page);
    await page.locator('#fo-name').fill('Saved while offline');
    await page.locator('#fo-save').click();
    await idle(page);
    await page.locator('#fo-online').click();
    await shows(page, '#fo-faults', 'All providers online');
    await idle(page);
    const id = (await page.locator('#fo-save-note').textContent()).match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)?.[0];
    assert.ok(id, 'The save must report the ID it saved');
    saved = id; // The later copy links use the holon checked last.
    await page.locator('#fo-private-id').evaluate(node => { node.closest('details').open = true; });
    await page.locator('#fo-private-id').fill(id);
    const until = Date.now() + 180000;
    for (;;) {
      await page.locator('#fo-private-load').click();
      await idle(page);
      if (/is present on every demo store\./.test(await page.locator('#fo-save-note').textContent())) break;
      assert.ok(Date.now() < until, 'The queued copy had not arrived 3 minutes after the store came back');
      await page.waitForTimeout(15000);
    }
  });
  await step('balanced reads: failure then success', async () => {
    await enabled(page, 'fo-balance');
    await fails(page, { path: '/api/data/load-holon', control: '#fo-balance', stage: /round-robin/,
      error: '#fo-balance-note.err', text: 'Could not verify balanced reads' });
    await page.locator('#fo-balance').click();
    await shows(page, '#fo-balance-note.ok', /(\d+) of \1 sandbox providers served these reads\./);
    await idle(page);
  });
  await step('open SQL and typed CQL', async () => {
    await enabled(page, 'fo-query-copy');
    await fails(page, { path: '/api/data/query-cql/sql', control: '#fo-query-copy', stage: /exact routed-copy lookup/,
      error: '#sandbox-wait-message', text: /fetch|network|load failed|NetworkError/i });
    await page.locator('#fo-query-copy').click();
    await page.locator('#panel-cql').waitFor({ state: 'visible' });
    assert.ok((await page.locator('#cql-text').inputValue()).includes(saved));
  });
  await step('ask for this copy', async () => {
    await tab(page, 'failover');
    await page.locator('#fo-ask-copy').click();
    await page.locator('#panel-ask').waitFor({ state: 'visible' });
    assert.ok((await page.locator('#ask-question').inputValue()).includes(saved));
    await shows(page, '#ask-status', 'Review the exact lookup');
  });
}, 'panel-failover');

// The screens above save through the Data API, whose copies are queued and retried. This one saves the way most of
// OASIS does (HolonManager.SaveHolonAsync, through the import) while a store refuses this avatar's requests.
// The refusal is the sandbox's fault gate: the database itself keeps running.
screen('Ordinary save while a store is offline', async ({ page, step }) => {
  await openDemo(page);
  await tab(page, 'failover');
  await page.locator('#fo-provider').selectOption('Neo4jOASIS');
  await page.locator('#fo-offline').click();
  await shows(page, '#fo-faults', 'Neo4jOASIS OFFLINE until');
  await tab(page, 'import');
  await step('import with Neo4j offline', async () => {
    await enabled(page, 'im-seed');
    await page.locator('#im-seed').click();
    await shows(page, '#im-preview-note.ok', 'sources found in your demo shop.', 130000);
    await idle(page);
    await page.locator('#im-source option[value="products"]').waitFor({ state: 'attached' });
    await page.locator('#im-source').selectOption('products');
    await page.locator('#im-import').click();
    await page.locator('#im-report tbody tr').waitFor({ timeout: 130000 });
    await idle(page);
  });
  await tab(page, 'failover');
  await page.locator('#fo-online').click();
  await shows(page, '#fo-faults', 'All providers online');
  await tab(page, 'import');
  await step('KNOWN FAILURE until the shared copy release: an ordinary save is not copied to a store that was offline', async () => {
    const until = Date.now() + 180000;
    for (;;) {
      await page.locator('#im-verify').click();
      await idle(page);
      if (!await page.locator('#im-copies').getByText('MISSING', { exact: true }).count()) break;
      assert.ok(Date.now() < until, 'Neo4j still has no copy 3 minutes after it came back');
      await page.waitForTimeout(15000);
    }
  });
});

screen('Import Your Data', async ({ page, step }) => {
  await tab(page, 'import');
  await step('signed out', () => disabled(page, ['im-seed', 'im-source', 'im-sources', 'im-preview', 'im-save-mapping',
    'im-import', 'im-verify', 'im-save-virtual', 'im-save-conn', 'im-delete-conn']));
  await openDemo(page);
  const mongo = '/api/native-data/MongoDBOASIS';
  const source = async name => {
    await page.locator('#im-source option[value="' + name + '"]').waitFor({ state: 'attached' });
    await page.locator('#im-source').selectOption(name);
  };
  await step('create demo shop: failure then success', async () => {
    await enabled(page, 'im-seed');
    await fails(page, { path: '/api/sandbox/native-demo', control: '#im-seed', stage: /Writing the demo shop/,
      error: '#im-seed-note.err', text: /./ });
    await page.locator('#im-seed').click();
    await shows(page, '#im-preview-note.ok', 'sources found in your demo shop.', 130000);
    await idle(page);
  });
  await step('list sources: failure then success', async () => {
    await enabled(page, 'im-sources');
    await fails(page, { path: mongo + '/sources', control: '#im-sources', stage: /Listing sources/,
      error: '#im-preview-note.err', text: /./ });
    await page.locator('#im-sources').click();
    await shows(page, '#im-preview-note.ok', 'sources found in your demo shop.');
    await idle(page);
  });
  await step('choosing a database lists its sources', async () => {
    for (const provider of ['SQLLiteDBOASIS', 'Neo4jOASIS', 'MongoDBOASIS']) {
      const listed = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/native-data/' + provider + '/sources');
      await page.locator('#im-provider').selectOption(provider);
      assert.ok((await listed).ok(), provider);
      await shows(page, '#im-preview-note.ok', 'sources found');
      await idle(page);
    }
  });
  await step('preview: failure then success, with mapping overrides', async () => {
    await source('products');
    await fails(page, { path: mongo + '/sources/products/preview', control: '#im-preview', stage: /Reading native records/,
      error: '#im-preview-note.err', text: /./ });
    await page.locator('#im-namefield').fill('title');
    await page.locator('#im-exclude').fill('tags');
    const sent = page.waitForRequest(request => new URL(request.url()).pathname === mongo + '/sources/products/preview');
    await page.locator('#im-preview').click();
    assert.deepEqual((await sent).postDataJSON().mapping, { sourceName: 'products', nameField: 'title', excludedFields: ['tags'] });
    await shows(page, '#im-previews', 'OASIS HOLON');
    await idle(page);
    await source('customers');
    assert.equal(await page.locator('#im-previews pre').count(), 0, 'Changing source clears the preview');
  });
  await step('save mapping: failure then success', async () => {
    await source('products');
    await fails(page, { path: mongo + '/sources/products/mapping', control: '#im-save-mapping', stage: /Saving mapping/,
      error: '#im-preview-note.err', text: /./ });
    await page.locator('#im-save-mapping').click();
    await shows(page, '#im-preview-note.ok', 'Mapping saved for products.');
    await idle(page);
  });
  await step('full import: failure then success', async () => {
    await source('products');
    await fails(page, { path: mongo + '/sources/products/import', control: '#im-import', stage: /Importing and replicating/,
      error: '#im-import-note.err', text: /./ });
    await page.locator('#im-import').click();
    await page.locator('#im-report tbody tr').waitFor({ timeout: 130000 });
    await idle(page);
  });
  await step('check the holon on every provider: failure then success', async () => {
    await enabled(page, 'im-verify');
    await fails(page, { path: '/api/data/load-holon', control: '#im-verify', stage: /Reading the holon from each provider/,
      error: '#im-import-note.err', text: /./ });
    await page.locator('#im-verify').click();
    try {
      await shows(page, '#im-import-note.ok', 'read from each provider separately', 130000);
    } catch (error) {
      // Diagnostic: tells a late replica apart from one that never arrives. The step still fails.
      await page.waitForTimeout(90000);
      await page.locator('#im-verify').click();
      await idle(page);
      const held = await page.evaluate(async ids => {
        const out = [];
        for (const id of ids) {
          let row = id.slice(0, 4) + ':';
          for (const providerType of ['MongoDBOASIS', 'SQLLiteDBOASIS', 'Neo4jOASIS']) {
            const reply = await call('POST', 'data/load-holon', { id, providerType, autoFailOverMode: 'OFF', autoLoadBalanceMode: 'OFF', loadChildren: false }).catch(() => null);
            row += reply?.result?.id === id ? 'Y' : 'n';
          }
          out.push(row);
        }
        return out.join(' ');
      }, [...previewIds]).catch(problem => String(problem.message).slice(0, 80));
      error.message = 'Mongo/SQLite/Neo4j per previewed id: ' + held.slice(0, 170) + ' ' + error.message;
      process.stderr.write('IMPORT WARNINGS: ' + JSON.stringify(importWarnings).slice(0, 3000) + '\n');
      throw error;
    }
    assert.equal(await page.locator('#im-copies').getByText('MISSING', { exact: true }).count(), 0);
    await idle(page);
  });
  await step('virtual mapping: bad bindings, failure, success', async () => {
    await source('customers');
    await page.locator('#im-virtual-panel summary').click();
    await page.locator('#im-virtual-fields').fill('broken');
    await page.locator('#im-save-virtual').click();
    await shows(page, '#im-virtual-note.err', 'Enter unique bindings');
    await idle(page);
    await page.locator('#im-virtual-fields').fill('name=name,tier=tier');
    await fails(page, { path: mongo + '/virtual-mappings/prepare', control: '#im-save-virtual', stage: /Creating mapping/,
      error: '#im-virtual-note.err', text: /./ });
    await page.locator('#im-save-virtual').click();
    await shows(page, '#im-virtual-note.ok', /Mapping .+ saved\./);
    await idle(page);
  });
  const connections = mongo + '/connections';
  await step('own database: saved connection list failure and success', async () => {
    await fails(page, { path: connections, act: () => page.getByLabel('Import my own database').check(),
      stage: /Loading your saved connections/, error: '#im-saved-note.err', text: /./ });
    await page.getByLabel('Try the demo shop').check();
    await page.getByLabel('Import my own database').check();
    await shows(page, '#im-saved-note.ok', 'Saved connections loaded.');
    await idle(page);
  });
  await step('own database: required fields and name', async () => {
    await page.locator('#im-sources').click();
    await shows(page, '#im-preview-note.err', 'Enter connection uri.');
    await idle(page);
    await page.locator('#im-c-uri').fill('mongodb://track9-fixture.invalid:27017');
    await page.locator('#im-c-database').fill(process.env.OASIS_SANDBOX_LOGIN_DB || 'screen_check');
    await page.locator('#im-save-conn').click();
    await shows(page, '#im-saved-note.err', 'Name the connection first.');
    await idle(page);
  });
  await step('own database: unreachable server is reported', async () => {
    await page.locator('#im-sources').click();
    await page.locator('#im-preview-note.err').waitFor({ timeout: 130000 });
    await idle(page);
    await enabled(page, 'im-sources');
  });
  const name = 'matrix-owned-connection';
  await step('save connection: failure then success', async () => {
    await page.locator('#im-save-name').fill(name);
    await fails(page, { path: connections + '/' + name, control: '#im-save-conn', stage: /Saving/,
      error: '#im-saved-note.err', text: /./ });
    await page.locator('#im-save-conn').click();
    await shows(page, '#im-saved-note.ok', "Saved '" + name + "', encrypted.");
    assert.equal(await page.locator('#im-saved').inputValue(), name);
    await idle(page);
  });
  await step('pick and delete a saved connection: failure then success', async () => {
    await page.locator('#im-saved').selectOption('');
    await disabled(page, ['im-delete-conn']);
    assert.ok(await page.locator('#im-c-uri').isVisible());
    await page.locator('#im-saved').selectOption(name);
    assert.ok(!await page.locator('#im-c-uri').isVisible(), 'A saved connection hides the typed fields');
    await fails(page, { path: connections + '/' + name, control: '#im-delete-conn', stage: /Deleting/,
      error: '#im-saved-note.err', text: /./ });
    await page.locator('#im-delete-conn').click();
    await shows(page, '#im-saved-note.ok', "Deleted '" + name + "'.");
    await idle(page);
  });
  await step('every database type shows how to connect', async () => {
    // Only the form is under test: stop each choice from also listing saved connections (rate limit).
    await page.route(url => url.pathname.endsWith('/connections'), held => held.abort('failed'));
    const types = await page.locator('#im-provider option').evaluateAll(all => all.map(option => option.value));
    for (const type of types) {
      await page.locator('#im-provider').selectOption(type);
      await idle(page);
      assert.notEqual(await page.locator('#im-own-help').textContent(), '', type);
      assert.ok(await page.locator('#im-c-file').isVisible() || await page.locator('#im-own-fields input').count() > 0, type);
      // Every field this database type shows takes what is typed into it.
      const fields = page.locator('#im-own-fields input');
      for (let index = 0; index < await fields.count(); index++) {
        const field = fields.nth(index);
        const value = await field.getAttribute('type') === 'number' ? '1' : 'screen-check';
        await field.fill(value);
        assert.equal(await field.inputValue(), value, type);
        await field.fill('');
      }
    }
  });
  await step('database file larger than 8 MB is refused', async () => {
    await page.locator('#im-provider').selectOption('SQLLiteDBOASIS');
    await idle(page);
    await page.locator('#im-c-file').setInputFiles({ name: 'large.db', mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(8 * 1024 * 1024 + 1) });
    await shows(page, '#im-own-note.err', 'That file is over the 8 MB limit.');
    await disabled(page, ['im-sources']);
  });
}, 'panel-import');

screen('COSMIC ORM', async ({ page, step }) => {
  await tab(page, 'cosmic');
  await step('signed out', async () => {
    await disabled(page, ['orm-run-0', 'orm-run-1', 'orm-run-2', 'orm-run-3']);
    await shows(page, '#orm-steps p.note', 'Start a demo session to run these.');
  });
  await openDemo(page);
  await step('later steps wait for a saved parent', () => disabled(page, ['orm-run-1', 'orm-run-2', 'orm-run-3']));
  const routes = ['save-holon', 'load-holon', 'load-holons-for-parent', 'load-holon-by-metadata'];
  const stages = [/Saving the bookshelf/, /Loading the bookshelf/, /Loading books by parent ID/, /by metadata/];
  for (const [index, route] of routes.entries()) {
    await step('step ' + (index + 1) + ' failure and success', async () => {
      const control = '#orm-run-' + index;
      await enabled(page, 'orm-run-' + index);
      await fails(page, { path: '/api/data/' + route, control, stage: stages[index],
        error: '#orm-out-' + index + ' p.err', text: /./ });
      await page.locator(control).click();
      await page.locator('#orm-out-' + index + ' p.ok').waitFor({ timeout: 130000 });
      await idle(page);
    });
  }
}, 'panel-cosmic');

screen('Ask Your Data', async ({ page, step }) => {
  await tab(page, 'ask');
  await step('signed out: preview disabled and empty question', async () => {
    await disabled(page, ['ask-preview']);
    await page.locator('#ask-generate').click();
    await shows(page, '#ask-status', 'enter a question of up to 1,000 characters');
  });
  await step('signed out draft says to sign in', async () => {
    await idle(page);
    await page.locator('#ask-question').fill('Show five records');
    await page.locator('#ask-generate').click();
    await shows(page, '#ask-status', /sign in/i);
  });
  await step('signed out public example says to sign in', async () => {
    await idle(page);
    await page.locator('#ask-use-example').click();
    await shows(page, '#ask-status', /sign in/i, 10000);
  });
  await openDemo(page);
  await step('public example', async () => {
    await page.locator('#ask-use-example').click();
    await shows(page, '#ask-status', /Review the question|No public query example is ready/);
  });
  await step('record lookup needs two providers', async () => {
    await page.locator('#panel-ask details summary').click();
    await page.waitForFunction(() => document.querySelector('#ask-point-lookup-providers').options.length >= 2);
    await page.locator('#ask-point-lookup-providers').selectOption('MongoDBOASIS');
    await page.locator('#ask-question').fill('Find the record with ID ' + randomUUID());
    await page.locator('#ask-generate').click();
    await shows(page, '#ask-status', 'Select two to eight providers');
    await idle(page);
    await page.locator('#ask-point-lookup-providers').selectOption([]);
  });
  const question = 'Show five records from MongoDBOASIS ordered by name';
  await step('draft failure', async () => {
    await page.locator('#ask-question').fill(question);
    await fails(page, { path: '/api/data/query-cql/ask', control: '#ask-generate', stage: /Drafting a CQL query/,
      error: '#ask-status', text: 'Could not reach WEB4 to draft your query. Try again.' });
    await disabled(page, ['ask-preview']);
  });
  await step('every example and lookup provider can be chosen', async () => {
    const example = page.locator('#ask-example-provider');
    for (const value of await example.locator('option').evaluateAll(all => all.map(o => o.value))) {
      await example.selectOption(value);
      assert.equal(await example.inputValue(), value);
    }
  });
  // A real draft needs the owned WEB6 model. Without it the real server must answer with a clear refusal.
  if (process.env.OASIS_SANDBOX_BROWSER_ASK === 'true') {
    await step('draft, then open in the Playground with its failure state', async () => {
      await page.locator('#ask-question').fill(question);
      await page.locator('#ask-generate').click();
      await shows(page, '#ask-status', 'Review the draft', 190000);
      await enabled(page, 'ask-preview');
      await fails(page, { path: '/api/data/query-cql/sql', control: '#ask-preview', stage: /Compiling the draft/,
        error: '#ask-status', text: /./ });
      await page.locator('#ask-preview').click();
      await page.locator('#panel-cql').waitFor({ state: 'visible' });
      assert.notEqual(await page.locator('#cql-text').inputValue(), '');
    });
  } else {
    await step('draft on a host without a model is refused clearly', async () => {
      await page.locator('#ask-question').fill(question);
      const replied = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/data/query-cql/ask',
        { timeout: 130000 });
      await page.locator('#ask-generate').click();
      const reply = await replied;
      await idle(page);
      const status = await page.locator('#ask-status').textContent();
      assert.ok(status && !status.startsWith('Drafting'), 'A clear outcome is shown, HTTP ' + reply.status());
      await enabled(page, 'ask-generate');
    });
  }
}, 'panel-ask');

// Links that leave the page are never pressed: each address must be well formed and answer.
if ((process.env.OASIS_SANDBOX_UI_ENGINE || 'chromium') === 'chromium' && (process.env.OASIS_SANDBOX_UI_SIZE || 'desktop') === 'desktop')
  require('@playwright/test').test('sandbox links answer', async () => {
    const siteRoot = await fs.realpath(process.env.OASIS_SANDBOX_SITE_ROOT);
    const html = await fs.readFile(path.join(siteRoot, 'web4-sandbox.html'), 'utf8');
    const links = [...new Set([...html.matchAll(/<a\b[^>]*?\shref="([^"]+)"/g)].map(match => match[1].replace(/&amp;/g, '&')))]
      .filter(href => !href.startsWith('#') && !href.startsWith('http://127.0.0.1:'));
    const broken = [];
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < links.length) {
        const href = links[next++];
        try {
          if (!/^https?:/.test(href)) { await fs.access(path.join(siteRoot, href.split(/[#?]/)[0])); continue; }
          assert.ok(href.startsWith('https://'), 'not an https address');
          const reply = await fetch(href, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
          await reply.body?.cancel();
          // 403 and 429 are a site refusing an automated reader, which still shows the address answers.
          assert.ok(reply.ok || reply.status === 403 || reply.status === 429, 'status ' + reply.status);
        } catch (error) { broken.push(href + ' : ' + String(error.cause?.code || error.message).slice(0, 80)); }
      }
    }));
    process.stderr.write('LINKS: ' + (links.length - broken.length) + '/' + links.length + ' answer\n');
    assert.deepEqual(broken, []);
  });
