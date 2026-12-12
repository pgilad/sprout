import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Child, Journal, Measurement } from '../web/src/lib/journal.ts';

const executable = fileURLToPath(new URL('../target/release/sprout-journal', import.meta.url));
const pixel = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQ7aL3v/+BiOh/AAA=', 'base64');

async function withServer<T>(database: string, run: (origin: string) => Promise<T>) {
  const server = spawn(executable, {
    env: { ...process.env, SPROUT_DB: database, SPROUT_ADDR: '127.0.0.1:0' },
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

test('serves the journal, corrects readings, and keeps them in SQLite after restart', { timeout: 25_000 }, async (t) => {
  const scratch = join(tmpdir(), 'agent-scratch', process.env.CLAUDE_CODE_SESSION_ID || 'shared');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'sprout-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const database = join(directory, 'journal.sqlite3');
  const profile = { name: 'Example', gender: 'girl', birthDate: '2018-04-09' };

  const saved = await withServer(database, async (origin) => {
    const home = await request(origin, '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /rel="manifest"/);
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
