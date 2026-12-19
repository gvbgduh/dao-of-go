import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual, promisify } from 'node:util';
import type {
  BackupRunRecord,
  BackupStatusResponse,
  DbIntegrityReport,
} from '@dao-of-go/shared';

const execFileAsync = promisify(execFile);

const GIT_LFS_ATTR_LINE = 'dao-of-go.sqlite filter=lfs diff=lfs merge=lfs -text\n';
const BACKUP_WORKTREE_MARKER = '.dao-of-go-backup-worktree';
const DEFAULT_LOCK_TIMEOUT_MS = 15_000;
const STALE_LOCK_MAX_AGE_MS = 10 * 60 * 1000;
const FORBIDDEN_PUBLIC_REPO_PATTERN =
  /^(?:[a-z0-9+.-]+:\/\/)?(?:[^/@\s]+@)?github\.com[:/]gvbgduh\/dao-of-go(?:\.git)?\/?(?:[?#].*)?$/i;
const SCP_SSH_PATTERN = /^([^@\s:/\\]+)@([^:\s/\\]+):([^/\s].*)$/;

export interface BackupRepository {
  readonly dbPath: string;
  checkIntegrity(mode?: 'quick' | 'full'): Promise<DbIntegrityReport>;
  createOnlineSnapshot(destPath: string): Promise<void>;
  listBackupRuns(limit?: number): Promise<readonly BackupRunRecord[]>;
  getLatestBackupRun(): Promise<BackupRunRecord | null>;
  getLastSuccessfulBackupRun(): Promise<BackupRunRecord | null>;
  countConsecutiveFailedBackupRuns(): Promise<number>;
  hasPendingChangesSince(sinceIso: string | null): Promise<boolean>;
  readonly getChangeGeneration?: () => Promise<number>;
  createBackupRun(input: {
    readonly runId: string;
    readonly trigger: string;
    readonly startedAt: string;
  }): Promise<BackupRunRecord>;
  finishBackupRun(input: {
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
  }): Promise<BackupRunRecord>;
}

export interface BackupManifestCounts {
  readonly games: number;
  readonly moves: number;
  readonly turns: number;
  readonly banterEntries: number;
  readonly artifacts: number;
  readonly artifactHeads: number;
  readonly journalEntries: number;
  readonly jobs: number;
  readonly backupRuns: number;
}

export interface BackupManifestGameSummary {
  readonly gameId: string;
  readonly revision: number;
  readonly phase: string;
  readonly boardSize: number;
  readonly moveCount: number;
  readonly updatedAt: string;
}

export interface BackupManifest {
  readonly schemaVersion: number;
  readonly createdAt: string;
  readonly trigger: string;
  readonly snapshotSha256: string;
  readonly dbBytes: number;
  readonly integrityCheck: 'ok';
  readonly foreignKeyErrors: 0;
  readonly lfsEnabled: boolean;
  readonly counts: BackupManifestCounts;
  readonly games: readonly BackupManifestGameSummary[];
}

export interface VerifySnapshotResult {
  readonly sqlitePath: string;
  readonly snapshotSha256: string;
  readonly dbBytes: number;
  readonly schemaVersion: number;
  readonly changeGeneration: number;
  readonly integrityCheck: 'ok';
  readonly foreignKeyErrors: 0;
  readonly counts: BackupManifestCounts;
  readonly games: readonly BackupManifestGameSummary[];
}

export interface AssertSafeBackupRemoteUrlOptions {
  readonly allowLocalMirror?: boolean;
}

export interface VerifyClonedBackupRepoOptions {
  readonly branch?: string;
  readonly allowLfs?: boolean;
  readonly allowLocalMirror?: boolean;
}

export interface VerifyClonedBackupRepoResult {
  readonly repoUrl: string | null;
  readonly branch: string;
  readonly manifest: BackupManifest;
  readonly verified: VerifySnapshotResult;
}

export interface BackupRunResult {
  readonly run: BackupRunRecord;
  readonly skippedNoChanges: boolean;
  readonly lfsEnabled: boolean;
  readonly commitSha: string | null;
  readonly snapshotSha256: string | null;
}

export interface BackupServiceOptions {
  readonly repo: BackupRepository;
  readonly repoUrl?: string | null;
  readonly branch?: string;
  readonly worktreeDir?: string;
  readonly autoBackupEnabled?: boolean;
  readonly allowLfs?: boolean;
  readonly allowLocalMirror?: boolean;
  readonly lockTimeoutMs?: number;
  readonly logger?: Pick<Console, 'warn'>;
}

function buildGitEnv(): NodeJS.ProcessEnv {
  const existingPath = process.env.PATH ?? '';
  const pathParts = existingPath.split(path.delimiter).filter(Boolean);
  const localBin = path.join(os.homedir(), '.local', 'bin');
  if (localBin && !pathParts.includes(localBin)) {
    pathParts.unshift(localBin);
  }
  return {
    ...process.env,
    PATH: pathParts.join(path.delimiter),
    GIT_TERMINAL_PROMPT: '0',
  };
}

export function normalizeRepoDisplayUrl(repoUrl: string | null | undefined): string | null {
  if (typeof repoUrl !== 'string') return null;
  const trimmed = repoUrl.trim();
  if (!trimmed) return null;

  if (/^[a-z0-9+.-]+:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      parsed.username = '';
      parsed.password = '';
      parsed.search = '';
      parsed.hash = '';
      if (parsed.protocol.toLowerCase() === 'file:') {
        return parsed.toString().replace(/\/+$/, '');
      }
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${cleanPath}`;
    } catch {
      return trimmed
        .replace(/[?#].*$/, '')
        .replace(/\/\/[^/@]+@/, '//');
    }
  }

  const scpMatch = SCP_SSH_PATTERN.exec(trimmed);
  if (scpMatch) {
    const user = scpMatch[1] ?? 'git';
    const host = (scpMatch[2] ?? '').toLowerCase();
    const repoPath = (scpMatch[3] ?? '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    return `${user}@${host}:${repoPath}`;
  }

  return path.resolve(trimmed);
}

export function maskRepoUrlCredentials(repoUrl: string | null | undefined): string | null {
  return normalizeRepoDisplayUrl(repoUrl);
}

function sanitizeErrorMessage(err: unknown, rawRepoUrl?: string | null): string {
  let message = err instanceof Error ? err.message : String(err);
  if (rawRepoUrl) {
    const rawTrimmed = rawRepoUrl.trim();
    const safeDisplay = normalizeRepoDisplayUrl(rawTrimmed) ?? '***';
    if (rawTrimmed && safeDisplay !== rawTrimmed) {
      message = message.split(rawTrimmed).join(safeDisplay);
    }
  }
  return message
    .replace(/\/\/([^/@\s]+)@/g, '//')
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1');
}

function extractGitHubOwnerRepo(repoUrl: string): string | null {
  const canonical = normalizeRepoDisplayUrl(repoUrl);
  if (!canonical) return null;

  if (/^[a-z0-9+.-]+:\/\//i.test(canonical)) {
    try {
      const parsed = new URL(canonical);
      if (parsed.hostname.toLowerCase() !== 'github.com') return null;
      const cleaned = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
      const parts = cleaned.split('/').filter(Boolean);
      if (parts.length !== 2) return null;
      return `${parts[0]}/${parts[1]}`;
    } catch {
      return null;
    }
  }

  const scpMatch = SCP_SSH_PATTERN.exec(canonical);
  if (scpMatch && (scpMatch[2] ?? '').toLowerCase() === 'github.com') {
    const cleaned = (scpMatch[3] ?? '').replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    return `${parts[0]}/${parts[1]}`;
  }

  return null;
}

export function assertSafeBackupRemoteUrl(
  repoUrl: string | null | undefined,
  options?: AssertSafeBackupRemoteUrlOptions,
): string {
  if (typeof repoUrl !== 'string') {
    throw new Error('Backup repository URL is required');
  }
  const trimmed = repoUrl.trim();
  if (!trimmed) {
    throw new Error('Backup repository URL is required');
  }
  if (/[\r\n\0]/.test(trimmed) || trimmed.startsWith('-')) {
    throw new Error('Invalid backup repository URL');
  }

  if (FORBIDDEN_PUBLIC_REPO_PATTERN.test(trimmed)) {
    throw new Error('Refusing to push backups to public repository github.com/gvbgduh/dao-of-go');
  }

  const allowLocalMirror = options?.allowLocalMirror === true;

  if (/^[a-z0-9+.-]+:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid backup repository URL: ${normalizeRepoDisplayUrl(trimmed)}`);
    }

    if (parsed.search || parsed.hash || trimmed.includes('?') || trimmed.includes('#')) {
      throw new Error('Backup repository URL must not contain query parameters or hash fragments');
    }

    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'file:') {
      if (!allowLocalMirror) {
        throw new Error('Local file:// backup URLs require allowLocalMirror: true');
      }
      return normalizeRepoDisplayUrl(trimmed)!;
    }

    if (!['https:', 'ssh:', 'http:', 'git:'].includes(protocol)) {
      throw new Error(`Unsupported backup repository URL protocol: ${protocol}`);
    }

    const normalizedPath = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
    if (parsed.hostname.toLowerCase() === 'github.com' && normalizedPath === '/gvbgduh/dao-of-go') {
      throw new Error('Refusing to push backups to public repository github.com/gvbgduh/dao-of-go');
    }

    return normalizeRepoDisplayUrl(trimmed)!;
  }

  const scpMatch = SCP_SSH_PATTERN.exec(trimmed);
  if (scpMatch) {
    if (trimmed.includes('?') || trimmed.includes('#')) {
      throw new Error('Backup repository URL must not contain query parameters or hash fragments');
    }
    const host = (scpMatch[2] ?? '').toLowerCase();
    const repoPath = (scpMatch[3] ?? '').replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
    if (host === 'github.com' && repoPath === 'gvbgduh/dao-of-go') {
      throw new Error('Refusing to push backups to public repository github.com/gvbgduh/dao-of-go');
    }
    return normalizeRepoDisplayUrl(trimmed)!;
  }

  if (!allowLocalMirror) {
    throw new Error('Local filesystem backup paths require allowLocalMirror: true');
  }
  return normalizeRepoDisplayUrl(trimmed)!;
}

async function assertPrivateGitHubRepoIfCheckable(canonicalUrl: string): Promise<void> {
  const ownerRepo = extractGitHubOwnerRepo(canonicalUrl);
  if (!ownerRepo) return;

  try {
    const result = await execFileAsync(
      'gh',
      ['repo', 'view', ownerRepo, '--json', 'isPrivate'],
      { env: buildGitEnv(), timeout: 5000 },
    );
    const parsed = JSON.parse(String(result.stdout ?? '{}')) as { isPrivate?: unknown };
    if (parsed.isPrivate === false) {
      throw new Error(`Refusing to push backup to a public GitHub repository (${ownerRepo})`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Refusing to push backup to a public GitHub repository')) {
      throw err;
    }
    // If gh is unavailable, unauthenticated, or offline, continue with URL checks cleanly.
  }
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function queryTableCountIfExists(
  db: DatabaseSync,
  tables: ReadonlySet<string>,
  candidates: readonly string[],
): number {
  for (const table of candidates) {
    if (!tables.has(table)) continue;
    const row = db.prepare(`SELECT COUNT(*) AS cnt FROM "${table}"`).get() as
      | { cnt?: number | bigint }
      | undefined;
    return Number(row?.cnt ?? 0);
  }
  return 0;
}

function readGamesSummaryFromSnapshot(
  db: DatabaseSync,
  tables: ReadonlySet<string>,
): readonly BackupManifestGameSummary[] {
  if (!tables.has('games')) return [];
  const columns = new Set(
    (db.prepare('PRAGMA table_info(games)').all() as Array<{ name?: string }>)
      .map((col) => String(col.name ?? '')),
  );
  const required = ['game_id', 'revision', 'phase', 'board_size', 'move_count', 'updated_at'];
  if (!required.every((col) => columns.has(col))) {
    return [];
  }
  const rows = db
    .prepare(
      'SELECT game_id, revision, phase, board_size, move_count, updated_at FROM games ORDER BY game_id',
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    gameId: String(row.game_id),
    revision: Number(row.revision),
    phase: String(row.phase),
    boardSize: Number(row.board_size),
    moveCount: Number(row.move_count),
    updatedAt: String(row.updated_at),
  }));
}

export async function verifyBackupSnapshotFile(
  sqlitePath: string,
  expectedSha256?: string,
): Promise<VerifySnapshotResult> {
  const stat = await fs.stat(sqlitePath);
  if (!stat.isFile()) {
    throw new Error(`Backup snapshot is not a file: ${sqlitePath}`);
  }
  const snapshotSha256 = await computeFileSha256(sqlitePath);
  if (expectedSha256 !== undefined && snapshotSha256 !== expectedSha256) {
    throw new Error(
      `Snapshot SHA-256 mismatch: expected ${expectedSha256}, got ${snapshotSha256}`,
    );
  }

  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const integrityRows = db.prepare('PRAGMA integrity_check').all() as Array<
      Record<string, unknown>
    >;
    const integrityMessages = integrityRows.map((row) => String(row.integrity_check ?? ''));
    if (integrityMessages.length !== 1 || integrityMessages[0] !== 'ok') {
      throw new Error(`SQLite integrity_check failed: ${integrityMessages.join('; ')}`);
    }

    const fkRows = db.prepare('PRAGMA foreign_key_check').all();
    if (fkRows.length > 0) {
      throw new Error(`SQLite foreign_key_check reported ${fkRows.length} error(s)`);
    }

    const tableRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name?: string }>;
    const tables = new Set(tableRows.map((row) => String(row.name ?? '')));

    let schemaVersion = 0;
    if (tables.has('schema_migrations')) {
      const migRow = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as
        | { version?: number | null }
        | undefined;
      schemaVersion = Number(migRow?.version ?? 0);
    }
    if (schemaVersion === 0) {
      const userVersionRow = db.prepare('PRAGMA user_version').get() as
        | { user_version?: number }
        | undefined;
      schemaVersion = Number(userVersionRow?.user_version ?? 0);
    }

    let changeGeneration = 0;
    if (tables.has('backup_meta')) {
      const genRow = db
        .prepare("SELECT value_int FROM backup_meta WHERE key = 'change_generation'")
        .get() as { value_int?: number | null } | undefined;
      changeGeneration = Number(genRow?.value_int ?? 0);
    }

    const counts: BackupManifestCounts = {
      games: queryTableCountIfExists(db, tables, ['games']),
      moves: queryTableCountIfExists(db, tables, ['game_moves', 'moves']),
      turns: queryTableCountIfExists(db, tables, ['game_turns', 'turns']),
      banterEntries: queryTableCountIfExists(db, tables, ['banter_entries']),
      artifacts: queryTableCountIfExists(db, tables, ['artifacts']),
      artifactHeads: queryTableCountIfExists(db, tables, ['artifact_heads']),
      journalEntries: queryTableCountIfExists(db, tables, ['journal_entries']),
      jobs: queryTableCountIfExists(db, tables, ['jobs', 'background_jobs']),
      backupRuns: queryTableCountIfExists(db, tables, ['backup_runs']),
    };

    const games = readGamesSummaryFromSnapshot(db, tables);

    return {
      sqlitePath,
      snapshotSha256,
      dbBytes: stat.size,
      schemaVersion,
      changeGeneration,
      integrityCheck: 'ok',
      foreignKeyErrors: 0,
      counts,
      games,
    };
  } finally {
    db.close();
  }
}

async function runGit(
  args: readonly string[],
  cwd: string | undefined,
  rawRepoUrl?: string | null,
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  try {
    const result = await execFileAsync('git', [...args], {
      cwd,
      env: buildGitEnv(),
      maxBuffer: 16 * 1024 * 1024,
    });
    return {
      stdout: String(result.stdout ?? ''),
      stderr: String(result.stderr ?? ''),
    };
  } catch (err) {
    throw new Error(sanitizeErrorMessage(err, rawRepoUrl));
  }
}

async function isGitLfsAvailable(): Promise<boolean> {
  try {
    await execFileAsync('git', ['lfs', 'version'], {
      env: buildGitEnv(),
    });
    return true;
  } catch {
    return false;
  }
}

async function writeFileAtomic(targetPath: string, content: string | Buffer): Promise<void> {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.tmp-${path.basename(targetPath)}-${process.pid}-${randomUUID()}`);
  try {
    await fs.writeFile(tmpPath, content);
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function copyFileAtomic(sourcePath: string, targetPath: string): Promise<void> {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.tmp-${path.basename(targetPath)}-${process.pid}-${randomUUID()}`);
  try {
    await fs.copyFile(sourcePath, tmpPath);
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function readOptionalText(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

async function acquireWorktreeLock(
  worktreeDir: string,
  timeoutMs: number,
): Promise<() => Promise<void>> {
  const lockPath = `${path.resolve(worktreeDir)}.lock`;
  await fs.mkdir(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const handle = await fs.open(lockPath, 'wx', 0o600);
      try {
        await handle.writeFile(
          JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }),
          'utf8',
        );
      } finally {
        await handle.close();
      }
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        await fs.unlink(lockPath).catch(() => {});
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw err;
      }

      const stale = await (async () => {
        try {
          const [raw, stat] = await Promise.all([
            fs.readFile(lockPath, 'utf8').catch(() => ''),
            fs.stat(lockPath),
          ]);
          const ageMs = Date.now() - stat.mtimeMs;
          if (ageMs > STALE_LOCK_MAX_AGE_MS) {
            return true;
          }
          if (process.platform !== 'win32' && raw) {
            try {
              const parsed = JSON.parse(raw) as { pid?: unknown };
              if (typeof parsed.pid === 'number' && !isPidAlive(parsed.pid)) {
                return true;
              }
            } catch {
              // Ignore unparseable lock while another process might be mid-write.
            }
          }
          return false;
        } catch (statErr) {
          return (statErr as NodeJS.ErrnoException).code === 'ENOENT';
        }
      })();

      if (stale) {
        await fs.unlink(lockPath).catch(() => {});
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for backup worktree lock: ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export async function verifyClonedBackupRepo(
  repoUrl: string,
  options?: VerifyClonedBackupRepoOptions,
): Promise<VerifyClonedBackupRepoResult> {
  const canonicalUrl = assertSafeBackupRemoteUrl(repoUrl, {
    allowLocalMirror: options?.allowLocalMirror,
  });
  if (!options?.allowLocalMirror) {
    await assertPrivateGitHubRepoIfCheckable(canonicalUrl);
  }
  const branch = options?.branch ?? 'main';
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-backup-verify-'));
  const cloneDir = path.join(tempRoot, 'repo');

  try {
    await runGit(
      ['clone', '--depth', '1', '--branch', branch, '--single-branch', repoUrl.trim(), cloneDir],
      undefined,
      repoUrl,
    );

    const gitattributes = await readOptionalText(path.join(cloneDir, '.gitattributes'));
    if (gitattributes && gitattributes.includes('filter=lfs')) {
      const lfsAvailable = options?.allowLfs !== false && (await isGitLfsAvailable());
      if (!lfsAvailable) {
        throw new Error(
          'Backup repository uses Git LFS for dao-of-go.sqlite, but git-lfs is not available on PATH',
        );
      }
      await runGit(['lfs', 'install', '--local'], cloneDir, repoUrl);
      await runGit(['lfs', 'pull'], cloneDir, repoUrl);
    }

    const manifestRaw = await readOptionalText(path.join(cloneDir, 'manifest.json'));
    if (!manifestRaw) {
      throw new Error('Backup repository is missing manifest.json');
    }
    const manifest = JSON.parse(manifestRaw) as BackupManifest;
    if (
      typeof manifest.snapshotSha256 !== 'string' ||
      !manifest.snapshotSha256 ||
      manifest.integrityCheck !== 'ok' ||
      manifest.foreignKeyErrors !== 0
    ) {
      throw new Error('Invalid manifest.json metadata in backup repository');
    }

    const verified = await verifyBackupSnapshotFile(
      path.join(cloneDir, 'dao-of-go.sqlite'),
      manifest.snapshotSha256,
    );

    if (verified.dbBytes !== manifest.dbBytes) {
      throw new Error(
        `Backup dbBytes mismatch: manifest=${manifest.dbBytes}, actual=${verified.dbBytes}`,
      );
    }
    if (verified.schemaVersion !== manifest.schemaVersion) {
      throw new Error(
        `Backup schemaVersion mismatch: manifest=${manifest.schemaVersion}, actual=${verified.schemaVersion}`,
      );
    }
    if (!isDeepStrictEqual(verified.counts, manifest.counts)) {
      throw new Error(
        `Backup counts mismatch: manifest=${JSON.stringify(manifest.counts)}, actual=${JSON.stringify(verified.counts)}`,
      );
    }
    if (!isDeepStrictEqual(verified.games, manifest.games)) {
      throw new Error('Backup games summary does not match manifest.json');
    }

    return {
      repoUrl: canonicalUrl,
      branch,
      manifest,
      verified,
    };
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

export class BackupService {
  private readonly repo: BackupRepository;
  private readonly rawRepoUrl: string | null;
  private readonly branch: string;
  private readonly worktreeDir: string;
  private readonly autoBackupEnabled: boolean;
  private readonly allowLfs: boolean;
  private readonly allowLocalMirror: boolean;
  private readonly lockTimeoutMs: number;
  private readonly logger: Pick<Console, 'warn'>;

  private activePromise: Promise<BackupRunResult> | null = null;
  private queuedPromise: Promise<BackupRunResult> | null = null;
  private rerunRequested = false;
  private queuedTrigger = 'manual';

  constructor(options: BackupServiceOptions) {
    this.repo = options.repo;
    this.rawRepoUrl =
      options.repoUrl !== undefined
        ? options.repoUrl
        : (process.env.DAO_OF_GO_BACKUP_REPO ?? null);
    this.branch = options.branch ?? (process.env.DAO_OF_GO_BACKUP_BRANCH || 'main');
    const defaultWorktree =
      this.repo.dbPath === ':memory:'
        ? path.join(os.tmpdir(), 'dao-of-go-backup-worktree')
        : path.resolve(path.dirname(this.repo.dbPath), 'backup-worktree');
    this.worktreeDir =
      options.worktreeDir ??
      (process.env.DAO_OF_GO_BACKUP_WORKTREE || defaultWorktree);
    this.autoBackupEnabled =
      options.autoBackupEnabled ?? process.env.DAO_OF_GO_BACKUP_AUTO !== 'false';
    this.allowLfs = options.allowLfs ?? true;
    this.allowLocalMirror =
      options.allowLocalMirror ?? process.env.DAO_OF_GO_ALLOW_LOCAL_BACKUP === 'true';
    this.lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
    this.logger = options.logger ?? console;
  }

  private isConfigured(): boolean {
    return typeof this.rawRepoUrl === 'string' && this.rawRepoUrl.trim().length > 0;
  }

  runBackup(trigger = 'manual'): Promise<BackupRunResult> {
    if (!this.activePromise && !this.queuedPromise) {
      const run = this.executeSingleBackup(trigger).finally(() => {
        if (this.activePromise === run) {
          this.activePromise = null;
        }
      });
      this.activePromise = run;
      return run;
    }

    this.rerunRequested = true;
    this.queuedTrigger = trigger;
    if (!this.queuedPromise) {
      const waitForCurrent = (this.activePromise ?? Promise.resolve()).catch(() => {});
      const queued = waitForCurrent.then(() => {
        this.queuedPromise = null;
        if (!this.rerunRequested) {
          return this.executeSingleBackup(this.queuedTrigger);
        }
        this.rerunRequested = false;
        const nextTrigger = this.queuedTrigger;
        const rerun = this.executeSingleBackup(nextTrigger).finally(() => {
          if (this.activePromise === rerun) {
            this.activePromise = null;
          }
        });
        this.activePromise = rerun;
        return rerun;
      });
      this.queuedPromise = queued;
    }
    return this.queuedPromise;
  }

  scheduleBackup(trigger = 'auto'): void {
    if (!this.autoBackupEnabled || !this.isConfigured()) {
      return;
    }
    void this.runBackup(trigger).catch((err) => {
      this.logger.warn?.('Background backup failed:', sanitizeErrorMessage(err, this.rawRepoUrl));
    });
  }

  async catchUpIfNeeded(trigger = 'startup'): Promise<boolean> {
    if (!this.autoBackupEnabled || !this.isConfigured()) {
      return false;
    }
    try {
      const [lastRun, lastSuccess] = await Promise.all([
        this.repo.getLatestBackupRun(),
        this.repo.getLastSuccessfulBackupRun(),
      ]);
      const pendingChanges = await this.computePendingChanges(lastSuccess);
      const needsCatchUp = lastRun?.status === 'failed' || pendingChanges;
      if (!needsCatchUp) {
        return false;
      }
      this.scheduleBackup(trigger);
      return true;
    } catch (err) {
      this.logger.warn?.(
        'Backup catch-up check failed:',
        sanitizeErrorMessage(err, this.rawRepoUrl),
      );
      return false;
    }
  }

  async waitForIdle(): Promise<void> {
    while (this.activePromise || this.queuedPromise) {
      await (this.queuedPromise ?? this.activePromise)?.catch(() => {});
    }
  }

  async getStatus(): Promise<BackupStatusResponse> {
    const [lastRun, lastSuccess, consecutiveFailures] = await Promise.all([
      this.repo.getLatestBackupRun(),
      this.repo.getLastSuccessfulBackupRun(),
      this.repo.countConsecutiveFailedBackupRuns(),
    ]);
    const lastSuccessAt = lastSuccess?.finishedAt ?? lastSuccess?.startedAt ?? null;
    const pendingChanges = await this.computePendingChanges(lastSuccess);
    const warning =
      lastRun?.status === 'failed'
        ? `Last backup failed (${consecutiveFailures} consecutive ${
            consecutiveFailures === 1 ? 'failure' : 'failures'
          }): ${sanitizeErrorMessage(lastRun.error ?? 'Unknown error', this.rawRepoUrl)}`
        : null;

    return {
      configured: this.isConfigured(),
      repoUrl: normalizeRepoDisplayUrl(this.rawRepoUrl),
      autoBackupEnabled: this.autoBackupEnabled,
      inProgress: this.activePromise !== null || this.queuedPromise !== null,
      pendingChanges,
      consecutiveFailures,
      lastSuccessAt,
      lastRun,
      warning,
    };
  }

  private async computePendingChanges(lastSuccess: BackupRunRecord | null): Promise<boolean> {
    const lastSuccessAt = lastSuccess?.finishedAt ?? lastSuccess?.startedAt ?? null;
    if (!this.repo.getChangeGeneration) {
      return this.repo.hasPendingChangesSince(lastSuccessAt);
    }

    const liveGen = await this.repo.getChangeGeneration();
    if (lastSuccess !== null) {
      const recordedGen = (lastSuccess as BackupRunRecord & { readonly changeGeneration?: number })
        .changeGeneration;
      return liveGen > (recordedGen ?? -1);
    }

    if (liveGen > 0) {
      return true;
    }
    const report = await this.repo.checkIntegrity('quick').catch(() => null);
    if (
      report &&
      (report.counts.games > 0 ||
        report.counts.turns > 0 ||
        report.counts.artifacts > 0 ||
        report.counts.journalEntries > 0)
    ) {
      return true;
    }
    return this.repo.hasPendingChangesSince(null);
  }

  private async executeSingleBackup(trigger: string): Promise<BackupRunResult> {
    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    await this.repo.createBackupRun({ runId, trigger, startedAt });

    let tmpDir: string | null = null;
    let verified: VerifySnapshotResult | null = null;
    let releaseLock: (() => Promise<void>) | null = null;

    try {
      const canonicalRepoUrl = assertSafeBackupRemoteUrl(this.rawRepoUrl, {
        allowLocalMirror: this.allowLocalMirror,
      });
      if (!this.allowLocalMirror) {
        await assertPrivateGitHubRepoIfCheckable(canonicalRepoUrl);
      }
      const gitRemoteUrl = this.rawRepoUrl!.trim();

      releaseLock = await acquireWorktreeLock(this.worktreeDir, this.lockTimeoutMs);

      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-snapshot-'));
      const tmpSnapshotPath = path.join(tmpDir, 'dao-of-go.sqlite');

      await this.repo.createOnlineSnapshot(tmpSnapshotPath);
      verified = await verifyBackupSnapshotFile(tmpSnapshotPath);

      const lfsEnabled = this.allowLfs && (await isGitLfsAvailable());
      const { remoteBranchExists } = await this.prepareWorktree(
        gitRemoteUrl,
        canonicalRepoUrl,
        lfsEnabled,
      );

      if (remoteBranchExists && (await this.remoteMatchesSnapshot(verified.snapshotSha256, lfsEnabled))) {
        const commitSha = await this.getRemoteBranchSha();
        const run = await this.repo.finishBackupRun({
          runId,
          status: 'completed',
          finishedAt: new Date().toISOString(),
          snapshotSha256: verified.snapshotSha256,
          integrityOk: true,
          gamesCount: verified.counts.games,
          turnsCount: verified.counts.turns,
          artifactsCount: verified.counts.artifacts,
          journalCount: verified.counts.journalEntries,
          dbBytes: verified.dbBytes,
          changeGeneration: verified.changeGeneration,
          commitSha,
          error: null,
        });
        return {
          run,
          skippedNoChanges: true,
          lfsEnabled,
          commitSha,
          snapshotSha256: verified.snapshotSha256,
        };
      }

      const worktreeSqlitePath = path.join(this.worktreeDir, 'dao-of-go.sqlite');
      const worktreeManifestPath = path.join(this.worktreeDir, 'manifest.json');
      const worktreeGitattributesPath = path.join(this.worktreeDir, '.gitattributes');

      const manifest: BackupManifest = {
        schemaVersion: verified.schemaVersion,
        createdAt: new Date().toISOString(),
        trigger,
        snapshotSha256: verified.snapshotSha256,
        dbBytes: verified.dbBytes,
        integrityCheck: 'ok',
        foreignKeyErrors: 0,
        lfsEnabled,
        counts: verified.counts,
        games: verified.games,
      };

      const filesToStage: string[] = ['dao-of-go.sqlite', 'manifest.json'];
      if (lfsEnabled) {
        await writeFileAtomic(worktreeGitattributesPath, GIT_LFS_ATTR_LINE);
        filesToStage.unshift('.gitattributes');
      } else {
        await fs.rm(worktreeGitattributesPath, { force: true });
        await runGit(['rm', '-f', '--ignore-unmatch', '--', '.gitattributes'], this.worktreeDir, gitRemoteUrl).catch(
          () => {},
        );
      }

      await copyFileAtomic(tmpSnapshotPath, worktreeSqlitePath);
      await writeFileAtomic(worktreeManifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

      await runGit(['add', '--', ...filesToStage], this.worktreeDir, gitRemoteUrl);
      const statusResult = await runGit(['status', '--porcelain'], this.worktreeDir, gitRemoteUrl);

      if (!statusResult.stdout.trim() && remoteBranchExists) {
        const commitSha = await this.getHeadSha();
        const run = await this.repo.finishBackupRun({
          runId,
          status: 'completed',
          finishedAt: new Date().toISOString(),
          snapshotSha256: verified.snapshotSha256,
          integrityOk: true,
          gamesCount: verified.counts.games,
          turnsCount: verified.counts.turns,
          artifactsCount: verified.counts.artifacts,
          journalCount: verified.counts.journalEntries,
          dbBytes: verified.dbBytes,
          changeGeneration: verified.changeGeneration,
          commitSha,
          error: null,
        });
        return {
          run,
          skippedNoChanges: true,
          lfsEnabled,
          commitSha,
          snapshotSha256: verified.snapshotSha256,
        };
      }

      const commitMsg = `backup(${trigger}): ${verified.snapshotSha256.slice(0, 12)} (${verified.counts.games} games)`;
      await runGit(['commit', '-m', commitMsg], this.worktreeDir, gitRemoteUrl);

      await this.assertPushUrlMatches(canonicalRepoUrl, gitRemoteUrl);
      await runGit(['push', '-u', 'origin', this.branch], this.worktreeDir, gitRemoteUrl);

      const commitSha = await this.getHeadSha();
      const run = await this.repo.finishBackupRun({
        runId,
        status: 'completed',
        finishedAt: new Date().toISOString(),
        snapshotSha256: verified.snapshotSha256,
        integrityOk: true,
        gamesCount: verified.counts.games,
        turnsCount: verified.counts.turns,
        artifactsCount: verified.counts.artifacts,
        journalCount: verified.counts.journalEntries,
        dbBytes: verified.dbBytes,
        changeGeneration: verified.changeGeneration,
        commitSha,
        error: null,
      });

      return {
        run,
        skippedNoChanges: false,
        lfsEnabled,
        commitSha,
        snapshotSha256: verified.snapshotSha256,
      };
    } catch (err) {
      const safeMessage = sanitizeErrorMessage(err, this.rawRepoUrl);
      await this.repo
        .finishBackupRun({
          runId,
          status: 'failed',
          finishedAt: new Date().toISOString(),
          snapshotSha256: verified?.snapshotSha256 ?? null,
          integrityOk: verified !== null,
          gamesCount: verified?.counts.games ?? 0,
          turnsCount: verified?.counts.turns ?? 0,
          artifactsCount: verified?.counts.artifacts ?? 0,
          journalCount: verified?.counts.journalEntries ?? 0,
          dbBytes: verified?.dbBytes ?? null,
          changeGeneration: verified?.changeGeneration,
          commitSha: null,
          error: safeMessage,
        })
        .catch(() => {});
      throw new Error(safeMessage);
    } finally {
      if (releaseLock) {
        await releaseLock().catch(() => {});
      }
      if (tmpDir) {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  private async prepareWorktree(
    gitRemoteUrl: string,
    canonicalRepoUrl: string,
    lfsEnabled: boolean,
  ): Promise<{ readonly remoteBranchExists: boolean }> {
    await this.assertExistingWorktreeOwnership();

    const lsRemote = await runGit(['ls-remote', gitRemoteUrl], undefined, gitRemoteUrl);
    const remoteBranchRef = `refs/heads/${this.branch}`;
    const remoteBranchExists = lsRemote.stdout
      .split(/\r?\n/)
      .some((line) => line.trim().endsWith(`\t${remoteBranchRef}`));

    const gitDir = path.join(this.worktreeDir, '.git');
    if (await fileExists(gitDir)) {
      const currentRemote = await runGit(
        ['remote', 'get-url', 'origin'],
        this.worktreeDir,
        gitRemoteUrl,
      ).catch(() => null);
      if (!currentRemote) {
        await runGit(['remote', 'add', 'origin', gitRemoteUrl], this.worktreeDir, gitRemoteUrl);
      } else if (normalizeRepoDisplayUrl(currentRemote.stdout.trim()) !== canonicalRepoUrl) {
        await runGit(['remote', 'set-url', 'origin', gitRemoteUrl], this.worktreeDir, gitRemoteUrl);
      }

      await runGit(['fetch', 'origin'], this.worktreeDir, gitRemoteUrl);
      if (remoteBranchExists) {
        await runGit(
          ['checkout', '--force', '-B', this.branch, `origin/${this.branch}`],
          this.worktreeDir,
          gitRemoteUrl,
        );
      } else {
        await runGit(['checkout', '-B', this.branch], this.worktreeDir, gitRemoteUrl);
      }
    } else {
      const existingEntries = await fs.readdir(this.worktreeDir).catch(() => null);
      if (existingEntries === null && remoteBranchExists) {
        await fs.mkdir(path.dirname(this.worktreeDir), { recursive: true });
        await runGit(
          ['clone', '--branch', this.branch, '--single-branch', gitRemoteUrl, this.worktreeDir],
          undefined,
          gitRemoteUrl,
        );
      } else {
        await fs.mkdir(this.worktreeDir, { recursive: true });
        await runGit(['init', '-b', this.branch], this.worktreeDir, gitRemoteUrl);
        await runGit(['remote', 'add', 'origin', gitRemoteUrl], this.worktreeDir, gitRemoteUrl);
        if (remoteBranchExists) {
          await runGit(['fetch', 'origin', this.branch], this.worktreeDir, gitRemoteUrl);
          await runGit(
            ['checkout', '--force', '-B', this.branch, `origin/${this.branch}`],
            this.worktreeDir,
            gitRemoteUrl,
          );
        }
      }
    }

    await this.ensureWorktreeMarkerAndExclude();
    await this.ensureGitIdentity(gitRemoteUrl);
    if (lfsEnabled) {
      await runGit(['lfs', 'install', '--local'], this.worktreeDir, gitRemoteUrl);
    }

    return { remoteBranchExists };
  }

  private async assertExistingWorktreeOwnership(): Promise<void> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.worktreeDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }

    if (entries.length === 0) {
      return;
    }

    const markerPath = path.join(this.worktreeDir, BACKUP_WORKTREE_MARKER);
    if (!(await fileExists(markerPath))) {
      throw new Error(
        `Refusing to use pre-existing non-empty directory lacking ${BACKUP_WORKTREE_MARKER}: ${this.worktreeDir}`,
      );
    }
  }

  private async ensureWorktreeMarkerAndExclude(): Promise<void> {
    const markerPath = path.join(this.worktreeDir, BACKUP_WORKTREE_MARKER);
    if (!(await fileExists(markerPath))) {
      await fs.writeFile(markerPath, `dao-of-go-backup-worktree\n`, 'utf8');
    }

    const excludePath = path.join(this.worktreeDir, '.git', 'info', 'exclude');
    await fs.mkdir(path.dirname(excludePath), { recursive: true });
    const existing = (await readOptionalText(excludePath)) ?? '';
    const lines = existing.split(/\r?\n/);
    if (!lines.includes(BACKUP_WORKTREE_MARKER)) {
      const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
      await fs.writeFile(excludePath, `${existing}${prefix}${BACKUP_WORKTREE_MARKER}\n`, 'utf8');
    }
  }

  private async remoteMatchesSnapshot(
    snapshotSha256: string,
    lfsEnabled: boolean,
  ): Promise<boolean> {
    const remoteRef = `origin/${this.branch}`;
    try {
      await runGit(
        ['cat-file', '-e', `${remoteRef}:dao-of-go.sqlite`],
        this.worktreeDir,
        this.rawRepoUrl,
      );
      const manifestRes = await runGit(
        ['show', `${remoteRef}:manifest.json`],
        this.worktreeDir,
        this.rawRepoUrl,
      );
      const remoteManifest = JSON.parse(manifestRes.stdout) as Partial<BackupManifest>;
      return (
        remoteManifest.snapshotSha256 === snapshotSha256 &&
        remoteManifest.lfsEnabled === lfsEnabled
      );
    } catch {
      return false;
    }
  }

  private async assertPushUrlMatches(
    canonicalRepoUrl: string,
    gitRemoteUrl: string,
  ): Promise<void> {
    const pushUrlRes = await runGit(
      ['remote', 'get-url', '--push', 'origin'],
      this.worktreeDir,
      gitRemoteUrl,
    );
    const actualPushUrl = normalizeRepoDisplayUrl(pushUrlRes.stdout.trim());
    if (actualPushUrl !== canonicalRepoUrl) {
      throw new Error(
        `Refusing push: origin push URL "${actualPushUrl}" does not match configured backup repository "${canonicalRepoUrl}"`,
      );
    }
  }

  private async ensureGitIdentity(gitRemoteUrl: string): Promise<void> {
    const userName = await runGit(['config', '--get', 'user.name'], this.worktreeDir, gitRemoteUrl).catch(
      () => null,
    );
    if (!userName || !userName.stdout.trim()) {
      await runGit(['config', 'user.name', 'Dao of Go Backup'], this.worktreeDir, gitRemoteUrl);
    }

    const userEmail = await runGit(
      ['config', '--get', 'user.email'],
      this.worktreeDir,
      gitRemoteUrl,
    ).catch(() => null);
    if (!userEmail || !userEmail.stdout.trim()) {
      await runGit(['config', 'user.email', 'backup@dao-of-go.local'], this.worktreeDir, gitRemoteUrl);
    }
  }

  private async getRemoteBranchSha(): Promise<string> {
    const res = await runGit(['rev-parse', `origin/${this.branch}`], this.worktreeDir);
    return res.stdout.trim();
  }

  private async getHeadSha(): Promise<string> {
    const res = await runGit(['rev-parse', 'HEAD'], this.worktreeDir);
    return res.stdout.trim();
  }
}
