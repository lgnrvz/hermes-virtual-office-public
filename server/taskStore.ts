import fs from 'fs';
import os from 'os';
import path from 'path';
import { createReadStream } from 'fs';
import type { Request, Response } from 'express';
import type {
  BossBehaviorFlags,
  HermesTaskDetail,
  HermesTaskFile,
  HermesTaskSummary,
  MainChatState,
  OfficeTotals,
  SubagentRosterEntry,
  UsdPhpInfo,
} from '../src/types/hermes';

/**
 * Read-only view over the task snapshot written by the standalone Hermes
 * bridge (~/.local/share/hermes-office-bridge/tasks.json). The bridge is the
 * only producer: it reads Hermes state.db + delegation transcripts and writes
 * full task detail (prompt, transcript, files, cost, tokens) atomically.
 */
const TASKS_FILE = (() => {
  const fromEnv = process.env.OFFICE_TASKS_FILE;
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(os.homedir(), '.local', 'share', 'hermes-office-bridge', 'tasks.json');
})();

export interface TasksSnapshot {
  now: number;
  roster: SubagentRosterEntry[];
  tasks: HermesTaskDetail[];
  totals: OfficeTotals;
  usd_php: UsdPhpInfo | null;
  main_chat?: MainChatState;
  boss?: BossBehaviorFlags;
}

let cached: { mtimeMs: number; size: number; data: TasksSnapshot } | null = null;

const EMPTY: TasksSnapshot = {
  now: 0,
  roster: [],
  tasks: [],
  totals: { running: 0, tasks: 0, history: 0, tokens: 0, cost: null },
  usd_php: null,
};

/** Load the bridge snapshot (mtime-cached). Returns null when the file is absent. */
export function loadTasksSnapshot(): TasksSnapshot | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(TASKS_FILE);
  } catch {
    return null;
  }
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.data;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8')) as Partial<TasksSnapshot>;
    const data: TasksSnapshot = {
      now: typeof raw.now === 'number' ? raw.now : 0,
      roster: Array.isArray(raw.roster) ? raw.roster : [],
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      totals: raw.totals && typeof raw.totals === 'object' ? raw.totals : EMPTY.totals,
      usd_php: raw.usd_php && typeof raw.usd_php === 'object' ? raw.usd_php : null,
      main_chat: raw.main_chat && typeof raw.main_chat === 'object' ? raw.main_chat : undefined,
      boss: raw.boss && typeof raw.boss === 'object' ? raw.boss : undefined,
    };
    cached = { mtimeMs: stat.mtimeMs, size: stat.size, data };
    return data;
  } catch (err) {
    console.error('[taskStore] could not parse tasks snapshot:', err);
    return cached ? cached.data : null;
  }
}

export function stripTaskDetail(task: HermesTaskDetail): HermesTaskSummary {
  const {
    events: _events,
    prompt: _prompt,
    context: _context,
    files: _files,
    log_path: _logPath,
    transcript_source: _ts,
    ...summary
  } = task;
  return summary;
}

export function listTasks() {
  const snap = loadTasksSnapshot() ?? EMPTY;
  const active = snap.tasks
    .filter((t) => t.status === 'running')
    .sort((a, b) => (b.started_at || 0) - (a.started_at || 0))
    .map(stripTaskDetail);
  const history = snap.tasks
    .filter((t) => t.status !== 'running')
    .sort((a, b) => (b.ended_at || b.started_at || 0) - (a.ended_at || a.started_at || 0))
    .map(stripTaskDetail);
  return {
    now: snap.now || Math.floor(Date.now() / 1000),
    roster: snap.roster,
    active,
    history,
    totals: snap.totals,
    usd_php: snap.usd_php,
  };
}

export function findTaskDetail(id: string): HermesTaskDetail | null {
  if (!id) return null;
  const snap = loadTasksSnapshot();
  if (!snap) return null;
  return snap.tasks.find((t) => t.id === id) ?? null;
}

/**
 * Stream one task-owned file as an attachment. The requested path is
 * re-validated against the task's discovered file whitelist (the bridge only
 * records regular files under allowed roots), so arbitrary reads and other
 * tasks' files are rejected with 404.
 */
export function sendTaskDownload(req: Request, res: Response): void {
  const taskId = typeof req.query.task === 'string' ? req.query.task : '';
  const rawPath = typeof req.query.path === 'string' ? req.query.path : '';

  const notFound = () => {
    res.status(404).json({ error: 'file not found' });
  };

  if (!taskId || !rawPath || rawPath.includes('\0') || !rawPath.startsWith('/')) {
    notFound();
    return;
  }

  const task = findTaskDetail(taskId);
  if (!task) {
    notFound();
    return;
  }

  let want: string;
  try {
    want = fs.realpathSync(rawPath);
  } catch {
    notFound();
    return;
  }

  const allowed = Array.isArray(task.files) ? task.files : [];
  const match = allowed.find((f: HermesTaskFile) => f && f.path === want);
  if (!match) {
    notFound();
    return;
  }

  let fh: fs.ReadStream;
  let st: fs.Stats;
  try {
    st = fs.statSync(want);
    if (!st.isFile()) {
      notFound();
      return;
    }
    fh = createReadStream(want);
  } catch {
    notFound();
    return;
  }

  const name = match.name || path.basename(want);
  const ctype = guessType(name);
  const asciiName = name
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_');

  res.setHeader('Content-Type', ctype);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`
  );
  res.setHeader('Content-Length', String(st.size));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  fh.on('error', () => {
    if (!res.headersSent) res.status(404).json({ error: 'file not found' });
    else res.end();
  });
  fh.pipe(res);
}

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.csv': 'text/csv',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
  '.tar.gz': 'application/gzip',
  '.tgz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
};

function guessType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.tar.gz')) return MIME['.tar.gz'];
  return MIME[path.extname(lower)] || 'application/octet-stream';
}
