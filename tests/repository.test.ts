import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { JsonFileRepository } from '../src/infra/json-file/JsonFileRepository';
import { HttpRepository } from '../src/infra/http/HttpRepository';
import { KeyValueRepository, MemoryKeyValueStore, inProcessLock } from '../src/infra/browser/KeyValueRepository';
import { chooseStorageMode } from '../src/ui/storageMode';
import { startApiServer } from './helpers/apiServer';
import type { Clock } from '../src/app/ports/Clock';
import { repositoryContract, type RepoHarness } from './helpers/repositoryContract';

let tick = 0;
const clock: Clock = { now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString() };

async function tmpDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'sem-mapper-test-'));
}

repositoryContract('MemoryRepository', async (keep) => ({
  repo: new MemoryRepository(clock, keep),
  cleanup: async () => undefined,
}));

repositoryContract('KeyValueRepository (browser storage, in-memory store)', async (keep) => ({
  repo: new KeyValueRepository(new MemoryKeyValueStore(), clock, inProcessLock(), keep),
  cleanup: async () => undefined,
}));

repositoryContract('JsonFileRepository', async (keep) => {
  const dir = await tmpDir();
  return {
    repo: new JsonFileRepository(dir, { clock, keepBackups: keep }),
    cleanup: () => fs.rm(dir, { recursive: true, force: true }),
  };
});

repositoryContract('HttpRepository (via API server + JsonFileRepository)', async (keep) => {
  const s = await startApiServer(keep);
  // A browser adds Origin to non-GET requests itself; plain Node fetch does not.
  const fetchFn: typeof fetch = (input, init) =>
    fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: s.baseUrl } });
  const h: RepoHarness = { repo: new HttpRepository({ baseUrl: s.baseUrl, fetchFn }), cleanup: s.stop };
  return h;
});

describe('JsonFileRepository: on-disk behaviour', () => {
  it('survives a "restart": a new instance on the same folder sees the saved data and revision', async () => {
    const dir = await tmpDir();
    try {
      const a = new JsonFileRepository(dir, { clock });
      await a.write({ collection: 'plan', id: 'main' }, { saved: true }, { expectedRevision: null, schemaVersion: 1 });
      const b = new JsonFileRepository(dir, { clock });
      const doc = await b.read<{ saved: boolean }>({ collection: 'plan', id: 'main' });
      expect(doc).toMatchObject({ revision: 1, data: { saved: true } });
      await b.write({ collection: 'plan', id: 'main' }, { saved: 2 }, { expectedRevision: 1, schemaVersion: 1 });
      expect((await a.read({ collection: 'plan', id: 'main' }))?.revision).toBe(2);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('writes the documented file layout and leaves no temp files behind', async () => {
    const dir = await tmpDir();
    try {
      const repo = new JsonFileRepository(dir, { clock });
      await repo.write({ collection: 'plan', id: 'main' }, { a: 1 }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write({ collection: 'plan', id: 'main' }, { a: 2 }, { expectedRevision: 1, schemaVersion: 1 });
      await repo.write({ collection: 'scenarios', id: 'one' }, { s: 1 }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write({ collection: 'settings', id: 'main' }, { t: 1 }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write({ collection: 'programmes', id: 'xx-ay2030' }, { p: 1 }, { expectedRevision: null, schemaVersion: 1 });
      const all = (await fs.readdir(dir, { recursive: true })).map((p) => p.replace(/\\/g, '/')).sort();
      expect(all).toContain('plan.json');
      expect(all).toContain('settings.json');
      expect(all).toContain('scenarios/one.json');
      expect(all).toContain('programmes/xx-ay2030.json');
      expect(all).toContain('backups/plan/main/r000001.json');
      expect(all.filter((p) => p.endsWith('.tmp'))).toEqual([]);
      const onDisk = JSON.parse(await fs.readFile(path.join(dir, 'plan.json'), 'utf8')) as { revision: number; data: unknown };
      expect(onDisk).toMatchObject({ schemaVersion: 1, revision: 2, data: { a: 2 } });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('backs up the previous file byte-for-byte', async () => {
    const dir = await tmpDir();
    try {
      const repo = new JsonFileRepository(dir, { clock });
      const key = { collection: 'plan', id: 'main' } as const;
      await repo.write(key, { a: 1 }, { expectedRevision: null, schemaVersion: 1 });
      const before = await fs.readFile(path.join(dir, 'plan.json'), 'utf8');
      await repo.write(key, { a: 2 }, { expectedRevision: 1, schemaVersion: 1 });
      const backup = await fs.readFile(path.join(dir, 'backups', 'plan', 'main', 'r000001.json'), 'utf8');
      expect(backup).toBe(before);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('ignores a stale temp file left by a crashed write and still writes correctly', async () => {
    const dir = await tmpDir();
    try {
      const repo = new JsonFileRepository(dir, { clock });
      const key = { collection: 'plan', id: 'main' } as const;
      await repo.write(key, { good: true }, { expectedRevision: null, schemaVersion: 1 });
      await fs.writeFile(path.join(dir, 'plan.json.99999.0.tmp'), '{"half-written', 'utf8');
      expect((await repo.read(key))?.data).toEqual({ good: true });
      await repo.write(key, { good: 2 }, { expectedRevision: 1, schemaVersion: 1 });
      expect((await repo.read(key))?.data).toEqual({ good: 2 });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses to read or overwrite a corrupt file, and leaves it untouched', async () => {
    const dir = await tmpDir();
    try {
      const repo = new JsonFileRepository(dir, { clock });
      const key = { collection: 'plan', id: 'main' } as const;
      await fs.writeFile(path.join(dir, 'plan.json'), '{ not json', 'utf8');
      await expect(repo.read(key)).rejects.toMatchObject({ code: 'corrupt-document' });
      await expect(repo.write(key, {}, { expectedRevision: null, schemaVersion: 1 })).rejects.toMatchObject({
        code: 'corrupt-document',
      });
      expect(await fs.readFile(path.join(dir, 'plan.json'), 'utf8')).toBe('{ not json');

      await fs.writeFile(path.join(dir, 'plan.json'), JSON.stringify({ hello: 'world' }), 'utf8');
      await expect(repo.read(key)).rejects.toMatchObject({ code: 'corrupt-document' });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('a failed write leaves the existing file intact', async () => {
    const dir = await tmpDir();
    try {
      const repo = new JsonFileRepository(dir, { clock });
      const key = { collection: 'plan', id: 'main' } as const;
      await repo.write(key, { keep: 'me' }, { expectedRevision: null, schemaVersion: 1 });
      // Data that cannot be serialised makes the write fail before anything touches disk.
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      await expect(repo.write(key, cyclic, { expectedRevision: 1, schemaVersion: 1 })).rejects.toThrow();
      expect(await repo.read(key)).toMatchObject({ revision: 1, data: { keep: 'me' } });
      expect((await fs.readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('lists scenarios from disk and returns [] when the folder does not exist', async () => {
    const dir = await tmpDir();
    try {
      const repo = new JsonFileRepository(path.join(dir, 'does-not-exist-yet'), { clock });
      expect(await repo.list('scenarios')).toEqual([]);
      expect(await repo.listBackups({ collection: 'plan', id: 'main' })).toEqual([]);
      expect(await repo.list('settings')).toEqual([]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('MemoryRepository isolation', () => {
  it('does not share object references with callers', async () => {
    const repo = new MemoryRepository(clock);
    const key = { collection: 'plan', id: 'main' } as const;
    const data = { list: [1] };
    await repo.write(key, data, { expectedRevision: null, schemaVersion: 1 });
    data.list.push(2);
    const read = await repo.read<{ list: number[] }>(key);
    expect(read?.data.list).toEqual([1]);
    read?.data.list.push(3);
    expect((await repo.read<{ list: number[] }>(key))?.data.list).toEqual([1]);
  });
});

describe('KeyValueRepository: browser storage behaviour', () => {
  it('survives a reload: a new repository on the same store sees the saved data and revision', async () => {
    const store = new MemoryKeyValueStore();
    const a = new KeyValueRepository(store, clock);
    await a.write({ collection: 'plan', id: 'main' }, { saved: true }, { expectedRevision: null, schemaVersion: 1 });
    const b = new KeyValueRepository(store, clock);
    expect(await b.read({ collection: 'plan', id: 'main' })).toMatchObject({ revision: 1, data: { saved: true } });
  });

  it('refuses a stored value that is not a document instead of treating it as missing', async () => {
    const store = new MemoryKeyValueStore();
    await store.set('doc/plan/main', { not: 'an envelope' });
    const repo = new KeyValueRepository(store, clock);
    await expect(repo.read({ collection: 'plan', id: 'main' })).rejects.toMatchObject({ code: 'corrupt-document' });
  });

  it('keeps one collection out of another when listing (programmes vs a programme-like scenario id)', async () => {
    const repo = new KeyValueRepository(new MemoryKeyValueStore(), clock);
    await repo.write({ collection: 'programmes', id: 'p1' }, {}, { expectedRevision: null, schemaVersion: 1 });
    await repo.write({ collection: 'scenarios', id: 'p1' }, {}, { expectedRevision: null, schemaVersion: 1 });
    await repo.remove({ collection: 'scenarios', id: 'p1' });
    expect(await repo.list('programmes')).toEqual(['p1']);
    expect(await repo.list('scenarios')).toEqual([]);
  });

  it('clamps keepBackups to at least 1 and rejects invalid collections across repos', async () => {
    const repo = new KeyValueRepository(new MemoryKeyValueStore(), clock, inProcessLock(), 0);
    const key = { collection: 'plan', id: 'main' } as const;
    await repo.write(key, { v: 1 }, { expectedRevision: null, schemaVersion: 1 });
    await repo.write(key, { v: 2 }, { expectedRevision: 1, schemaVersion: 1 });
    expect(await repo.listBackups(key)).toEqual(['r000001']);

    await expect(repo.list('unknown' as 'plan')).rejects.toMatchObject({ code: 'invalid-key' });
    await expect(new MemoryRepository(clock).list('unknown' as 'plan')).rejects.toMatchObject({ code: 'invalid-key' });
    await expect(new HttpRepository({ baseUrl: 'http://localhost:0' }).list('unknown' as 'plan')).rejects.toMatchObject({ code: 'invalid-key' });
    const dir = await tmpDir();
    try {
      await expect(new JsonFileRepository(dir, { clock }).list('unknown' as 'plan')).rejects.toMatchObject({ code: 'invalid-key' });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('does not create or prune backups when structuredClone fails', async () => {
    const store = new MemoryKeyValueStore();
    const repo = new KeyValueRepository(store, clock, inProcessLock(), 1);
    const key = { collection: 'plan', id: 'main' } as const;
    await repo.write(key, { v: 1 }, { expectedRevision: null, schemaVersion: 1 });
    await repo.write(key, { v: 2 }, { expectedRevision: 1, schemaVersion: 1 });
    await expect(repo.write(key, { fn: () => 1 }, { expectedRevision: 2, schemaVersion: 1 })).rejects.toThrow();
    expect(await repo.listBackups(key)).toEqual(['r000001']);
    expect((await repo.read(key))?.revision).toBe(2);
  });
});

describe('storage mode', () => {
  it('uses the local server only on this computer, and the browser anywhere else', () => {
    expect(chooseStorageMode('localhost')).toBe('server');
    expect(chooseStorageMode('127.0.0.1')).toBe('server');
    expect(chooseStorageMode('[::1]')).toBe('server');
    expect(chooseStorageMode('sem-mapper.vercel.app')).toBe('browser');
  });

  it('follows an explicit VITE_STORAGE setting and ignores unknown values', () => {
    expect(chooseStorageMode('localhost', 'browser')).toBe('browser');
    expect(chooseStorageMode('example.com', 'server')).toBe('server');
    expect(chooseStorageMode('example.com', 'cloud')).toBe('browser');
  });
});
