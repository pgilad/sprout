import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Child, Journal, Measurement } from '../web/src/lib/journal.ts';

const executable = fileURLToPath(new URL('../target/release/sprout', import.meta.url));
const pixel = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQ7aL3v/+BiOh/AAA=', 'base64');

async function withServer<T>(database: string, run: (origin: string) => Promise<T>, settings: NodeJS.ProcessEnv = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('SPROUT_OIDC_') || key === 'SPROUT_PUBLIC_URL') delete env[key];
  }
  const server = spawn(executable, {
    env: { ...env, SPROUT_DB: database, SPROUT_ADDR: '127.0.0.1:0', ...settings },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const stopped = once(server, 'exit');
  const output = createInterface({ input: server.stdout });

  try {
    const [line] = await Promise.race([
      once(output, 'line', { signal: AbortSignal.timeout(10_000) }),
      stopped.then(([code, signal]) => {
        throw new Error(`Sprout exited during startup (${code ?? signal}).`);
      })
    ]);
    const origin = /^Sprout is listening at (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)?.[1];
    assert.ok(origin, `Unexpected startup output: ${line}`);
    return await run(origin);
  } finally {
    output.close();
    server.kill('SIGINT');
    const forceStop = setTimeout(() => server.kill('SIGKILL'), 3_000).unref();
    try {
      await stopped;
    } finally {
      clearTimeout(forceStop);
    }
  }
}

async function request(origin: string, path: string, method = 'GET', body?: unknown) {
  return fetch(new URL(path, origin), {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5_000)
  });
}

async function json<T>(response: Response, status: number): Promise<T> {
  const body = await response.text();
  assert.equal(response.status, status, `${response.url}: ${body}`);
  return JSON.parse(body);
}

async function temporaryDatabase(t: TestContext) {
  const scratch = join(tmpdir(), 'agent-scratch', process.env.CLAUDE_CODE_SESSION_ID || 'shared');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'sprout-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'journal.sqlite3');
}

test('serves the journal, corrects readings, and keeps them in SQLite after restart', { timeout: 25_000 }, async (t) => {
  const database = await temporaryDatabase(t);
  const profile = { name: 'Example', gender: 'girl', birthDate: '2018-04-09' };

  const saved = await withServer(database, async (origin) => {
    assert.equal((await request(origin, '/healthz')).status, 204);
    const home = await request(origin, '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /rel="manifest"/);
    assert.deepEqual(await json(await request(origin, '/api/auth/session'), 200), { enabled: false, authenticated: false });
    assert.deepEqual(await json<Journal>(await request(origin, '/api/journal'), 200), { children: [], measurements: [] });

    const child = await json<Child>(await request(origin, '/api/children', 'POST', {
      ...profile, photo: `data:image/webp;base64,${pixel.toString('base64')}`
    }), 201);
    assert.equal(child.hasPhoto, true);
    const photo = await request(origin, `/api/children/${child.id}/photo`);
    assert.equal(photo.headers.get('content-type'), 'image/webp');
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), pixel);

    const newEntry = `/api/children/${child.id}/measurements`;
    const input = { measuredOn: '2024-05-14', heightCm: 114.5 };
    await json(await request(origin, newEntry, 'POST', { ...input, measuredOn: '2018-04-08' }), 400);
    await json(await request(origin, newEntry, 'POST', { measuredOn: input.measuredOn }), 400);
    const entry = await json<Measurement>(await request(origin, newEntry, 'POST', input), 201);
    assert.equal(entry.weightKg, null);
    await json(await request(origin, newEntry, 'POST', input), 409);

    const changed = await json<Measurement>(await request(origin, `/api/measurements/${entry.id}`, 'PUT', {
      measuredOn: input.measuredOn, weightKg: 19.75
    }), 200);
    assert.equal(changed.heightCm, null);
    assert.equal(changed.weightKg, 19.75);
    return { child, changed };
  });

  await withServer(database, async (origin) => {
    const journal = await json<Journal>(await request(origin, '/api/journal'), 200);
    assert.deepEqual(journal, { children: [saved.child], measurements: [saved.changed] });

    const profilePage = await request(origin, `/children/${saved.child.id}`);
    assert.equal(profilePage.status, 200);
    assert.match(profilePage.headers.get('content-type') ?? '', /text\/html/);
    await profilePage.text();

    const childPath = `/api/children/${saved.child.id}`;
    const updated = await json<Child>(await request(origin, childPath, 'PUT', {
      ...profile, name: 'Renamed', removePhoto: true
    }), 200);
    assert.equal(updated.name, 'Renamed');
    assert.equal(updated.hasPhoto, false);
    await json(await request(origin, `${childPath}/photo`), 404);

    const deleted = await request(origin, `/api/measurements/${saved.changed.id}`, 'DELETE');
    assert.equal(deleted.status, 204);
    await json(await request(origin, `${childPath}/measurements`, 'POST', {
      measuredOn: '2024-05-14', weightKg: 19.75
    }), 201);
    assert.equal((await request(origin, childPath, 'DELETE')).status, 204);
    assert.deepEqual(await json<Journal>(await request(origin, '/api/journal'), 200), { children: [], measurements: [] });
  });
});

const clientId = 'sprout-test';
const clientSecret = 'fixture-only';
const publicUrl = 'https://sprout.example.test';

async function testIssuer(t: TestContext) {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' };
  const grants = new Map<string, { authorize: URL; claims: Record<string, unknown> }>();
  let issuer: string;
  const provider = createServer(async (req, res) => {
    function respond(status: number, body: unknown) {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    }

    if (req.url === '/.well-known/openid-configuration') {
      respond(200, {
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/api/oidc/token',
        jwks_uri: issuer + '/.well-known/jwks.json',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256', 'ML-DSA-65'],
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
        code_challenge_methods_supported: ['S256']
      });
    } else if (req.url === '/.well-known/jwks.json') {
      respond(200, { keys: [jwk] });
    } else if (req.method === 'POST' && req.url === '/api/oidc/token') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const params = new URLSearchParams(body);
      const code = params.get('code') ?? '';
      const grant = grants.get(code);
      const challenge = createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url');
      if (!grant || req.headers.authorization !== 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
        || params.get('redirect_uri') !== publicUrl + '/api/auth/callback'
        || challenge !== grant.authorize.searchParams.get('code_challenge')) {
        respond(400, { error: 'invalid_grant' });
        return;
      }
      grants.delete(code);
      const now = Math.floor(Date.now() / 1000);
      const encoded = (body: unknown) => Buffer.from(JSON.stringify(body)).toString('base64url');
      const content = encoded({ alg: 'RS256', kid: 'test' }) + '.' + encoded({
        iss: issuer, aud: clientId, sub: 'example-parent', iat: now, exp: now + 900,
        nonce: grant.authorize.searchParams.get('nonce'), ...grant.claims
      });
      const signature = sign('sha256', Buffer.from(content), keys.privateKey).toString('base64url');
      respond(200, { id_token: `${content}.${signature}`, token_type: 'Bearer', access_token: 'unused' });
    } else {
      respond(404, { error: 'not_found' });
    }
  });
  provider.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => provider.close((error) => error ? reject(error) : resolve())));
  await once(provider, 'listening');
  const address = provider.address();
  assert.ok(address && typeof address !== 'string');
  issuer = `http://127.0.0.1:${address.port}`;

  return {
    issuer,
    authorize(url: URL, claims: Record<string, unknown> = {}) {
      const code = url.searchParams.get('state');
      assert.ok(code);
      grants.set(code, { authorize: url, claims });
      return code;
    }
  };
}

test('protects the journal and validates Pocket ID-style OIDC sessions', { timeout: 25_000 }, async (t) => {
  const provider = await testIssuer(t);
  const database = await temporaryDatabase(t);
  const idleSeconds = 24 * 60 * 60;
  const maxSeconds = 30 * 24 * 60 * 60;
  const settings = {
    SPROUT_PUBLIC_URL: publicUrl,
    SPROUT_OIDC_ISSUER: provider.issuer,
    SPROUT_OIDC_CLIENT_ID: clientId,
    SPROUT_OIDC_CLIENT_SECRET: clientSecret
  };

  function login(origin: string) {
    return fetch(origin + '/api/auth/login', {
      method: 'POST', redirect: 'manual', headers: { origin: publicUrl },
      body: new URLSearchParams({ next: '/children/1' })
    });
  }

  function secureCookie(response: Response, name: string) {
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith(name + '='));
    assert.ok(cookie, `Missing ${name} cookie.`);
    const [value, ...attributes] = cookie.split('; ');
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/']) assert.ok(attributes.includes(flag), `Missing ${flag}.`);
    return value;
  }

  async function begin(origin: string, claims: Record<string, unknown> = {}) {
    const response = await login(origin);
    assert.equal(response.status, 303);
    const authorize = new URL(response.headers.get('location') ?? '');
    assert.equal(authorize.origin, provider.issuer);
    assert.equal(authorize.searchParams.get('response_type'), 'code');
    assert.equal(authorize.searchParams.get('scope'), 'openid');
    assert.equal(authorize.searchParams.get('client_id'), clientId);
    assert.equal(authorize.searchParams.get('redirect_uri'), publicUrl + '/api/auth/callback');
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(authorize.searchParams.get('nonce'));

    const cookie = secureCookie(response, '__Host-sprout_login');
    const code = provider.authorize(authorize, claims);
    const callback = new URL(origin + '/api/auth/callback');
    callback.search = new URLSearchParams({ code, state: code, iss: provider.issuer }).toString();
    return { callback, cookie };
  }

  const sessionCookie = await withServer(database, async (origin) => {
    assert.equal((await request(origin, '/healthz')).status, 204);
    assert.deepEqual(await json(await request(origin, '/api/auth/session'), 200), { enabled: true, authenticated: false });
    const entries = await request(origin, '/api/journal');
    assert.equal(entries.headers.get('cache-control'), 'no-store');
    await json(entries, 401);
    await json(await request(origin, '/api/children/1/photo'), 401);
    await json(await request(origin, '/api/children', 'POST', {}), 401);
    await json(await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { origin: 'https://other.example.test' }, body: new URLSearchParams()
    }), 403);

    for (const invalidClaims of [{ nonce: 'wrong' }, { aud: 'other-client' }, { exp: 1 }]) {
      const attempt = await begin(origin, invalidClaims);
      const rejected = await fetch(attempt.callback, { redirect: 'manual', headers: { cookie: attempt.cookie } });
      assert.equal(rejected.headers.get('location'), '/?signin=failed');
      assert.ok(!rejected.headers.getSetCookie().some((value) => value.startsWith('__Host-sprout_session=')));
    }

    const attempt = await begin(origin);
    const badState = new URL(attempt.callback);
    badState.searchParams.set('state', 'wrong');
    const rejected = await fetch(badState, { redirect: 'manual', headers: { cookie: attempt.cookie } });
    assert.equal(rejected.headers.get('location'), '/?signin=failed');
    const unbound = await fetch(attempt.callback, { redirect: 'manual' });
    assert.equal(unbound.headers.get('location'), '/?signin=failed');
    const signedIn = await fetch(attempt.callback, { redirect: 'manual', headers: { cookie: attempt.cookie } });
    assert.equal(signedIn.headers.get('location'), '/children/1');
    const session = secureCookie(signedIn, '__Host-sprout_session');
    const sessionHeader = signedIn.headers.getSetCookie().find((value) => value.startsWith(session + ';'));
    assert.ok(sessionHeader?.split('; ').includes(`Max-Age=${maxSeconds}`));
    using db = new DatabaseSync(database);
    const initial = db.prepare('SELECT expires_at - idle_expires_at AS gap FROM oidc_sessions').get();
    assert.equal(initial?.gap, maxSeconds - idleSeconds);
    const replay = await fetch(attempt.callback, { redirect: 'manual', headers: { cookie: attempt.cookie } });
    assert.equal(replay.headers.get('location'), '/?signin=failed');

    const child = { name: 'Example', gender: 'girl', birthDate: '2018-04-09', photo: `data:image/webp;base64,${pixel.toString('base64')}` };
    await json(await fetch(origin + '/api/children', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: session, origin: 'https://other.example.test' },
      body: JSON.stringify(child)
    }), 403);
    await json<Child>(await fetch(origin + '/api/children', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: session, origin: publicUrl },
      body: JSON.stringify(child)
    }), 201);
    const photo = await fetch(origin + '/api/children/1/photo', { headers: { cookie: session } });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), pixel);
    return session;
  }, settings);

  await withServer(database, async (origin) => {
    const headers = { cookie: sessionCookie };
    const status = async () => json(await fetch(origin + '/api/auth/session', { headers }), 200);
    using db = new DatabaseSync(database);
    const deadlines = db.prepare('SELECT expires_at, idle_expires_at FROM oidc_sessions');
    db.exec('UPDATE oidc_sessions SET idle_expires_at = unixepoch() + 60');
    const before = deadlines.get();
    assert.deepEqual(await status(), { enabled: true, authenticated: true });
    await json(await fetch(origin + '/api/children', { method: 'POST', headers }), 403);
    assert.deepEqual(deadlines.get(), before);

    const renewalStarted = Math.floor(Date.now() / 1000);
    await json<Journal>(await fetch(origin + '/api/journal', { headers }), 200);
    const renewed = deadlines.get();
    assert.equal(renewed?.expires_at, before?.expires_at);
    assert.ok(Number(renewed?.idle_expires_at) >= renewalStarted + idleSeconds);
    assert.ok(Number(renewed?.idle_expires_at) <= Math.floor(Date.now() / 1000) + idleSeconds);

    const setDeadlines = db.prepare('UPDATE oidc_sessions SET expires_at = unixepoch() + ?, idle_expires_at = unixepoch() + ?');
    setDeadlines.run(60, 30);
    await json<Journal>(await fetch(origin + '/api/journal', { headers }), 200);
    const capped = deadlines.get();
    assert.equal(capped?.expires_at, capped?.idle_expires_at);

    for (const [maxRemaining, idleRemaining] of [[60, 0], [0, 60]]) {
      setDeadlines.run(maxRemaining, idleRemaining);
      assert.deepEqual(await status(), { enabled: true, authenticated: false });
      await json(await fetch(origin + '/api/journal', { headers }), 401);
    }

    setDeadlines.run(60, 60);
    await json(await fetch(origin + '/api/auth/logout', { method: 'POST', headers }), 403);
    const logout = await fetch(origin + '/api/auth/logout', { method: 'POST', headers: { ...headers, origin: publicUrl } });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.getSetCookie().join('\n'), /__Host-sprout_session=;/);
    await json(await fetch(origin + '/api/journal', { headers }), 401);
  }, settings);
});
