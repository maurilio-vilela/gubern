import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { ExecutionReport, ReportFile } from './execution-report.js';
import type { RunnerResult, RunnerResultStatus } from './sandbox-runner.js';
import { syncDirectory } from './durable-fs.js';
import { readPrivateJsonRecords } from './local-records.js';

export const GUBERN_REVIEW_PROTOCOL = 'gubern.review.v1';
const MAX_REVIEW_REQUEST_BYTES = 256 * 1024;
const MAX_FINDINGS = 100;
const MAX_REVIEW_RECORD_BYTES = 1024 * 1024;
const REVIEW_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REVIEWER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
const SUSPICIOUS_TEXT = /(Bearer\s+[A-Za-z0-9._~+\/-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\s*[:=]\s*[^\s,;]{6,})/i;

export interface ReviewFinding {
  readonly finding_id: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  readonly title: string;
  readonly path: string;
  readonly line: number | null;
  readonly summary: string;
  readonly blocking: boolean;
}

export interface ReviewRequest {
  readonly protocol: typeof GUBERN_REVIEW_PROTOCOL;
  readonly type: 'review';
  readonly review_id: string;
  readonly reviewer_id: string;
  readonly task: {
    readonly task_id: string;
    readonly workspace_id: string;
    readonly objective: string;
    readonly constraints: readonly string[];
    readonly acceptance_criteria: readonly string[];
    readonly risk_level: string;
  };
  readonly report: {
    readonly report_id: string;
    readonly base_commit: string;
    readonly head_commit: string;
    readonly files: ExecutionReport['files'];
  };
  readonly working_directory: '/workspace';
}

export interface ReviewRecord {
  readonly schema_version: 1;
  readonly protocol: typeof GUBERN_REVIEW_PROTOCOL;
  readonly review_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly report_id: string;
  readonly reviewer_id: string;
  readonly profile_id: string;
  readonly command_sha256: string;
  readonly status: 'running' | 'completed' | 'failed' | 'protocol_error';
  readonly runner_status: RunnerResultStatus | 'not_started';
  readonly exit_code: number | null;
  readonly duration_ms: number;
  readonly started_at: string;
  readonly finished_at?: string;
  readonly findings: readonly ReviewFinding[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// C7-06 (GUB-017): OS errors on the direct surface become stable PT errors
// without absolute paths; the ENOENT code alone is preserved because the CLI
// maps it to "não encontrado". Stable PT errors (plain Error, no OS code)
// pass through; raw TypeError/RangeError never leak.
function wrapOsError(error: unknown, message: string): Error {
  if (error instanceof Error && !(error instanceof TypeError) && !(error instanceof RangeError)
    && !(error as NodeJS.ErrnoException).code) return error;
  const stable = new Error(message);
  if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
    (stable as NodeJS.ErrnoException).code = 'ENOENT';
  }
  return stable;
}

function assertStateDirectory(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Diretório de estado local inválido.');
  }
  return value;
}

function withinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function safeText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\u0000-\u001f]/.test(value) && !SUSPICIOUS_TEXT.test(value);
}

function safeReviewPath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0 && Buffer.byteLength(path, 'utf8') <= 4096
    && !isAbsolute(path) && !/[\u0000-\u001f]/.test(path)
    && !path.split(/[\\/]/).some((part) => part === '..' || part === '');
}

export function createReviewId(): string { return randomUUID(); }

export function assertIndependentReviewer(
  reviewerId: string,
  profileId: string,
  commandSha256: string,
  executorSessions: readonly { readonly profile_id: string; readonly command_sha256: string }[],
): void {
  if (typeof reviewerId !== 'string' || typeof profileId !== 'string' || typeof commandSha256 !== 'string'
    || !Array.isArray(executorSessions)) {
    throw new Error('Parâmetros de independência do reviewer são inválidos.');
  }
  for (let index = 0; index < executorSessions.length; index += 1) {
    if (!(index in executorSessions)) {
      throw new Error('Parâmetros de independência do reviewer são inválidos.');
    }
    const session = executorSessions[index];
    if (!isRecord(session) || typeof session.profile_id !== 'string'
      || typeof session.command_sha256 !== 'string') {
      throw new Error('Parâmetros de independência do reviewer são inválidos.');
    }
    if (session.profile_id === reviewerId || session.profile_id === profileId
      || session.command_sha256 === commandSha256) {
      throw new Error('Reviewer compartilha identidade, perfil ou fingerprint de comando com uma sessão executora.');
    }
  }
}

export function buildReviewRequest(input: ReviewRequest): string {
  if (!isRecord(input) || !isRecord(input.task) || !isRecord(input.report)
    || input.protocol !== GUBERN_REVIEW_PROTOCOL || input.type !== 'review'
    || typeof input.review_id !== 'string' || !REVIEW_ID_PATTERN.test(input.review_id)
    || typeof input.reviewer_id !== 'string' || !REVIEWER_ID_PATTERN.test(input.reviewer_id)
    || typeof input.task.task_id !== 'string' || !TASK_ID_PATTERN.test(input.task.task_id)
    || typeof input.task.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(input.task.workspace_id)
    || !safeText(input.task.objective, 20_000)
    || !Array.isArray(input.task.constraints) || input.task.constraints.length > 100
    || !Array.isArray(input.task.acceptance_criteria) || input.task.acceptance_criteria.length < 1
    || input.task.acceptance_criteria.length > 100
    || typeof input.task.risk_level !== 'string' || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(input.task.risk_level)
    || typeof input.report.report_id !== 'string' || !REVIEW_ID_PATTERN.test(input.report.report_id)
    || typeof input.report.base_commit !== 'string' || !/^[a-f0-9]{40,64}$/i.test(input.report.base_commit)
    || typeof input.report.head_commit !== 'string' || !/^[a-f0-9]{40,64}$/i.test(input.report.head_commit)
    || !Array.isArray(input.report.files) || input.report.files.length > 10_000
    || input.working_directory !== '/workspace') {
    throw new Error('Review Request inválido.');
  }
  const constraints: string[] = [];
  for (let index = 0; index < input.task.constraints.length; index += 1) {
    if (!(index in input.task.constraints)) throw new Error('Review Request inválido.');
    const item = input.task.constraints[index];
    if (!safeText(item, 2048)) throw new Error('Review Request inválido.');
    constraints.push(item);
  }
  const acceptanceCriteria: string[] = [];
  for (let index = 0; index < input.task.acceptance_criteria.length; index += 1) {
    if (!(index in input.task.acceptance_criteria)) throw new Error('Review Request inválido.');
    const item = input.task.acceptance_criteria[index];
    if (!safeText(item, 2048)) throw new Error('Review Request inválido.');
    acceptanceCriteria.push(item);
  }
  const files: ReportFile[] = [];
  for (let index = 0; index < input.report.files.length; index += 1) {
    if (!(index in input.report.files)) throw new Error('Review Request inválido.');
    const entry = input.report.files[index];
    if (!isRecord(entry) || typeof entry.path !== 'string' || Buffer.byteLength(entry.path, 'utf8') > 4096
      || isAbsolute(entry.path) || /[\u0000-\u001f]/.test(entry.path)
      || entry.path.split(/[\\/]/).some((part) => part === '..' || part === '.' || part === '')
      || typeof entry.git_status !== 'string' || !/^(?:committed|[MADRCU?]{1,2})$/.test(entry.git_status)
      || typeof entry.kind !== 'string' || !['file', 'directory', 'deleted'].includes(entry.kind)
      || !Number.isSafeInteger(entry.size_bytes) || (entry.size_bytes as number) < 0
      || (entry.sha256 !== null && (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256)))) {
      throw new Error('Review Request inválido.');
    }
    files.push({
      path: entry.path, git_status: entry.git_status as string,
      kind: entry.kind as ReportFile['kind'], size_bytes: entry.size_bytes as number,
      sha256: entry.sha256 as string | null,
    });
  }
  const request = JSON.stringify({
    protocol: GUBERN_REVIEW_PROTOCOL,
    type: 'review',
    review_id: input.review_id,
    reviewer_id: input.reviewer_id,
    task: {
      task_id: input.task.task_id,
      workspace_id: input.task.workspace_id,
      objective: input.task.objective,
      constraints,
      acceptance_criteria: acceptanceCriteria,
      risk_level: input.task.risk_level,
    },
    report: {
      report_id: input.report.report_id,
      base_commit: input.report.base_commit,
      head_commit: input.report.head_commit,
      files,
    },
    working_directory: '/workspace',
  }) + '\n';
  if (Buffer.byteLength(request, 'utf8') > MAX_REVIEW_REQUEST_BYTES) {
    throw new Error('Review Request excede 256 KiB; reduza os critérios ou caminhos alterados.');
  }
  return request;
}

export function parseReviewResult(
  raw: string,
  expected: { review_id: string; task_id: string; reviewer_id: string; changed_paths: ReadonlySet<string> },
): readonly ReviewFinding[] {
  if (typeof raw !== 'string') throw new Error('Resultado do reviewer inválido.');
  if (Buffer.byteLength(raw, 'utf8') > 1024 * 1024) throw new Error('Resposta do reviewer excede o limite.');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('Resposta do reviewer não é JSON válido.'); }
  if (!isRecord(parsed)) throw new Error('Resultado do reviewer inválido.');
  if (!isRecord(expected) || typeof expected.review_id !== 'string' || typeof expected.task_id !== 'string'
    || typeof expected.reviewer_id !== 'string' || !(expected.changed_paths instanceof Set)) {
    throw new Error('Resultado do reviewer possui identidade, protocolo ou campos inválidos.');
  }
  const allowed = new Set(['protocol', 'type', 'review_id', 'task_id', 'reviewer_id', 'findings']);
  if (Object.keys(parsed).length !== allowed.size || Object.keys(parsed).some((key) => !allowed.has(key))
    || parsed.protocol !== GUBERN_REVIEW_PROTOCOL || parsed.type !== 'result'
    || parsed.review_id !== expected.review_id || parsed.task_id !== expected.task_id
    || parsed.reviewer_id !== expected.reviewer_id || !Array.isArray(parsed.findings)
    || parsed.findings.length > MAX_FINDINGS) {
    throw new Error('Resultado do reviewer possui identidade, protocolo ou campos inválidos.');
  }
  const ids = new Set<string>();
  return parsed.findings.map((value, index) => {
    if (!isRecord(value)) throw new Error('Finding ' + index + ' inválido.');
    const fields = new Set(['finding_id', 'severity', 'title', 'path', 'line', 'summary', 'blocking']);
    if (Object.keys(value).length !== fields.size || Object.keys(value).some((key) => !fields.has(key))
      || typeof value.finding_id !== 'string' || !/^F-[A-Z0-9][A-Z0-9-]{0,31}$/.test(value.finding_id)
      || ids.has(value.finding_id)
      || typeof value.severity !== 'string' || !['critical', 'high', 'medium', 'low', 'info'].includes(value.severity)
      || !safeText(value.title, 200)
      || !safeReviewPath(value.path) || !expected.changed_paths.has(value.path)
      || (value.line !== null && (!Number.isSafeInteger(value.line) || (value.line as number) < 1))
      || !safeText(value.summary, 1024) || typeof value.blocking !== 'boolean') {
      throw new Error('Finding ' + index + ' possui campos ou referência inválidos.');
    }
    ids.add(value.finding_id);
    return {
      finding_id: value.finding_id,
      severity: value.severity as ReviewFinding['severity'],
      title: value.title,
      path: value.path,
      line: value.line as number | null,
      summary: value.summary,
      blocking: value.blocking,
    };
  });
}

function validateReviewRecord(value: unknown): ReviewRecord {
  if (!isRecord(value)) throw new Error('Registro de review inválido.');
  const fields = new Set([
    'schema_version', 'protocol', 'review_id', 'task_id', 'workspace_id', 'report_id',
    'reviewer_id', 'profile_id', 'command_sha256', 'status', 'runner_status', 'exit_code',
    'duration_ms', 'started_at', 'finished_at', 'findings',
  ]);
  const requiredFields = [...fields].filter((field) => field !== 'finished_at');
  if (Object.keys(value).some((key) => !fields.has(key)) || requiredFields.some((key) => !(key in value))
    || value.schema_version !== 1 || value.protocol !== GUBERN_REVIEW_PROTOCOL
    || typeof value.review_id !== 'string' || !REVIEW_ID_PATTERN.test(value.review_id)
    || typeof value.task_id !== 'string' || !TASK_ID_PATTERN.test(value.task_id)
    || typeof value.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(value.workspace_id)
    || typeof value.report_id !== 'string' || !REVIEW_ID_PATTERN.test(value.report_id)
    || typeof value.reviewer_id !== 'string' || !REVIEWER_ID_PATTERN.test(value.reviewer_id)
    || typeof value.profile_id !== 'string' || !REVIEWER_ID_PATTERN.test(value.profile_id)
    || typeof value.command_sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.command_sha256)
    || typeof value.status !== 'string' || !['running', 'completed', 'failed', 'protocol_error'].includes(value.status)
    || typeof value.runner_status !== 'string' || !['not_started', 'completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error'].includes(value.runner_status)
    || (value.exit_code !== null && !Number.isSafeInteger(value.exit_code))
    || !Number.isSafeInteger(value.duration_ms) || (value.duration_ms as number) < 0
    || typeof value.started_at !== 'string' || !Number.isFinite(Date.parse(value.started_at))
    || (value.finished_at !== undefined && (typeof value.finished_at !== 'string' || !Number.isFinite(Date.parse(value.finished_at))))
    || !Array.isArray(value.findings) || value.findings.length > MAX_FINDINGS) {
    throw new Error('Registro de review inválido.');
  }
  let findings: readonly ReviewFinding[];
  try {
    findings = parseReviewResult(JSON.stringify({
      protocol: GUBERN_REVIEW_PROTOCOL,
      type: 'result',
      review_id: value.review_id,
      task_id: value.task_id,
      reviewer_id: value.reviewer_id,
      findings: value.findings,
    }), {
      review_id: value.review_id,
      task_id: value.task_id,
      reviewer_id: value.reviewer_id,
      changed_paths: new Set((value.findings as unknown[]).map((item) => isRecord(item) && typeof item.path === 'string' ? item.path : '')),
    });
  } catch (error) {
    if (error instanceof Error && !(error instanceof TypeError) && !(error instanceof RangeError)
      && !(error as NodeJS.ErrnoException).code) throw error;
    throw new Error('Registro de review inválido.');
  }
  if (value.status !== 'completed' && findings.length !== 0) throw new Error('Review sem sucesso não pode conter findings aceitos.');
  if ((value.status === 'running' && (value.runner_status !== 'not_started' || value.finished_at !== undefined
      || value.exit_code !== null || value.duration_ms !== 0))
    || (value.status !== 'running' && (value.runner_status === 'not_started' || value.finished_at === undefined))) {
    throw new Error('Estado e timestamps do registro de review são inconsistentes.');
  }
  // Frente 79 (GUB-010/GUB-017): o writer só carimba `finished_at` ao
  // concluir a execução, nunca antes de `started_at`.
  if (value.finished_at !== undefined
    && Date.parse(value.finished_at as string) < Date.parse(value.started_at as string)) {
    throw new Error('Estado e timestamps do registro de review são inconsistentes.');
  }
  return { ...value, findings } as unknown as ReviewRecord;
}

export function createReviewRecord(input: {
  review_id: string; task_id: string; workspace_id: string; report_id: string;
  reviewer_id: string; profile_id: string; command_sha256: string; started_at: string; result: RunnerResult;
  findings?: readonly ReviewFinding[]; protocol_error?: boolean;
}): ReviewRecord {
  if (!isRecord(input) || !isRecord(input.result)) throw new Error('Registro de review inválido.');
  const protocolError = input.protocol_error === true;
  const status: ReviewRecord['status'] = protocolError ? 'protocol_error'
    : input.result.status === 'completed' && input.result.exit_code === 0 ? 'completed' : 'failed';
  return validateReviewRecord({
    schema_version: 1,
    protocol: GUBERN_REVIEW_PROTOCOL,
    review_id: input.review_id,
    task_id: input.task_id,
    workspace_id: input.workspace_id,
    report_id: input.report_id,
    reviewer_id: input.reviewer_id,
    profile_id: input.profile_id,
    command_sha256: input.command_sha256,
    status,
    runner_status: input.result.status,
    exit_code: input.result.exit_code,
    duration_ms: input.result.duration_ms,
    started_at: input.started_at,
    finished_at: new Date().toISOString(),
    findings: status === 'completed' ? input.findings ?? [] : [],
  });
}

export function createInitialReviewRecord(input: {
  review_id: string; task_id: string; workspace_id: string; report_id: string;
  reviewer_id: string; profile_id: string; command_sha256: string; started_at: string;
}): ReviewRecord {
  if (!isRecord(input)) throw new Error('Registro de review inválido.');
  return validateReviewRecord({
    schema_version: 1,
    protocol: GUBERN_REVIEW_PROTOCOL,
    review_id: input.review_id,
    task_id: input.task_id,
    workspace_id: input.workspace_id,
    report_id: input.report_id,
    reviewer_id: input.reviewer_id,
    profile_id: input.profile_id,
    command_sha256: input.command_sha256,
    status: 'running',
    runner_status: 'not_started',
    exit_code: null,
    duration_ms: 0,
    started_at: input.started_at,
    findings: [],
  });
}

const reviewSaveChains = new Map<string, Promise<void>>();

export async function saveReviewRecord(stateDirectory: string, record: ReviewRecord): Promise<string> {
  const directory = assertStateDirectory(stateDirectory);
  const validated = validateReviewRecord(record);
  const key = directory + '\0reviews\0' + validated.review_id;
  const previous = reviewSaveChains.get(key) ?? Promise.resolve();
  const run = previous.then(() => saveReviewRecordLocked(directory, validated));
  const tracked = run.then(() => undefined, () => undefined);
  reviewSaveChains.set(key, tracked);
  void tracked.then(() => {
    if (reviewSaveChains.get(key) === tracked) reviewSaveChains.delete(key);
  });
  return run;
}

async function saveReviewRecordLocked(stateDirectory: string, validated: ReviewRecord): Promise<string> {
  try {
    const record = validated;
    const content = JSON.stringify(validated, null, 2) + '\n';
    if (Buffer.byteLength(content, 'utf8') > MAX_REVIEW_RECORD_BYTES) throw new Error('Registro de review excede 1 MiB.');
    const root = await realpath(stateDirectory);
    const directory = join(root, 'reviews');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
      throw new Error('Diretório de reviews inválido ou com permissões amplas.');
    }
    const canonical = await realpath(directory);
    if (!withinRoot(root, canonical)) throw new Error('Diretório de reviews resolve para fora do estado local.');
    const target = join(canonical, record.review_id + '.json');
    let existing: ReviewRecord | undefined;
    try {
      await lstat(target);
      existing = await readReviewRecord(stateDirectory, record.review_id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (existing) {
      if (existing.status !== 'running' || record.status === 'running'
        || existing.task_id !== record.task_id || existing.workspace_id !== record.workspace_id
        || existing.report_id !== record.report_id || existing.reviewer_id !== record.reviewer_id
        || existing.profile_id !== record.profile_id || existing.command_sha256 !== record.command_sha256
        || existing.started_at !== record.started_at) {
        throw new Error('Registro de review só pode avançar uma vez de running para o resultado final correspondente.');
      }
    } else if (record.status !== 'running') {
      throw new Error('Registro de review precisa começar em running antes do resultado final.');
    }
    const temporary = join(canonical, '.' + record.review_id + '.' + randomUUID() + '.tmp');
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(content, 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporary, target);
      await syncDirectory(dirname(target));
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    return target;
  } catch (error) {
    throw wrapOsError(error, 'Registro de review não pôde ser gravado.');
  }
}

export async function readReviewRecord(stateDirectory: string, reviewId: string): Promise<ReviewRecord> {
  if (typeof reviewId !== 'string' || !REVIEW_ID_PATTERN.test(reviewId)) throw new Error('Review ID inválido.');
  const stateDir = assertStateDirectory(stateDirectory);
  try {
    const root = await realpath(stateDir);
    const directory = join(root, 'reviews');
    const directoryInfo = await lstat(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
      throw new Error('Diretório de reviews inválido ou com permissões amplas.');
    }
    const canonical = await realpath(directory);
    if (!withinRoot(root, canonical)) throw new Error('Diretório de reviews resolve para fora do estado local.');
    const path = join(canonical, reviewId + '.json');
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
      || before.size > MAX_REVIEW_RECORD_BYTES || (before.mode & 0o077) !== 0) {
      throw new Error('Arquivo de review inválido ou com permissões amplas.');
    }
    const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    let content: string;
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1) {
        throw new Error('Arquivo de review mudou durante a leitura.');
      }
      content = await handle.readFile('utf8');
    } finally { await handle.close(); }
    let parsed: unknown;
    try { parsed = JSON.parse(content); }
    catch { throw new Error('Arquivo de review contém JSON inválido.'); }
    const record = validateReviewRecord(parsed);
    // Frente 79 (GUB-010/GUB-017): o conteúdo precisa pertencer ao arquivo
    // endereçado — arquivos trocados entre workspaces não podem ser emitidos
    // como se fossem a revisão pedida.
    if (record.review_id !== reviewId) throw new Error('Registro de review inválido.');
    return record;
  } catch (error) {
    throw wrapOsError(error, 'Registro de review não pôde ser lido.');
  }
}

export async function listReviewRecords(stateDirectory: string): Promise<readonly ReviewRecord[]> {
  const directory = assertStateDirectory(stateDirectory);
  try {
    await realpath(directory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `review history`
    // em projeto vazio): nenhuma revisão registrada, sem criar estado. Os
    // demais chamadores preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw wrapOsError(error, 'Diretório de estado local inválido.');
  }
  try {
    const entries = await readPrivateJsonRecords(directory, 'reviews', REVIEW_ID_PATTERN, MAX_REVIEW_RECORD_BYTES);
    // Frente 79 (GUB-010/GUB-017): cada registro precisa pertencer ao nome do
    // seu arquivo, como nos demais registros locais; conteúdo trocado entre
    // arquivos fecha a listagem em vez de ser emitido sob o ID errado.
    return entries.map(({ id, value }) => {
      const record = validateReviewRecord(value);
      if (record.review_id !== id) throw new Error('Registro de review inválido.');
      return record;
    }).sort((a, b) => b.started_at.localeCompare(a.started_at));
  } catch (error) {
    throw wrapOsError(error, 'Registro de review não pôde ser lido.');
  }
}
