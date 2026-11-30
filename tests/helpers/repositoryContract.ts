import { afterEach, describe, expect, it } from 'vitest';
import {
  RepositoryError,
  RevisionConflictError,
  type DocKey,
  type Repository,
} from '../../src/app/ports/Repository';

export interface RepoHarness {
  repo: Repository;
  cleanup(): Promise<void>;
}

const PLAN: DocKey = { collection: 'plan', id: 'main' };
const scen = (id: string): DocKey => ({ collection: 'scenarios', id });

/** Behaviour every Repository implementation must have. `make(keep)` builds a fresh repo keeping `keep` backups. */
export function repositoryContract(name: string, make: (keep: number) => Promise<RepoHarness>): void {
  describe(`Repository contract: ${name}`, () => {
    let h: RepoHarness | null = null;
    afterEach(async () => {
      await h?.cleanup();
      h = null;
    });
    const setup = async (keep = 3) => {
      h = await make(keep);
      return h.repo;
    };

    it('returns null for a missing document', async () => {
      const repo = await setup();
      expect(await repo.read(PLAN)).toBeNull();
      expect(await repo.list('plan')).toEqual([]);
    });

    it('creates revision 1, then increments on every write', async () => {
      const repo = await setup();
      const a = await repo.write(PLAN, { x: 1 }, { expectedRevision: null, schemaVersion: 1 });
      expect(a).toMatchObject({ revision: 1, schemaVersion: 1, data: { x: 1 } });
      expect(typeof a.updatedAt).toBe('string');
      const b = await repo.write(PLAN, { x: 2 }, { expectedRevision: 1, schemaVersion: 1 });
      expect(b.revision).toBe(2);
      expect((await repo.read(PLAN))?.data).toEqual({ x: 2 });
      expect(await repo.list('plan')).toEqual(['main']);
    });

    it('rejects a stale or wrong expectedRevision with a conflict and changes nothing', async () => {
      const repo = await setup();
      await repo.write(PLAN, { x: 1 }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write(PLAN, { x: 2 }, { expectedRevision: 1, schemaVersion: 1 });
      await expect(repo.write(PLAN, { x: 3 }, { expectedRevision: 1, schemaVersion: 1 })).rejects.toBeInstanceOf(
        RevisionConflictError,
      );
      await expect(repo.write(PLAN, { x: 3 }, { expectedRevision: null, schemaVersion: 1 })).rejects.toBeInstanceOf(
        RevisionConflictError,
      );
      expect((await repo.read(PLAN))?.data).toEqual({ x: 2 });
    });

    it('rejects expecting an existing revision for a document that does not exist', async () => {
      const repo = await setup();
      await expect(repo.write(PLAN, {}, { expectedRevision: 4, schemaVersion: 1 })).rejects.toBeInstanceOf(
        RevisionConflictError,
      );
    });

    it('keeps the previous version as a backup on every overwrite', async () => {
      const repo = await setup();
      await repo.write(PLAN, { v: 'one' }, { expectedRevision: null, schemaVersion: 1 });
      expect(await repo.listBackups(PLAN)).toEqual([]);
      await repo.write(PLAN, { v: 'two' }, { expectedRevision: 1, schemaVersion: 1 });
      await repo.write(PLAN, { v: 'three' }, { expectedRevision: 2, schemaVersion: 1 });
      expect(await repo.listBackups(PLAN)).toEqual(['r000002', 'r000001']);
      expect((await repo.readBackup(PLAN, 'r000001'))?.data).toEqual({ v: 'one' });
      expect((await repo.readBackup(PLAN, 'r000002'))?.data).toEqual({ v: 'two' });
      expect(await repo.readBackup(PLAN, 'r000099')).toBeNull();
    });

    it('keeps only the newest N backups (rolling)', async () => {
      const repo = await setup(3);
      let rev: number | null = null;
      for (let i = 1; i <= 7; i++) {
        const env: { revision: number } = await repo.write(PLAN, { i }, { expectedRevision: rev, schemaVersion: 1 });
        rev = env.revision;
      }
      // 7 writes -> backups of revisions 1..6 existed; only the newest 3 remain.
      expect(await repo.listBackups(PLAN)).toEqual(['r000006', 'r000005', 'r000004']);
    });

    it('serialises concurrent writes: exactly one of two writes from the same revision wins', async () => {
      const repo = await setup();
      await repo.write(PLAN, { n: 0 }, { expectedRevision: null, schemaVersion: 1 });
      const results = await Promise.allSettled([
        repo.write(PLAN, { n: 'a' }, { expectedRevision: 1, schemaVersion: 1 }),
        repo.write(PLAN, { n: 'b' }, { expectedRevision: 1, schemaVersion: 1 }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(rejected.reason).toBeInstanceOf(RevisionConflictError);
      expect((await repo.read(PLAN))?.revision).toBe(2);
    });

    it('lists scenarios sorted and removes one while keeping its last version as a backup', async () => {
      const repo = await setup();
      await repo.write(scen('beta'), { n: 'b' }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write(scen('alpha'), { n: 'a' }, { expectedRevision: null, schemaVersion: 1 });
      expect(await repo.list('scenarios')).toEqual(['alpha', 'beta']);
      await repo.remove(scen('alpha'));
      expect(await repo.read(scen('alpha'))).toBeNull();
      expect(await repo.list('scenarios')).toEqual(['beta']);
      expect((await repo.readBackup(scen('alpha'), 'r000001'))?.data).toEqual({ n: 'a' });
      await repo.remove(scen('alpha')); // removing a missing document is a no-op
    });

    it('stores programmes as many documents, like scenarios, and keeps singletons singletons', async () => {
      const repo = await setup();
      const prog = (id: string): DocKey => ({ collection: 'programmes', id });
      await repo.write(prog('xx-ay2030'), { n: 1 }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write(prog('aa-ay2031'), { n: 2 }, { expectedRevision: null, schemaVersion: 1 });
      expect(await repo.list('programmes')).toEqual(['aa-ay2031', 'xx-ay2030']);
      expect(await repo.list('scenarios')).toEqual([]);
      await repo.write(prog('aa-ay2031'), { n: 3 }, { expectedRevision: 1, schemaVersion: 1 });
      expect((await repo.readBackup(prog('aa-ay2031'), 'r000001'))?.data).toEqual({ n: 2 });
      await expect(repo.read({ collection: 'programmes', id: '../x' })).rejects.toMatchObject({ code: 'invalid-key' });
    });

    it('refuses keys that could escape the data folder or break the naming rules', async () => {
      const repo = await setup();
      const bad: DocKey[] = [
        { collection: 'scenarios', id: '../escape' },
        { collection: 'scenarios', id: '..' },
        { collection: 'scenarios', id: 'a/b' },
        { collection: 'scenarios', id: 'a\\b' },
        { collection: 'scenarios', id: 'UPPER' },
        { collection: 'scenarios', id: '' },
        { collection: 'plan', id: 'other' },
        { collection: 'settings', id: 'x' },
        { collection: 'nonsense' as DocKey['collection'], id: 'main' },
      ];
      for (const key of bad) {
        await expect(repo.read(key), JSON.stringify(key)).rejects.toMatchObject({ code: 'invalid-key' });
        await expect(
          repo.write(key, {}, { expectedRevision: null, schemaVersion: 1 }),
          JSON.stringify(key),
        ).rejects.toBeInstanceOf(RepositoryError);
      }
      await expect(repo.readBackup(PLAN, '../../x')).rejects.toMatchObject({ code: 'invalid-key' });
    });

    it('stores settings and plan independently', async () => {
      const repo = await setup();
      await repo.write({ collection: 'settings', id: 'main' }, { theme: 'dark' }, { expectedRevision: null, schemaVersion: 1 });
      await repo.write(PLAN, { p: 1 }, { expectedRevision: null, schemaVersion: 1 });
      expect((await repo.read({ collection: 'settings', id: 'main' }))?.data).toEqual({ theme: 'dark' });
      expect((await repo.read(PLAN))?.data).toEqual({ p: 1 });
    });
  });
}
