import {
  verificationExecutions,
  type VerificationProtocol,
  type VerificationEvidenceReference,
  type VerificationResult,
} from './verification-contract';
import type { VerificationRunRecord } from './steer-client';

export type DetailCase = {
  id: string;
  caseId: string;
  title: string;
  stage: string;
  status: string;
  dimensions: Record<string, string>;
  metrics: Record<string, number | null>;
  error: string;
  startedAt?: number;
  finishedAt?: number;
  seconds?: number;
  source?: string;
  operations: string[];
  references: VerificationEvidenceReference[];
  reason: string;
  sdkVersion?: string;
  result?: VerificationResult;
};
export type DetailTimeline = {
  id: string;
  label: string;
  stage?: string;
  facet?: { id: string; value: string };
  startedAt?: number;
  finishedAt?: number;
  seconds?: number;
  status: string;
  count: number;
  measured: number;
  clock?: string;
};
export const measuredNumber = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;
export function measuredInterval(start: unknown, end: unknown) {
  const startedAt = measuredNumber(start) && start > 0 ? start : undefined;
  const finishedAt =
    measuredNumber(end) &&
    end > 0 &&
    (startedAt === undefined || end >= startedAt)
      ? end
      : undefined;
  return { startedAt, finishedAt };
}
export function detailDuration(n?: number | null) {
  if (!measuredNumber(n)) return '未记录';
  if (n < 1) return `${Math.round(n * 1000)} ms`;
  const seconds = Math.floor(n);
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    : seconds >= 60
      ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
      : `${n.toFixed(n < 10 ? 1 : 0)}s`;
}
export function detailTime(n?: number) {
  return measuredNumber(n) && n > 0
    ? new Date(n * 1000).toLocaleTimeString('zh-CN', { hour12: false })
    : '未记录';
}
export function detailCases(
  run: VerificationRunRecord,
  protocol?: VerificationProtocol,
): DetailCase[] {
  const legacy = new Map(
    (run.executionJson?.cases ?? []).map((r) => [r.id, r]),
  );
  const scopes = protocol
    ? verificationExecutions(protocol).map((r) => ({
        ...r,
        result: r.results.length === 1 ? r.results[0] : undefined,
      }))
    : (run.executionJson?.cases ?? []).map((r) => {
        const encoded =
          /^(.*?)@([^\x5b\x5d]+)\[([^@\]]+)@([^\]]+)\](?::([^:]+))?$/.exec(
            r.id,
          );
        return {
          id: r.id,
          case_id: r.case_id || encoded?.[1] || r.id,
          title: r.title || r.case_id,
          stage_id: r.execution_phase || encoded?.[5] || 'unknown',
          status: r.status,
          dimensions: Object.fromEntries(
            [
              ['sdk', r.sdk || encoded?.[3]],
              ['pool', r.pool],
              ['driver', r.driver || encoded?.[4]],
              ['meta_mode', r.meta_mode || encoded?.[2]],
            ].filter(
              (pair): pair is [string, string] => typeof pair[1] === 'string',
            ),
          ),
          results: [] as VerificationResult[],
          result: undefined,
        };
      });
  return scopes.map((scope) => {
    const r = scope.result;
    const old = legacy.get(r?.id ?? scope.id);
    const runtime = run.executionJson?.driver_runtimes?.filter(
      (v) =>
        v.sdk === scope.dimensions.sdk &&
        (!scope.dimensions.driver || v.driver === scope.dimensions.driver),
    );
    const inventory = Array.isArray(protocol?.evidence_refs)
      ? protocol.evidence_refs.filter(
          (ref) => ref && typeof ref.id === 'string',
        )
      : [];
    const refs = (
      Array.isArray(r?.evidence_ref_ids) ? r.evidence_ref_ids : []
    ).flatMap((id) => inventory.filter((ref) => ref.id === id));
    if (!refs.length && old?.evidence_refs)
      refs.push(
        ...old.evidence_refs.map((ref, i) => ({
          id: `${scope.id}-legacy-${i}`,
          ...ref,
        })),
      );
    return {
      id: scope.id,
      caseId: scope.case_id,
      title: scope.title,
      stage: scope.stage_id,
      status: scope.status,
      dimensions: scope.dimensions,
      metrics: r?.metrics ?? {
        iterations: old?.iterations ?? null,
        ops_count: old?.ops_count ?? null,
      },
      error:
        scope.results
          .map((row) => row.error)
          .filter(Boolean)
          .join('\n') ||
        old?.error_message ||
        '',
      ...measuredInterval(
        r?.started_at ?? old?.started_at,
        r?.finished_at ?? old?.finished_at,
      ),
      seconds: measuredNumber(r?.duration_sec)
        ? r.duration_sec
        : measuredNumber(old?.duration_sec)
          ? old.duration_sec
          : undefined,
      source: r?.source,
      operations: Array.isArray(r?.operations)
        ? r.operations.filter((v) => typeof v === 'string')
        : [],
      references: refs,
      reason:
        protocol?.plan.selection.find((row) => row.case_id === scope.case_id)
          ?.reason ||
        old?.selection_reason ||
        '本轮未记录单独的选用依据。',
      sdkVersion: runtime?.length === 1 ? runtime[0].scm_version : undefined,
      result: r,
    };
  });
}
const groupStatus = (rows: DetailCase[]) =>
  rows.some((r) => ['failed', 'error', 'conflict'].includes(r.status))
    ? 'failed'
    : rows.some((r) => r.status === 'running')
      ? 'running'
      : rows.length && rows.every((r) => r.status === 'passed')
        ? 'passed'
        : 'incomplete';
export function detailTimeline(
  rows: DetailCase[],
  protocol?: VerificationProtocol,
): DetailTimeline[] {
  const result: DetailTimeline[] = [];
  const segments = Array.isArray(protocol?.timing?.segments)
    ? protocol.timing.segments.filter(
        (s) => s && typeof s.id === 'string' && typeof s.label === 'string',
      )
    : [];
  for (const stage of protocol?.manifest.stages ??
    [...new Set(rows.map((r) => r.stage))].map((id) => ({ id, label: id }))) {
    const stageRows = rows.filter((r) => r.stage === stage.id);
    if (!stageRows.length) continue;
    const axis = protocol?.manifest.matrix_dimension;
    const facet =
      axis && stageRows.some((r) => r.dimensions[axis] !== undefined)
        ? axis
        : undefined;
    const values = facet
      ? [...new Set(stageRows.map((r) => r.dimensions[facet] ?? ''))]
      : [''];
    for (const value of values) {
      const selected = stageRows.filter(
        (r) => !facet || (r.dimensions[facet] ?? '') === value,
      );
      const measured = selected.filter(
        (r) => r.startedAt !== undefined && r.finishedAt !== undefined,
      );
      const segment = !facet
        ? segments.find((s) => s.stage_id === stage.id)
        : undefined;
      const interval = measuredInterval(
        segment?.started_at,
        segment?.finished_at,
      );
      const start =
        interval.startedAt ??
        (measured.length
          ? Math.min(...measured.map((r) => r.startedAt!))
          : undefined);
      const end =
        interval.finishedAt ??
        (measured.length
          ? Math.max(...measured.map((r) => r.finishedAt!))
          : undefined);
      result.push({
        id: JSON.stringify([stage.id, facet, value]),
        label: stage.label + (facet ? ` · ${value || '未记录'}` : ''),
        stage: stage.id,
        facet: facet ? { id: facet, value } : undefined,
        startedAt: start,
        finishedAt: end,
        seconds:
          start !== undefined && end !== undefined ? end - start : undefined,
        status: groupStatus(selected),
        count: selected.length,
        measured: segment ? selected.length : measured.length,
        clock: segment?.clock_host,
      });
    }
  }
  for (const segment of segments.filter((s) => !s.stage_id)) {
    const interval = measuredInterval(segment.started_at, segment.finished_at);
    result.push({
      id: segment.id,
      label: segment.label,
      ...interval,
      seconds: measuredNumber(segment.duration_sec)
        ? segment.duration_sec
        : undefined,
      status: interval.finishedAt === undefined ? 'incomplete' : 'recorded',
      count: 0,
      measured: 0,
      clock: segment.clock_host,
    });
  }
  return result.sort(
    (a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity),
  );
}
export function evidenceURL(locator?: string) {
  if (!locator) return undefined;
  try {
    const u = new URL(locator);
    return u.protocol === 'https:' || u.protocol === 'http:'
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}

export type DetailResultFilter = '' | 'passed' | 'failed' | 'other' | 'issues';
export function detailResultGroup(
  status: string,
): 'passed' | 'failed' | 'other' {
  if (status === 'passed') return 'passed';
  return ['failed', 'error', 'conflict'].includes(status) ? 'failed' : 'other';
}
export function detailCategories(
  rows: DetailCase[],
  protocol?: VerificationProtocol,
) {
  const labels = new Map(
    protocol?.manifest.stages.map((stage) => [stage.id, stage.label]) ?? [],
  );
  const ids = [...new Set([...labels.keys(), ...rows.map((row) => row.stage)])];
  return ids.flatMap((id) => {
    const items = rows.filter((row) => row.stage === id);
    if (!items.length) return [];
    const passed = items.filter(
      (row) => detailResultGroup(row.status) === 'passed',
    ).length;
    const failed = items.filter(
      (row) => detailResultGroup(row.status) === 'failed',
    ).length;
    return [
      {
        id,
        label: labels.get(id) || (id === 'unknown' ? '未记录阶段' : id),
        total: items.length,
        passed,
        failed,
        other: items.length - passed - failed,
      },
    ];
  });
}
export function detailPage<T>(rows: T[], page: number, size: number) {
  const pageSize = Math.max(1, Math.floor(size) || 10);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  const offset = (current - 1) * pageSize;
  return {
    current,
    pages,
    start: rows.length ? offset + 1 : 0,
    end: Math.min(offset + pageSize, rows.length),
    rows: rows.slice(offset, offset + pageSize),
  };
}
