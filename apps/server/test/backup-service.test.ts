import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import type {
  BackupRunRecord,
  DbIntegrityReport,
} from '@dao-of-go/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSafeBackupRemoteUrl,
  BackupService,
  normalizeRepoDisplayUrl,
  verifyBackupSnapshotFile,
  verifyClonedBackupRepo,
  type BackupRepository,
} from '../src/backup/index.js';

const execFileAsync = promisify(execFile);

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function initBareRepo(dir: string, name = 'remote-backup.git'): Promise<string> {
  const bareDir = path.join(dir, name);
  await fs.mkdir(bareDir, { recursive: true });
  await execFileAsync('git', ['init', '--bare', bareDir]);
  return bareDir;
}

async function getBareCommitCount(bareDir: string, branch = 'main'): Promise<number> {
  try {
    const res = await execFileAsync('git', ['rev-list', '--count', branch], { cwd: bareDir });
    return Number(res.stdout.trim());
  } catch {
    return 0;
  }
}

type TestBackupRunRecord = BackupRunRecord & {
  readonly changeGeneration?: number;
};

class TestSqliteBackupRepo implements BackupRepository {
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly runsInMemory: boolean;
  private readonly memRuns: TestBackupRunRecord[] = [];
  private latestContentChangeAt: string | null = null;
  private snapshotHook: (() => Promise<void>) | null = null;

  constructor(dbPath: string, options?: { readonly runsInMemory?: boolean }) {
    this.dbPath = dbPath;
    this.runsInMemory = options?.runsInMemory ?? false;
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (2, '2026-12-19T00:00:00.000Z');

      CREATE TABLE IF NOT EXISTS backup_meta (
        key TEXT PRIMARY KEY,
        value_int INTEGER NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO backup_meta (key, value_int) VALUES ('change_generation', 0);

      CREATE TABLE IF NOT EXISTS games (
        game_id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        phase TEXT NOT NULL,
        board_size INTEGER NOT NULL,
        move_count INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS game_moves (
        move_id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE
      ) STRICT;

      CREATE TABLE IF NOT EXISTS game_turns (
        turn_id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS banter_entries (
        banter_id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE
      ) STRICT;

      CREATE TABLE IF NOT EXISTS artifacts (
        artifact_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS artifact_heads (
        scope_key TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE
      ) STRICT;

      CREATE TABLE IF NOT EXISTS journal_entries (
        entry_id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS jobs (
        job_id TEXT PRIMARY KEY
      ) STRICT;

      CREATE TABLE IF NOT EXISTS backup_runs (
        run_id TEXT PRIMARY KEY,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        snapshot_sha256 TEXT,
        integrity_ok INTEGER NOT NULL,
        games_count INTEGER NOT NULL,
        turns_count INTEGER NOT NULL,
        artifacts_count INTEGER NOT NULL,
        journal_count INTEGER NOT NULL,
        db_bytes INTEGER,
        change_generation INTEGER,
        commit_sha TEXT,
        error TEXT
      ) STRICT;
    `);
  }

  close(): void {
    this.db.close();
  }

  setSnapshotHook(hook: (() => Promise<void>) | null): void {
    this.snapshotHook = hook;
  }

  insertSampleGame(input: {
    readonly gameId: string;
    readonly updatedAt: string;
    readonly withTurn?: boolean;
    readonly withArtifact?: boolean;
    readonly withJournal?: boolean;
  }): void {
    this.db
      .prepare(
        'INSERT INTO games (game_id, revision, phase, board_size, move_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(input.gameId, 1, 'playing', 9, 2, input.updatedAt);
    if (input.withTurn) {
      this.db
        .prepare('INSERT INTO game_turns (turn_id, game_id, updated_at) VALUES (?, ?, ?)')
        .run(`turn-${input.gameId}`, input.gameId, input.updatedAt);
    }
    if (input.withArtifact) {
      this.db
        .prepare('INSERT INTO artifacts (artifact_id, created_at) VALUES (?, ?)')
        .run(`art-${input.gameId}`, input.updatedAt);
    }
    if (input.withJournal) {
      this.db
        .prepare('INSERT INTO journal_entries (entry_id, updated_at) VALUES (?, ?)')
        .run(`jrnl-${input.gameId}`, input.updatedAt);
    }
    this.db
      .prepare("UPDATE backup_meta SET value_int = value_int + 1 WHERE key = 'change_generation'")
      .run();
    this.latestContentChangeAt = input.updatedAt;
  }

  async getChangeGeneration(): Promise<number> {
    const row = this.db
      .prepare("SELECT value_int FROM backup_meta WHERE key = 'change_generation'")
      .get() as { value_int?: number } | undefined;
    return Number(row?.value_int ?? 0);
  }

  async checkIntegrity(mode: 'quick' | 'full' = 'quick'): Promise<DbIntegrityReport> {
    const stmt = mode === 'full' ? 'PRAGMA integrity_check' : 'PRAGMA quick_check';
    const rows = this.db.prepare(stmt).all() as Array<Record<string, unknown>>;
    const messages = rows.map((row) => String(Object.values(row)[0] ?? ''));
    const fkErrors = this.db.prepare('PRAGMA foreign_key_check').all().length;
    const stat = await fs.stat(this.dbPath).catch(() => null);
    return {
      ok: messages.length === 1 && messages[0] === 'ok' && fkErrors === 0,
      mode,
      messages,
      foreignKeyErrors: fkErrors,
      schemaVersion: 2,
      counts: {
        games: Number((this.db.prepare('SELECT COUNT(*) AS c FROM games').get() as { c: number }).c),
        moves: Number((this.db.prepare('SELECT COUNT(*) AS c FROM game_moves').get() as { c: number }).c),
        turns: Number((this.db.prepare('SELECT COUNT(*) AS c FROM game_turns').get() as { c: number }).c),
        banterEntries: Number(
          (this.db.prepare('SELECT COUNT(*) AS c FROM banter_entries').get() as { c: number }).c,
        ),
        artifacts: Number(
          (this.db.prepare('SELECT COUNT(*) AS c FROM artifacts').get() as { c: number }).c,
        ),
        artifactHeads: Number(
          (this.db.prepare('SELECT COUNT(*) AS c FROM artifact_heads').get() as { c: number }).c,
        ),
        journalEntries: Number(
          (this.db.prepare('SELECT COUNT(*) AS c FROM journal_entries').get() as { c: number }).c,
        ),
        jobs: Number((this.db.prepare('SELECT COUNT(*) AS c FROM jobs').get() as { c: number }).c),
        backupRuns: (await this.listBackupRuns(1000)).length,
      },
      dbBytes: stat?.size ?? null,
      checkedAt: new Date().toISOString(),
    };
  }

  async createOnlineSnapshot(destPath: string): Promise<void> {
    if (this.snapshotHook) {
      await this.snapshotHook();
    }
    await backup(this.db, destPath);
  }

  async listBackupRuns(limit = 20): Promise<readonly TestBackupRunRecord[]> {
    if (this.runsInMemory) {
      return [...this.memRuns].reverse().slice(0, limit);
    }
    const rows = this.db
      .prepare('SELECT * FROM backup_runs ORDER BY started_at DESC, rowid DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      runId: String(row.run_id),
      trigger: String(row.trigger),
      status: row.status as BackupRunRecord['status'],
      startedAt: String(row.started_at),
      finishedAt: row.finished_at === null ? null : String(row.finished_at),
      snapshotSha256: row.snapshot_sha256 === null ? null : String(row.snapshot_sha256),
      integrityOk: Boolean(row.integrity_ok),
      gamesCount: Number(row.games_count),
      turnsCount: Number(row.turns_count),
      artifactsCount: Number(row.artifacts_count),
      journalCount: Number(row.journal_count),
      dbBytes: row.db_bytes === null ? null : Number(row.db_bytes),
      changeGeneration:
        row.change_generation === null || row.change_generation === undefined
          ? undefined
          : Number(row.change_generation),
      commitSha: row.commit_sha === null ? null : String(row.commit_sha),
      error: row.error === null ? null : String(row.error),
    }));
  }

  async getLatestBackupRun(): Promise<TestBackupRunRecord | null> {
    const runs = await this.listBackupRuns(1);
    return runs[0] ?? null;
  }

  async getLastSuccessfulBackupRun(): Promise<TestBackupRunRecord | null> {
    const runs = await this.listBackupRuns(100);
    return runs.find((run) => run.status === 'completed') ?? null;
  }

  async countConsecutiveFailedBackupRuns(): Promise<number> {
    const runs = await this.listBackupRuns(100);
    let count = 0;
    for (const run of runs) {
      if (run.status === 'failed') {
        count += 1;
      } else if (run.status === 'completed') {
        break;
      }
    }
    return count;
  }

  async hasPendingChangesSince(sinceIso: string | null): Promise<boolean> {
    if (!this.latestContentChangeAt) return false;
    if (!sinceIso) return true;
    return this.latestContentChangeAt > sinceIso;
  }

  async createBackupRun(input: {
    readonly runId: string;
    readonly trigger: string;
    readonly startedAt: string;
  }): Promise<BackupRunRecord> {
    const record: BackupRunRecord = {
      runId: input.runId,
      trigger: input.trigger,
      status: 'running',
      startedAt: input.startedAt,
      finishedAt: null,
      snapshotSha256: null,
      integrityOk: false,
      gamesCount: 0,
      turnsCount: 0,
      artifactsCount: 0,
      journalCount: 0,
      dbBytes: null,
      commitSha: null,
      error: null,
    };
    if (this.runsInMemory) {
      this.memRuns.push(record);
      return record;
    }
    this.db
      .prepare(
        `INSERT INTO backup_runs (
          run_id, trigger, status, started_at, finished_at, snapshot_sha256,
          integrity_ok, games_count, turns_count, artifacts_count, journal_count,
          db_bytes, change_generation, commit_sha, error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.runId,
        record.trigger,
        record.status,
        record.startedAt,
        null,
        null,
        0,
        0,
        0,
        0,
        0,
        null,
        null,
        null,
        null,
      );
    return record;
  }

  async finishBackupRun(input: {
    readonly runId: string;
    readonly status: 'completed' | 'failed';
    readonly finishedAt: string;
    readonly snapshotSha256: string | null;
    readonly integrityOk: boolean;
    readonly gamesCount: number;
    readonly turnsCount: number;
    readonly artifactsCount: number;
    readonly journalCount: number;
    readonly dbBytes: number | null;
    readonly changeGeneration?: number;
    readonly commitSha: string | null;
    readonly error: string | null;
  }): Promise<TestBackupRunRecord> {
    if (this.runsInMemory) {
      const idx = this.memRuns.findIndex((r) => r.runId === input.runId);
      const prev = this.memRuns[idx];
      if (!prev) throw new Error(`Missing run ${input.runId}`);
      const updated: TestBackupRunRecord = {
        ...prev,
        status: input.status,
        finishedAt: input.finishedAt,
        snapshotSha256: input.snapshotSha256,
        integrityOk: input.integrityOk,
        gamesCount: input.gamesCount,
        turnsCount: input.turnsCount,
        artifactsCount: input.artifactsCount,
        journalCount: input.journalCount,
        dbBytes: input.dbBytes,
        changeGeneration: input.changeGeneration,
        commitSha: input.commitSha,
        error: input.error,
      };
      this.memRuns[idx] = updated;
      return updated;
    }

    this.db
      .prepare(
        `UPDATE backup_runs SET
          status = ?, finished_at = ?, snapshot_sha256 = ?, integrity_ok = ?,
          games_count = ?, turns_count = ?, artifacts_count = ?, journal_count = ?,
          db_bytes = ?, change_generation = ?, commit_sha = ?, error = ?
        WHERE run_id = ?`,
      )
      .run(
        input.status,
        input.finishedAt,
        input.snapshotSha256,
        input.integrityOk ? 1 : 0,
        input.gamesCount,
        input.turnsCount,
        input.artifactsCount,
        input.journalCount,
        input.dbBytes,
        input.changeGeneration ?? null,
        input.commitSha,
        input.error,
        input.runId,
      );
    const all = await this.listBackupRuns(100);
    const found = all.find((r) => r.runId === input.runId);
    if (!found) throw new Error(`Missing run ${input.runId}`);
    return found;
  }
}

describe('BackupService & verification', () => {
  it('enforces public-repo, query/fragment, and local-mirror URL safety guards', () => {
    expect(() => assertSafeBackupRemoteUrl('')).toThrow(/required/i);
    expect(() => assertSafeBackupRemoteUrl('   ')).toThrow(/required/i);
    expect(() => assertSafeBackupRemoteUrl('--upload-pack=evil')).toThrow(/Invalid/i);

    const forbidden = [
      'https://github.com/gvbgduh/dao-of-go',
      'https://github.com/gvbgduh/dao-of-go.git',
      'https://github.com/gvbgduh/dao-of-go.git/',
      'https://x-access-token:ghp_secret@github.com/GVBGDUH/dao-of-go.git',
      'git@github.com:gvbgduh/dao-of-go',
      'git@github.com:gvbgduh/dao-of-go.git',
      'ssh://git@github.com/gvbgduh/dao-of-go.git/',
    ];
    for (const url of forbidden) {
      expect(() => assertSafeBackupRemoteUrl(url)).toThrow(/public repository/i);
    }

    // Reject query parameters & hash fragments on URLs
    expect(() =>
      assertSafeBackupRemoteUrl('https://github.com/gvbgduh/dao-of-go-backup.git?token=abc'),
    ).toThrow(/query parameters or hash fragments/i);
    expect(() =>
      assertSafeBackupRemoteUrl('https://github.com/gvbgduh/dao-of-go-backup.git#main'),
    ).toThrow(/query parameters or hash fragments/i);

    // Reject local paths & file:// URLs unless allowLocalMirror: true
    expect(() => assertSafeBackupRemoteUrl('file:///tmp/backup.git')).toThrow(/allowLocalMirror/i);
    expect(() => assertSafeBackupRemoteUrl('/tmp/backup.git')).toThrow(/allowLocalMirror/i);

    expect(
      assertSafeBackupRemoteUrl('file:///tmp/backup.git', { allowLocalMirror: true }),
    ).toBe('file:///tmp/backup.git');
    expect(
      assertSafeBackupRemoteUrl('/tmp/backup.git', { allowLocalMirror: true }),
    ).toBe('/tmp/backup.git');

    // Strip credentials from canonical display URL
    expect(
      assertSafeBackupRemoteUrl('https://x-access-token:ghp_secret@github.com/gvbgduh/dao-of-go-backup.git'),
    ).toBe('https://github.com/gvbgduh/dao-of-go-backup.git');
    expect(assertSafeBackupRemoteUrl('git@github.com:gvbgduh/dao-of-go-private.git')).toBe(
      'git@github.com:gvbgduh/dao-of-go-private.git',
    );
    expect(
      normalizeRepoDisplayUrl('https://user:secret@github.com/org/private.git?foo=bar#baz'),
    ).toBe('https://github.com/org/private.git');
  });

  it('refuses to push to public github.com/gvbgduh/dao-of-go.git and never leaks credentials in status', async () => {
    const dir = await makeTempDir('dao-go-backup-guard-');
    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'));
    cleanups.push(async () => repo.close());

    const svc = new BackupService({
      repo,
      repoUrl: 'https://x-access-token:ghp_topsecret@github.com/gvbgduh/dao-of-go.git',
      worktreeDir: path.join(dir, 'worktree'),
      allowLfs: false,
    });

    await expect(svc.runBackup('manual')).rejects.toThrow(/public repository/i);
    const status = await svc.getStatus();
    expect(status.configured).toBe(true);
    expect(status.repoUrl).toBe('https://github.com/gvbgduh/dao-of-go.git');
    expect(status.repoUrl).not.toContain('ghp_topsecret');
    expect(status.consecutiveFailures).toBe(1);
    expect(status.lastRun?.status).toBe('failed');
    expect(status.warning).toMatch(/public repository/i);
    expect(status.warning).not.toContain('ghp_topsecret');
  });

  it('pushes initial snapshot, excludes ownership marker from remote, skips remote-verified no-op, and commits second update', async () => {
    const dir = await makeTempDir('dao-go-backup-flow-');
    const bareRepo = await initBareRepo(dir);
    const worktreeDir = path.join(dir, 'worktree');
    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'), {
      runsInMemory: true,
    });
    cleanups.push(async () => repo.close());

    repo.insertSampleGame({
      gameId: 'game-001',
      updatedAt: '2026-12-19T01:00:00.000Z',
      withTurn: true,
      withArtifact: true,
      withJournal: true,
    });

    const svc = new BackupService({
      repo,
      repoUrl: bareRepo,
      worktreeDir,
      allowLfs: false,
      allowLocalMirror: true,
    });

    const first = await svc.runBackup('manual');
    expect(first.skippedNoChanges).toBe(false);
    expect(first.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(first.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(first.run.status).toBe('completed');
    expect(first.run.integrityOk).toBe(true);
    expect((first.run as TestBackupRunRecord).changeGeneration).toBe(1);
    expect(first.run.gamesCount).toBe(1);
    expect(first.run.turnsCount).toBe(1);
    expect(first.run.artifactsCount).toBe(1);
    expect(first.run.journalCount).toBe(1);
    expect(await getBareCommitCount(bareRepo)).toBe(1);

    // Worktree contains marker + .git + backup files; marker is NOT committed in bare repo
    const entries = (await fs.readdir(worktreeDir)).sort();
    expect(entries).toEqual([
      '.dao-of-go-backup-worktree',
      '.git',
      'dao-of-go.sqlite',
      'manifest.json',
    ]);
    const treeRes = await execFileAsync('git', ['ls-tree', '--name-only', 'main'], {
      cwd: bareRepo,
    });
    expect(treeRes.stdout.trim().split(/\r?\n/).sort()).toEqual([
      'dao-of-go.sqlite',
      'manifest.json',
    ]);

    const verifiedFile = await verifyBackupSnapshotFile(
      path.join(worktreeDir, 'dao-of-go.sqlite'),
      first.snapshotSha256!,
    );
    expect(verifiedFile.integrityCheck).toBe('ok');
    expect(verifiedFile.foreignKeyErrors).toBe(0);
    expect(verifiedFile.schemaVersion).toBe(2);
    expect(verifiedFile.changeGeneration).toBe(1);
    expect(verifiedFile.counts.games).toBe(1);

    await expect(
      verifyBackupSnapshotFile(path.join(worktreeDir, 'dao-of-go.sqlite'), '0'.repeat(64)),
    ).rejects.toThrow(/SHA-256 mismatch/i);

    const clonedCheck1 = await verifyClonedBackupRepo(bareRepo, {
      allowLfs: false,
      allowLocalMirror: true,
    });
    expect(clonedCheck1.manifest.snapshotSha256).toBe(first.snapshotSha256);
    expect(clonedCheck1.verified.counts.games).toBe(1);
    expect(clonedCheck1.manifest.games.map((g) => g.gameId)).toEqual(['game-001']);
    expect((await svc.getStatus()).pendingChanges).toBe(false);

    // Second run with unchanged DB snapshot should skip creating a duplicate commit
    const noop = await svc.runBackup('scheduled');
    expect(noop.skippedNoChanges).toBe(true);
    expect(noop.commitSha).toBe(first.commitSha);
    expect(noop.snapshotSha256).toBe(first.snapshotSha256);
    expect(await getBareCommitCount(bareRepo)).toBe(1);

    // Add a second game and verify pendingChanges + new commit + cloned verification
    repo.insertSampleGame({
      gameId: 'game-002',
      updatedAt: new Date(Date.now() + 1000).toISOString(),
      withTurn: true,
      withArtifact: false,
      withJournal: true,
    });
    const pendingStatus = await svc.getStatus();
    expect(pendingStatus.pendingChanges).toBe(true);

    const second = await svc.runBackup('turn_completed');
    expect(second.skippedNoChanges).toBe(false);
    expect(second.commitSha).not.toBe(first.commitSha);
    expect(second.snapshotSha256).not.toBe(first.snapshotSha256);
    expect((second.run as TestBackupRunRecord).changeGeneration).toBe(2);
    expect(await getBareCommitCount(bareRepo)).toBe(2);
    expect((await svc.getStatus()).pendingChanges).toBe(false);

    const clonedCheck2 = await verifyClonedBackupRepo(bareRepo, {
      allowLfs: false,
      allowLocalMirror: true,
    });
    expect(clonedCheck2.verified.counts.games).toBe(2);
    expect(clonedCheck2.verified.counts.turns).toBe(2);
    expect(clonedCheck2.verified.counts.artifacts).toBe(1);
    expect(clonedCheck2.verified.counts.journalEntries).toBe(2);
    expect(clonedCheck2.manifest.games.map((g) => g.gameId)).toEqual(['game-001', 'game-002']);
  });

  it('refuses pre-existing non-empty worktreeDir lacking ownership marker and leaves files untouched', async () => {
    const dir = await makeTempDir('dao-go-backup-marker-');
    const bareRepo = await initBareRepo(dir);
    const worktreeDir = path.join(dir, 'user-folder');
    await fs.mkdir(worktreeDir, { recursive: true });
    const sentinelFile = path.join(worktreeDir, 'important.txt');
    await fs.writeFile(sentinelFile, 'do-not-delete', 'utf8');

    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'));
    cleanups.push(async () => repo.close());

    const svc = new BackupService({
      repo,
      repoUrl: bareRepo,
      worktreeDir,
      allowLfs: false,
      allowLocalMirror: true,
    });

    await expect(svc.runBackup('manual')).rejects.toThrow(/\.dao-of-go-backup-worktree/);
    expect(await fs.readFile(sentinelFile, 'utf8')).toBe('do-not-delete');
    expect(await getBareCommitCount(bareRepo)).toBe(0);
  });

  it('never false-skips when remote branch is missing even if local manifest matches, and blocks tampered pushurl', async () => {
    const dir = await makeTempDir('dao-go-backup-remote-truth-');
    const bareRepo1 = await initBareRepo(dir, 'bare1.git');
    const bareRepo2 = await initBareRepo(dir, 'bare2.git');
    const decoyBare = await initBareRepo(dir, 'decoy.git');
    const worktreeDir = path.join(dir, 'worktree');
    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'), {
      runsInMemory: true,
    });
    cleanups.push(async () => repo.close());

    repo.insertSampleGame({
      gameId: 'game-remote-check',
      updatedAt: '2026-12-19T02:00:00.000Z',
    });

    const svc1 = new BackupService({
      repo,
      repoUrl: bareRepo1,
      worktreeDir,
      allowLfs: false,
      allowLocalMirror: true,
    });
    const r1 = await svc1.runBackup('manual');
    expect(r1.skippedNoChanges).toBe(false);
    expect(await getBareCommitCount(bareRepo1)).toBe(1);

    // Point a second service at an empty remote bareRepo2 sharing the same worktreeDir:
    // local manifest.json has matching snapshotSha256, but remote branch does NOT exist -> MUST push!
    const svc2 = new BackupService({
      repo,
      repoUrl: bareRepo2,
      worktreeDir,
      allowLfs: false,
      allowLocalMirror: true,
    });
    const r2 = await svc2.runBackup('manual');
    expect(r2.skippedNoChanges).toBe(false);
    expect(await getBareCommitCount(bareRepo2)).toBeGreaterThanOrEqual(1);
    const verified2 = await verifyClonedBackupRepo(bareRepo2, {
      allowLfs: false,
      allowLocalMirror: true,
    });
    expect(verified2.manifest.games.map((g) => g.gameId)).toEqual(['game-remote-check']);

    // Tamper .git/config pushurl to decoyBare and add a new game -> must refuse to push!
    await execFileAsync('git', ['remote', 'set-url', '--push', 'origin', decoyBare], {
      cwd: worktreeDir,
    });
    repo.insertSampleGame({
      gameId: 'game-pushurl-tamper',
      updatedAt: new Date(Date.now() + 1000).toISOString(),
    });
    await expect(svc2.runBackup('manual')).rejects.toThrow(/push URL/i);
    expect(await getBareCommitCount(decoyBare)).toBe(0);
  });

  it('acquires and cleanly releases cross-process worktree lock, and times out on live lock', async () => {
    const dir = await makeTempDir('dao-go-backup-lock-');
    const bareRepo = await initBareRepo(dir);
    const worktreeDir = path.join(dir, 'worktree');
    const lockPath = `${worktreeDir}.lock`;
    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'));
    cleanups.push(async () => repo.close());

    // Live lock held by current process PID should cause timeout
    await fs.writeFile(
      lockPath,
      JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }),
      'utf8',
    );

    const svc = new BackupService({
      repo,
      repoUrl: bareRepo,
      worktreeDir,
      allowLfs: false,
      allowLocalMirror: true,
      lockTimeoutMs: 250,
    });

    await expect(svc.runBackup('manual')).rejects.toThrow(/Timed out waiting for backup worktree lock/i);
    await fs.unlink(lockPath);

    // Now backup succeeds and releases lock cleanly
    const res = await svc.runBackup('manual');
    expect(res.run.status).toBe('completed');
    await expect(fs.access(lockPath)).rejects.toThrow();

    // Stale lock with dead PID is cleared automatically
    await fs.writeFile(
      lockPath,
      JSON.stringify({ pid: 999999, createdAt: new Date().toISOString() }),
      'utf8',
    );
    repo.insertSampleGame({
      gameId: 'game-stale-lock',
      updatedAt: new Date(Date.now() + 1000).toISOString(),
    });
    const resAfterStale = await svc.runBackup('manual');
    expect(resAfterStale.run.status).toBe('completed');
    await expect(fs.access(lockPath)).rejects.toThrow();
  });

  it('surfaces warning on unreachable remote failure and recovers via catchUpIfNeeded()', async () => {
    const dir = await makeTempDir('dao-go-backup-recover-');
    const missingRemote = path.join(dir, 'remote-backup.git');
    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'));
    cleanups.push(async () => repo.close());

    repo.insertSampleGame({
      gameId: 'game-recover',
      updatedAt: '2026-12-19T03:00:00.000Z',
      withTurn: true,
    });

    const warnings: unknown[][] = [];
    const svc = new BackupService({
      repo,
      repoUrl: missingRemote,
      worktreeDir: path.join(dir, 'worktree'),
      allowLfs: false,
      allowLocalMirror: true,
      logger: {
        warn: (...args: unknown[]) => {
          warnings.push(args);
        },
      },
    });

    await expect(svc.runBackup('manual')).rejects.toThrow();

    const failStatus = await svc.getStatus();
    expect(failStatus.consecutiveFailures).toBe(1);
    expect(failStatus.lastRun?.status).toBe('failed');
    expect(failStatus.warning).toMatch(/1 consecutive failure/);

    // Fire-and-forget scheduleBackup must not leak unhandled rejections
    svc.scheduleBackup('auto');
    await svc.waitForIdle();
    expect(warnings.length).toBe(1);
    expect((await svc.getStatus()).consecutiveFailures).toBe(2);

    // Restore remote bare repository and trigger catchUpIfNeeded
    await initBareRepo(dir);
    const triggered = await svc.catchUpIfNeeded('startup');
    expect(triggered).toBe(true);
    await svc.waitForIdle();

    const recoveredStatus = await svc.getStatus();
    expect(recoveredStatus.consecutiveFailures).toBe(0);
    expect(recoveredStatus.lastRun?.status).toBe('completed');
    expect(recoveredStatus.warning).toBeNull();
    expect(recoveredStatus.lastSuccessAt).not.toBeNull();

    const verified = await verifyClonedBackupRepo(missingRemote, {
      allowLfs: false,
      allowLocalMirror: true,
    });
    expect(verified.verified.counts.games).toBe(1);
    expect(verified.manifest.games[0]?.gameId).toBe('game-recover');
  });

  it('serializes and coalesces concurrent runBackup calls into at most one queued rerun', async () => {
    const dir = await makeTempDir('dao-go-backup-coalesce-');
    const bareRepo = await initBareRepo(dir);
    const repo = new TestSqliteBackupRepo(path.join(dir, 'dao-of-go.sqlite'));
    cleanups.push(async () => repo.close());

    repo.insertSampleGame({
      gameId: 'game-coalesce',
      updatedAt: '2026-12-19T04:00:00.000Z',
    });

    let snapshotCount = 0;
    let releaseFirstSnapshot!: () => void;
    const firstSnapshotEntered = new Promise<void>((resolve) => {
      repo.setSnapshotHook(async () => {
        snapshotCount += 1;
        if (snapshotCount === 1) {
          resolve();
          await new Promise<void>((r) => {
            releaseFirstSnapshot = r;
          });
        }
      });
    });

    const svc = new BackupService({
      repo,
      repoUrl: bareRepo,
      worktreeDir: path.join(dir, 'worktree'),
      allowLfs: false,
      allowLocalMirror: true,
    });

    const p1 = svc.runBackup('first');
    await firstSnapshotEntered;

    expect((await svc.getStatus()).inProgress).toBe(true);

    const p2 = svc.runBackup('second');
    const p3 = svc.runBackup('third');

    releaseFirstSnapshot();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    expect(snapshotCount).toBe(2);
    expect(r1.run.trigger).toBe('first');
    expect(r2.run.runId).toBe(r3.run.runId);
    expect(r3.run.trigger).toBe('third');
    expect((await svc.getStatus()).inProgress).toBe(false);
  });

  it('rejects verifying an LFS-backed repository cleanly when Git LFS is unavailable or disabled', async () => {
    const dir = await makeTempDir('dao-go-backup-lfs-err-');
    const bareRepo = await initBareRepo(dir);
    const seedDir = path.join(dir, 'seed');
    await fs.mkdir(seedDir, { recursive: true });
    await execFileAsync('git', ['init', '-b', 'main'], { cwd: seedDir });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: seedDir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: seedDir });
    await fs.writeFile(path.join(seedDir, '.gitattributes'), 'dao-of-go.sqlite filter=lfs diff=lfs merge=lfs -text\n', 'utf8');
    await fs.writeFile(path.join(seedDir, 'dao-of-go.sqlite'), 'pointer-placeholder\n', 'utf8');
    await fs.writeFile(
      path.join(seedDir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 2,
        createdAt: '2026-12-19T00:00:00.000Z',
        trigger: 'manual',
        snapshotSha256: 'abc',
        dbBytes: 1,
        integrityCheck: 'ok',
        foreignKeyErrors: 0,
        lfsEnabled: true,
        counts: {},
        games: [],
      }),
      'utf8',
    );
    await execFileAsync('git', ['add', '.'], { cwd: seedDir });
    await execFileAsync('git', ['commit', '-m', 'seed lfs attributes'], { cwd: seedDir });
    await execFileAsync('git', ['remote', 'add', 'origin', bareRepo], { cwd: seedDir });
    await execFileAsync('git', ['push', '-u', 'origin', 'main'], { cwd: seedDir });

    await expect(
      verifyClonedBackupRepo(bareRepo, {
        allowLfs: false,
        allowLocalMirror: true,
      }),
    ).rejects.toThrow(/git-lfs is not available/i);
  });
});
