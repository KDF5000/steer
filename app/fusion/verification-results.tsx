'use client';

import { useId, useRef, type ReactNode, type Ref } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  ChevronDown,
  CircleAlert,
  Clock3,
  FileText,
  GitCommitHorizontal,
  History,
  ListChecks,
  ShieldCheck,
  Square,
  Stethoscope,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { VerificationRunRecord } from '@/lib/steer-client';
import { cn } from '@/lib/utils';
import {
  verificationChangeGroups,
  type RelatedVerificationChange,
} from '@/lib/verification-changes';
import {
  VerificationBadge,
  VerificationSection,
  verificationSectionPadding,
} from './verification-ui';
import { VerificationTriage } from './verification-triage';
import { PersistentObservation } from './verification-monitor';
import {
  VerificationDetailWorkbench,
  type VerificationWorkbenchHandle,
} from './verification-detail-workbench';
import {
  ProtocolMetrics,
  ProtocolSummary,
  ProtocolWindows,
  VerificationProtocolResults,
  VerificationProtocolCoverage,
} from './verification-protocol';
import {
  parseVerificationProtocol,
  type VerificationProtocol,
} from '@/lib/verification-contract';

const statuses = {
  idle: ['待运行', 'neutral'],
  queued: ['排队中', 'pending'],
  running: ['运行中', 'pending'],
  passed: ['通过', 'success'],
  failed: ['失败', 'failure'],
  frozen: ['已冻结', 'warning'],
  cancelled: ['已停止', 'neutral'],
} as const;

export function VerificationStatus({ status }: { status: string }) {
  const [label, tone] = Object.hasOwn(statuses, status)
    ? statuses[status as keyof typeof statuses]
    : ([status || '未知', 'neutral'] as const);
  return (
    <VerificationBadge tone={tone} spinning={status === 'running'}>
      {label}
    </VerificationBadge>
  );
}

export const verificationStages = [
  {
    id: 'auto',
    label: '自动验证',
    title: '自动验证',
    description: 'Agent 根据变更与覆盖缺口规划完整验证。',
  },
  {
    id: 'stage1',
    label: 'Stage 1',
    title: '功能门禁',
    description: '验证接口语义和兼容性，适合首次运行和日常回归。',
  },
  {
    id: 'stage2',
    label: 'Stage 2',
    title: '常驻场景',
    description: '运行长时间业务流量，可按套件配置伴随运维演练。',
  },
  {
    id: 'full',
    label: 'Full',
    title: '完整验证',
    description: '交给验证 Skill 按完整流程执行。',
  },
] as const;

export const isVerificationActive = (run: VerificationRunRecord) =>
  run.status === 'queued' || run.status === 'running';
const runStage = (run: VerificationRunRecord) =>
  run.stage === 'monitor'
    ? '长稳异常'
    : (verificationStages.find((stage) => stage.id === run.stage)?.title ??
      run.stage);
const triggerLabel = (run: VerificationRunRecord) =>
  ({ manual: '手动', cron: '定时', scheduled: '定时', monitor: '持续监控' })[
    run.triggerSource as 'manual' | 'cron' | 'scheduled'
  ] ?? run.triggerSource;
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
function formatTime(value: string | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? timeFormatter.format(date)
    : '—';
}

function duration(run: VerificationRunRecord) {
  if (!run.startedAt || !run.finishedAt) return '—';
  const seconds = Math.floor(
    (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000,
  );
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [
    hours && `${hours}h`,
    (minutes || hours) && `${minutes}m`,
    `${seconds % 60}s`,
  ]
    .filter(Boolean)
    .join(' ');
}

export function VerificationRunMeta({ run }: { run: VerificationRunRecord }) {
  const elapsed = duration(run);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
      <VerificationStatus status={run.status} />
      <span>{runStage(run)}</span>
      <time
        dateTime={run.startedAt || run.createdAt}
        title={run.startedAt ? '开始时间' : '提交时间'}
      >
        {formatTime(run.startedAt || run.createdAt)}
      </time>
      {elapsed !== '—' && (
        <span title="包含 Agent 准备、测试执行和报告回传的整轮耗时">
          整轮耗时 {elapsed}
        </span>
      )}
      <span>{triggerLabel(run)}</span>
      {run.dryRun && <span>Dry run</span>}
      {run.withChaos && <span>故障演练</span>}
      <code className="wrap-anywhere">{run.id}</code>
    </div>
  );
}

export function VerificationCommitRange({
  run,
}: {
  run: VerificationRunRecord;
}) {
  if (!run.commitFrom && !run.commitTo) return null;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1.5"
      title={`${run.commitFrom || '—'} → ${run.commitTo || '—'}`}
    >
      <GitCommitHorizontal className="size-3.5 shrink-0" />
      本轮提交范围
      <code>
        {run.commitFrom.slice(0, 8) || '—'} → {run.commitTo.slice(0, 8) || '—'}
      </code>
    </span>
  );
}

export function VerificationSessionButton({
  sessionId,
  onOpenSession,
}: {
  sessionId: string;
  onOpenSession: (id: string) => void;
}) {
  return sessionId ? (
    <Button
      size="sm"
      variant="outline"
      onClick={() => onOpenSession(sessionId)}
    >
      <Bot /> Agent 会话
    </Button>
  ) : null;
}

type FailureSummaryRow = {
  key: string;
  kind: 'Case' | '门禁';
  name: string;
  context: string;
  summary: string;
};

const compactText = (value: string | undefined, limit = 220) => {
  const text = (value ?? '')
    .replace(/[`*_>#|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > limit ? `${text.slice(0, limit).trim()}…` : text;
};

function failureSummaryRows(
  run: VerificationRunRecord,
  protocol?: VerificationProtocol,
) {
  const caseRows: FailureSummaryRow[] = protocol
    ? protocol.results
        .filter((row) => row.status === 'failed' || row.status === 'error')
        .map((row) => {
          const stage =
            protocol.manifest.stages.find((item) => item.id === row.stage_id)
              ?.label ?? row.stage_id;
          const dimensions = Object.entries(row.dimensions).map(
            ([id, value]) => {
              const label =
                protocol.manifest.dimensions.find((item) => item.id === id)
                  ?.label ?? id;
              return `${label}：${value}`;
            },
          );
          return {
            key: `case-${row.id}`,
            kind: 'Case' as const,
            name: row.title || row.case_id,
            context: [stage, ...dimensions].filter(Boolean).join(' · '),
            summary:
              compactText(row.error) ||
              (row.status === 'error' ? '执行异常' : '验证结果未通过'),
          };
        })
    : (run.executionJson?.cases ?? [])
        .filter(
          (row) =>
            row.status === 'failed' ||
            row.status === 'error' ||
            (row.failed_iterations ?? 0) > 0,
        )
        .map((row, index) => ({
          key: `case-${row.id || row.case_id}-${index}`,
          kind: 'Case' as const,
          name: row.title || row.case_id || row.id,
          context: [row.sdk, row.meta_mode, row.pool, row.execution_phase]
            .filter(Boolean)
            .join(' · '),
          summary:
            compactText(row.error_message) ||
            ((row.failed_iterations ?? 0) > 0
              ? `${row.failed_iterations} 次迭代失败`
              : '验证结果未通过'),
        }));
  const checks = run.verdictJson?.checks ?? [];
  const failedChecks = checks.filter(
    (check) =>
      check.blocking !== false &&
      check.status !== 'pass' &&
      check.status !== 'passed' &&
      check.status !== 'skip' &&
      check.status !== 'observe',
  );
  const knownChecks = new Set(checks.map((check) => check.name));
  const gateRows: FailureSummaryRow[] = [
    ...failedChecks.map((check, index) => ({
      key: `gate-${check.name}-${index}`,
      kind: '门禁' as const,
      name: check.name,
      context: '最终判定',
      summary:
        compactText(check.detail) ||
        `期望 ${String(check.expected || '通过')}，实际 ${
          Array.isArray(check.actual)
            ? `${check.actual.length} 项异常`
            : String(check.actual ?? '未采集')
        }`,
    })),
    ...(run.verdictJson?.failed_checks ?? [])
      .filter((name) => !knownChecks.has(name))
      .map((name) => ({
        key: `gate-${name}`,
        kind: '门禁' as const,
        name,
        context: '最终判定',
        summary: '门禁未通过，详细判定见下方结果。',
      })),
  ];
  return { caseRows, gateRows, rows: [...caseRows, ...gateRows] };
}

export function VerificationEmpty({
  icon: Icon = History,
  title,
  children,
}: {
  icon?: typeof History;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-5 py-12 text-center">
      <span className="mb-3 grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
        <Icon className="size-[18px]" />
      </span>
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
        {children}
      </div>
    </div>
  );
}

export function VerificationMetrics({ run }: { run: VerificationRunRecord }) {
  if (run.executionJson?.test_protocol !== undefined) {
    const parsed = parseVerificationProtocol(run.executionJson.test_protocol);
    return parsed.value ? (
      <ProtocolSummary protocol={parsed.value} />
    ) : (
      <p
        role="alert"
        className="rounded-xl border border-destructive/20 bg-card p-4 text-xs text-destructive"
      >
        验证证据无法读取，请查看运行详情。
      </p>
    );
  }
  const rows = run.executionJson?.cases ?? [];
  if (isVerificationActive(run) && rows.length === 0) return null;
  const passing = rows.filter(
    (row) =>
      (row.status === 'passed' || row.status === 'pass') &&
      !row.failed_iterations,
  ).length;
  return (
    <div className="rounded-lg bg-muted/40 px-3 py-3 text-xs text-muted-foreground">
      <p className="font-medium text-foreground">
        {rows.length
          ? `已回传 ${rows.length} 条执行记录 · 实际通过 ${passing} 条`
          : '未收到执行明细'}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        此记录仅提供已回传用例的结果。
      </p>
    </div>
  );
}

function LegacyDiagnostics({ run }: { run: VerificationRunRecord }) {
  const reported = run.totalCases > 0;
  const showInfra = !!run.infraJson && Object.keys(run.infraJson).length > 0;
  const rssValid =
    run.infraJson?.rss_sample_valid ?? (run.infraJson?.elapsed_sec ?? 0) >= 60;
  const infraCoverageConfirmed = run.infraJson?.infra_metrics_valid === true;
  const coreConfirmed =
    run.infraJson?.core_metrics_valid ?? infraCoverageConfirmed;
  const asanConfirmed =
    run.infraJson?.asan_metrics_valid ?? infraCoverageConfirmed;
  const observed = (name: string) =>
    run.verdictJson?.checks?.some(
      (check) => check.name === name && check.blocking === false,
    );
  const rssNote = rssValid
    ? `RSS 折算增长 ${run.rssGrowthPctPerHour.toFixed(1)}%/h${observed('rss_growth_pct_per_hour') ? ' · 仅观测' : ''}`
    : 'RSS 采样不足';
  const metrics = [
    {
      label: '报告执行项',
      value: reported ? run.totalCases.toLocaleString() : '未采集',
      note: reported
        ? `工具报告 ${run.failedCases} 项失败，非应验分母`
        : '未收到统计',
      icon: ListChecks,
    },
    {
      label: '总操作数',
      value: reported ? run.totalOps.toLocaleString() : '—',
      note: '本次验证累计',
      icon: Activity,
    },
    {
      label: '最大用例 P99',
      value:
        reported && run.p99LatencyMs > 0
          ? `${run.p99LatencyMs.toFixed(1)} ms`
          : '—',
      note: observed('p99_latency_ms')
        ? '仅观测 · 复合操作按用例统计'
        : '复合操作按用例统计',
      icon: Clock3,
    },
    {
      label: '基础设施指标',
      value: showInfra
        ? `${coreConfirmed || run.coreDumps > 0 ? run.coreDumps : '—'} / ${asanConfirmed || run.asanErrors > 0 ? run.asanErrors : '—'}`
        : '—',
      note: showInfra
        ? `Core ${coreConfirmed ? '已验证' : '未验证'} / ASAN ${asanConfirmed ? '已验证' : '未验证'} · ${rssNote}`
        : '未收到基础设施报告',
      icon: showInfra && !infraCoverageConfirmed ? CircleAlert : ShieldCheck,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
      {metrics.map(({ label, value, note, icon: Icon }) => (
        <div
          key={label}
          className="min-w-0 rounded-xl border border-border bg-card px-4 py-3.5"
        >
          <dt className="flex items-center gap-2 text-xs text-muted-foreground">
            <Icon className="size-3.5 shrink-0 text-primary" />
            {label}
          </dt>
          <dd className="mt-2 text-xl leading-tight font-semibold tracking-tight tabular-nums">
            {value}
          </dd>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {note}
          </p>
        </div>
      ))}
    </dl>
  );
}

export function VerificationLoadError({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-destructive/20 bg-card px-5 py-4"
    >
      <div className="flex items-start gap-3">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">暂时无法读取运行记录</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            加载恢复后会显示最近一次结果。你也可以点击重试。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
      <details className="mt-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer">错误详情</summary>
        <p className="mt-2 font-mono wrap-anywhere">{error}</p>
      </details>
    </div>
  );
}

export function VerificationHistory({
  runs,
  loading,
  error,
  onRetry,
  onSelect,
}: {
  runs: VerificationRunRecord[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onSelect: (run: VerificationRunRecord) => void;
}) {
  return (
    <VerificationSection
      title="历史运行"
      description="按时间倒序展示最近 30 次运行。打开记录查看门禁、用例和 Agent 会话。"
    >
      {error && (
        <div className="p-4">
          <VerificationLoadError error={error} onRetry={onRetry} />
        </div>
      )}
      {loading ? (
        <VerificationEmpty title="正在加载运行记录">
          正在读取套件历史。
        </VerificationEmpty>
      ) : !runs.length ? (
        !error && (
          <VerificationEmpty title="暂无运行记录">
            首次验证提交后，运行记录会出现在这里。
          </VerificationEmpty>
        )
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-medium">
                  运行
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  状态
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  触发方式
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  耗时
                </th>
                <th scope="col" className="px-3 py-2.5">
                  <span className="sr-only">查看详情</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {runs.map((run) => (
                <tr key={run.id} className="hover:bg-muted/30">
                  <td className="px-5 py-3">
                    <p className="font-medium">
                      {runStage(run)}
                      {run.dryRun && (
                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                          Dry run
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatTime(run.startedAt || run.createdAt)} ·{' '}
                      <code>{run.id}</code>
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <VerificationStatus status={run.status} />
                  </td>
                  <td className="px-3 py-3 text-xs text-muted-foreground">
                    {triggerLabel(run)}
                  </td>
                  <td className="px-3 py-3 text-xs text-muted-foreground tabular-nums">
                    {duration(run)}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`查看运行 ${run.id} 详情`}
                      onClick={() => onSelect(run)}
                    >
                      查看详情 <ArrowRight />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </VerificationSection>
  );
}

export function VerificationFailureOverview({
  run,
  protocol,
  onShowFailures,
  compact = false,
}: {
  run: VerificationRunRecord;
  protocol?: VerificationProtocol;
  onShowFailures?: () => void;
  compact?: boolean;
}) {
  const titleId = useId();
  const { caseRows, gateRows, rows } = failureSummaryRows(
    run,
    protocol ??
      parseVerificationProtocol(run.executionJson?.test_protocol).value,
  );
  const visibleRows = rows.slice(0, 8);
  const hiddenCount = rows.length - visibleRows.length;
  const conclusion = compactText(
    run.triageJson?.root_cause || run.triageReport,
    520,
  );
  const triageRunning = run.triageStatus === 'running';
  const rawFallback = compactText(run.errorMessage, 360);
  const fallback = /^Failed oracle checks:/i.test(rawFallback)
    ? `验证工具检测到 ${gateRows.length || '多'} 项门禁未通过。`
    : rawFallback;

  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-destructive/25 bg-card"
      aria-labelledby={titleId}
    >
      <div
        className={cn(
          'bg-destructive/5',
          !compact && 'border-b border-destructive/15',
          verificationSectionPadding,
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive">
                <CircleAlert className="size-4" />
              </span>
              <div>
                <h2 id={titleId} className="text-sm font-semibold">
                  本次运行失败
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {caseRows.length > 0
                    ? `${caseRows.length} 个失败 Case`
                    : '未收到失败 Case 明细'}
                  {gateRows.length > 0 && ` · ${gateRows.length} 项门禁未通过`}
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {onShowFailures && (
              <Button size="sm" variant="outline" onClick={onShowFailures}>
                查看失败用例
              </Button>
            )}
            {!compact && (run.triageReport || conclusion) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  document
                    .getElementById('verification-ai-triage')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
              >
                <Stethoscope /> 查看完整 AI 排障
              </Button>
            )}
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-destructive/15 bg-background/80 px-4 py-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-destructive">
            <Stethoscope className="size-3.5" />
            {conclusion
              ? 'AI 根因摘要'
              : triageRunning
                ? 'AI 正在分析失败原因'
                : '失败原因'}
          </div>
          <p className="mt-2 max-w-[110ch] text-sm leading-7 wrap-anywhere">
            {conclusion ||
              (triageRunning
                ? 'Agent 正在结合失败 Case、门禁和运行证据分析根因，完成后会自动更新这里。'
                : fallback ||
                  '验证工具已判定本轮失败，暂未收到根因摘要，可查看本轮运行证据。')}
          </p>
        </div>
      </div>
      {!compact &&
        (visibleRows.length > 0 ? (
          <div>
            <ul
              aria-label="本轮失败用例与门禁摘要"
              className="divide-y divide-border @3xl:hidden"
            >
              {visibleRows.map((row) => (
                <li key={row.key} className={verificationSectionPadding}>
                  <p className="flex items-baseline gap-2 text-xs font-medium wrap-anywhere">
                    <span className="shrink-0 text-muted-foreground">
                      {row.kind}
                    </span>
                    {row.name}
                  </p>
                  {row.context && (
                    <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">
                      {row.context}
                    </p>
                  )}
                  <p className="mt-2 text-xs leading-5 wrap-anywhere">
                    {row.summary}
                  </p>
                </li>
              ))}
            </ul>
            <table className="hidden w-full table-fixed text-left text-xs @3xl:table">
              <caption className="sr-only">本轮失败 Case 与门禁摘要</caption>
              <thead className="bg-muted/45 text-muted-foreground">
                <tr>
                  <th scope="col" className="w-20 px-5 py-2.5 font-medium">
                    类型
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    失败项
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    场景
                  </th>
                  <th scope="col" className="w-[42%] px-5 py-2.5 font-medium">
                    简要原因
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleRows.map((row) => (
                  <tr key={row.key} className="align-top">
                    <td className="px-5 py-3">
                      <span
                        className={cn(
                          'inline-flex rounded-md px-2 py-0.5 font-medium',
                          row.kind === 'Case'
                            ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
                        )}
                      >
                        {row.kind}
                      </span>
                    </td>
                    <th
                      scope="row"
                      className="max-w-72 px-3 py-3 font-medium wrap-anywhere"
                    >
                      {row.name}
                    </th>
                    <td className="max-w-72 px-3 py-3 text-muted-foreground wrap-anywhere">
                      {row.context || '—'}
                    </td>
                    <td className="px-5 py-3 leading-5 wrap-anywhere">
                      {row.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hiddenCount > 0 && (
              <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
                这里先展示前 8 项，另有 {hiddenCount}{' '}
                项失败记录。完整结果见下方「测试用例」和「验收与证据」。
              </p>
            )}
          </div>
        ) : (
          <p className="px-5 py-4 text-xs text-muted-foreground">
            执行节点未回传逐项失败明细，请继续查看门禁判定、日志和 Agent 会话。
          </p>
        ))}
    </section>
  );
}

function VerificationFailureDetail({
  run,
  protocol,
  onShowFailures,
  children,
}: {
  run: VerificationRunRecord;
  protocol?: VerificationProtocol;
  onShowFailures: () => void;
  children: ReactNode;
}) {
  const title = useId();
  const { caseRows } = failureSummaryRows(run, protocol);
  const conclusion = compactText(
    run.triageJson?.root_cause || run.triageReport,
    520,
  );
  const fallback = /^Failed oracle checks:/i.test(run.errorMessage || '')
    ? '验收门禁未通过，具体结果见下方门禁判定。'
    : compactText(run.errorMessage, 360);
  return (
    <section
      aria-labelledby={title}
      className="min-w-0 overflow-hidden rounded-xl border border-destructive/25 bg-card"
    >
      <div className="bg-destructive/5 px-4 py-4 @lg:px-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="grid size-7 place-items-center rounded-full bg-destructive/10 text-destructive">
            <CircleAlert className="size-4" />
          </span>
          <h2 id={title} className="text-sm font-semibold">
            本轮需要关注的问题
          </h2>
          {caseRows.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={onShowFailures}
            >
              定位失败 Case · {caseRows.length}
            </Button>
          )}
        </div>
        <p className="mt-3 text-sm leading-6 wrap-anywhere">
          {conclusion ||
            (run.triageStatus === 'running'
              ? 'AI 正在结合本轮日志与失败用例排查原因。'
              : fallback || '尚未回传根因结论，可查看本轮门禁与执行证据。')}
        </p>
        {caseRows.length > 0 && (
          <ul aria-label="失败 Case 摘要" className="mt-3 space-y-2">
            {caseRows.slice(0, 3).map((row) => (
              <li
                key={row.key}
                className="grid gap-x-4 gap-y-1 text-xs @3xl:grid-cols-[minmax(140px,1fr)_minmax(0,2fr)]"
              >
                <span className="font-medium wrap-anywhere">
                  {row.name}
                  {row.context && (
                    <small className="ml-2 font-normal text-muted-foreground">
                      {row.context}
                    </small>
                  )}
                </span>
                <span
                  className="line-clamp-2 text-muted-foreground wrap-anywhere"
                  title={row.summary}
                >
                  {row.summary}
                </span>
              </li>
            ))}
            {caseRows.length > 3 && (
              <li className="text-xs text-muted-foreground">
                另有 {caseRows.length - 3} 条失败记录，可通过上方入口查看。
              </li>
            )}
          </ul>
        )}
      </div>
      <details className="group/triage border-t border-destructive/15">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-xs text-muted-foreground hover:bg-muted @lg:px-5 [&::-webkit-details-marker]:hidden">
          <Stethoscope className="size-3.5" />
          AI 排障依据与日志
          <ChevronDown className="ml-auto size-4 transition-transform group-open/triage:rotate-180" />
        </summary>
        <div className="px-4 pb-4 @lg:px-5">{children}</div>
      </details>
    </section>
  );
}

export function VerificationRunDetail({
  run,
  busy,
  onBack,
  onOpenSession,
  onStop,
  onTriage,
}: {
  run: VerificationRunRecord;
  busy: boolean;
  onBack: () => void;
  onOpenSession: (id: string) => void;
  onStop: () => void;
  onTriage: () => void;
}) {
  const workbench = useRef<VerificationWorkbenchHandle>(null);
  const coverageDetailsRef = useRef<HTMLDetailsElement>(null);
  const events = run.chaosJson?.events ?? [];
  const active = isVerificationActive(run);
  const generic = run.executionJson?.test_protocol !== undefined;
  const protocol = generic
    ? parseVerificationProtocol(run.executionJson.test_protocol).value
    : undefined;
  const deployment = run.executionJson?.deployment;
  const plan = generic ? undefined : run.executionJson?.verification_plan;
  const coverage = run.executionJson?.autonomous_coverage;
  const preparation = run.executionJson?.preparation;
  const testAssets = run.executionJson?.test_assets;
  const relatedChanges = verificationChangeGroups(run.executionJson ?? {});

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 self-start text-muted-foreground"
        onClick={onBack}
      >
        <ArrowLeft /> 返回运行记录
      </Button>
      <header className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">运行详情</h1>
            <div className="mt-2">
              <VerificationRunMeta run={run} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {active && (
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={onStop}
              >
                <Square />
                停止运行
              </Button>
            )}
            <VerificationSessionButton
              sessionId={run.sessionId}
              onOpenSession={onOpenSession}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <VerificationCommitRange run={run} />
          {run.status === 'passed' && (
            <span>
              {run.advanceCursor ? '本轮已推进游标' : '本轮未推进游标'}
            </span>
          )}
          {active && <span>等待执行节点回传报告</span>}
        </div>
        {run.errorMessage && run.status !== 'failed' && (
          <p className="text-sm text-destructive wrap-anywhere">
            {run.errorMessage}
          </p>
        )}
      </header>
      {run.status === 'failed' && (
        <VerificationFailureDetail
          run={run}
          protocol={protocol}
          onShowFailures={() => workbench.current?.showFailures()}
        >
          <VerificationTriage run={run} busy={busy} onTriage={onTriage} />
        </VerificationFailureDetail>
      )}
      {!active && <VerificationGateChecks run={run} />}
      {run.stage !== 'monitor' && (protocol || !generic) && (
        <VerificationDetailWorkbench
          key={run.id}
          run={run}
          protocol={protocol}
          onOpenSession={onOpenSession}
          commandRef={workbench}
        />
      )}
      {relatedChanges.created.length > 0 && (
        <VerificationSection
          title={`本轮创建的 MR / PR · ${relatedChanges.created.length}`}
          description="本轮经授权创建的代码修复、补测或验证框架变更。"
        >
          <VerificationChangeList changes={relatedChanges.created} />
        </VerificationSection>
      )}
      <div hidden={active} className="flex flex-col gap-4">
        {run.stage !== 'monitor' && generic && (
          <Foldout title="完整应验矩阵与覆盖证据">
            <VerificationProtocolResults
              key={run.id}
              onShowCoverage={() => {
                if (coverageDetailsRef.current) {
                  coverageDetailsRef.current.open = true;
                  coverageDetailsRef.current.querySelector('summary')?.focus();
                }
              }}
              value={run.executionJson.test_protocol}
            />
          </Foldout>
        )}
        {!active &&
          run.status !== 'failed' &&
          ((run.triageStatus && run.triageStatus !== 'none') ||
            run.triageReport ||
            Object.keys(run.triageJson ?? {}).length > 0 ||
            run.sessionId) && (
            <Foldout title="AI 复核与恢复分析">
              <VerificationTriage run={run} busy={busy} onTriage={onTriage} />
            </Foldout>
          )}
        <Foldout title="覆盖与建议" detailsRef={coverageDetailsRef}>
          {generic && (
            <VerificationProtocolCoverage
              value={run.executionJson.test_protocol}
            />
          )}
          {!!preparation?.status && (
            <VerificationSection
              title={active ? '自动补测进行中' : '测试准备结果'}
              description={preparation.error || '正在检查变更覆盖与测试资产'}
            >
              <div className="space-y-2 text-sm">
                {preparation.gaps?.map((gap, index) => (
                  <div key={index} className="rounded-md border px-3 py-2">
                    <p>{gap.behavior || '待补充测试的行为'}</p>
                    {!!gap.changed_files?.length && (
                      <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                        {gap.changed_files.join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
                <p className="text-muted-foreground">
                  补测须完成有效性检查、编译与本轮实测；尚未完成的覆盖不计为通过。
                </p>
              </div>
            </VerificationSection>
          )}
          {!!testAssets?.status && (
            <VerificationSection
              title="补测资产沉淀"
              description={
                testAssets.status === 'submitted'
                  ? '已提交 MR，等待人工审查合入'
                  : testAssets.status === 'retained'
                    ? '已保存测试源码与执行证据，当前不自动提 MR'
                    : '测试源码与执行证据待保存'
              }
            >
              <div className="space-y-2 text-sm">
                {testAssets.generated_cases?.map((item) => (
                  <p key={item.id}>
                    <span className="font-mono">{item.id}</span>
                    {item.purpose && ` · ${item.purpose}`}
                  </p>
                ))}
                {testAssets.commit && (
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    {testAssets.commit}
                  </p>
                )}
                {testAssets.artifact_name && (
                  <p className="text-xs text-muted-foreground wrap-anywhere">
                    证据包：{testAssets.artifact_name}
                    {testAssets.sha256 && (
                      <span title={testAssets.sha256}>
                        {' · '}SHA256：
                        <code>{testAssets.sha256.slice(0, 12)}</code>
                      </span>
                    )}
                  </p>
                )}
                {testAssets.mr_url &&
                  testAssets.mr_url.startsWith('https://') && (
                    <a
                      href={testAssets.mr_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      查看补测 MR <ArrowUpRight className="size-3.5" />
                    </a>
                  )}
                {testAssets.error && (
                  <p className="text-destructive">{testAssets.error}</p>
                )}
              </div>
            </VerificationSection>
          )}
          {plan && (
            <VerificationSection
              title="变更分析与补测"
              description={
                coverage?.status === 'pass'
                  ? '已确认计划中的 Case 和操作实际执行并完成恢复。'
                  : '覆盖未验收完成；查看 Agent 会话获取分析过程。'
              }
            >
              <div className="space-y-4 p-4 @lg:p-5">
                <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span>{plan.coverage?.length ?? 0} 项行为分析</span>
                  <span>
                    · {plan.generated_cases?.length ?? 0} 个新增或增强 Case
                  </span>
                  <span>· {plan.actions?.length ?? 0} 项运维 / 故障操作</span>
                </div>
                {plan.coverage?.map((item, index) => (
                  <div
                    key={index}
                    className="min-w-0 rounded-lg border border-border p-3"
                  >
                    <div className="mb-1 text-xs font-medium">
                      {{
                        covered: '已有覆盖',
                        gap: '补齐缺口',
                        no_behavior_change: '无行为变化',
                      }[
                        item.disposition as
                          | 'covered'
                          | 'gap'
                          | 'no_behavior_change'
                      ] ?? item.disposition}
                    </div>
                    <p className="text-sm leading-relaxed">{item.behavior}</p>
                    <p className="mt-2 break-all font-mono text-xs text-muted-foreground">
                      {item.changed_files?.join(', ')}
                    </p>
                    {!!item.case_ids?.length && (
                      <p className="mt-1 break-all text-xs text-muted-foreground">
                        Case：{item.case_ids.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
                {plan.generated_cases?.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg bg-muted/50 p-3 text-xs"
                  >
                    <p className="break-all font-mono font-medium">{item.id}</p>
                    <p className="mt-1 leading-relaxed text-muted-foreground">
                      {item.purpose}
                    </p>
                    <p className="mt-1 break-all text-muted-foreground">
                      {item.expected_invariants?.join('；')}
                    </p>
                  </div>
                ))}
                {!!coverage?.errors?.length && (
                  <p className="text-xs leading-relaxed text-destructive">
                    {coverage.errors.join('；')}
                  </p>
                )}
              </div>
            </VerificationSection>
          )}
        </Foldout>
        <Foldout title="执行过程与运行证据">
          {relatedChanges.provenance.length > 0 && (
            <Foldout
              title={`版本来源与参考 · ${relatedChanges.provenance.length}`}
            >
              <p className="text-xs leading-6 text-muted-foreground">
                本轮使用版本的已有 MR / PR 来源与参考信息；状态为记录时快照。
              </p>
              <VerificationChangeList changes={relatedChanges.provenance} />
            </Foldout>
          )}
          {protocol?.windows?.length ? (
            <VerificationSection
              title="实验时间窗口"
              description="操作、恢复和观察的实际时长。"
            >
              <div className="p-5">
                <ProtocolWindows protocol={protocol} />
              </div>
            </VerificationSection>
          ) : null}
          {run.executionJson?.target_verification && (
            <VerificationSection
              title="目标版本核验"
              description="由执行工具检查运行中的进程版本。"
            >
              <div className="space-y-2 px-5 py-4 text-xs wrap-anywhere">
                <p>
                  检查状态：
                  {(
                    {
                      matched: '一致',
                      mismatch: '版本不匹配',
                      unavailable: '证据不足',
                      dry_run: 'Dry run 跳过运行版本核验',
                    } as Record<string, string>
                  )[run.executionJson.target_verification.status ?? ''] ??
                    '未知'}
                </p>
                <p className="text-muted-foreground">
                  目标提交：
                  <code>
                    {run.executionJson.target_verification.expected_commit ||
                      '—'}
                  </code>
                </p>
                <p className="text-muted-foreground">
                  运行提交：
                  <code>
                    {run.executionJson.target_verification.observed_commits?.join(
                      '、',
                    ) || '—'}
                  </code>
                </p>
              </div>
            </VerificationSection>
          )}
          {deployment?.status && (
            <VerificationSection
              title="环境部署"
              description="发布、升级和进程版本核验的执行记录。"
            >
              <div className="space-y-4 px-5 py-4 text-xs">
                <dl className="grid grid-cols-2 gap-4 @lg:grid-cols-4">
                  {[
                    [
                      '状态',
                      deployment.status === 'completed'
                        ? '已完成'
                        : deployment.status === 'error'
                          ? '部署失败'
                          : deployment.status,
                    ],
                    ['发布版本', deployment.version_id ?? '—'],
                    ['升级工单', deployment.worksheet_id ?? '—'],
                    ['升级范围', deployment.roles?.join(' / ') || '—'],
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="mt-1 font-medium wrap-anywhere">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
                {deployment.error && (
                  <p className="text-destructive wrap-anywhere">
                    {deployment.error}
                  </p>
                )}
                {deployment.failed_step && (
                  <details>
                    <summary className="cursor-pointer text-destructive">
                      失败步骤：{deployment.failed_step.name} ·{' '}
                      {deployment.failed_step.target}
                    </summary>
                    <pre className="mt-3 max-h-72 overflow-y-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap wrap-anywhere">
                      {deployment.failed_step.log || '执行工具未提供步骤日志。'}
                    </pre>
                  </details>
                )}
                <div className="flex flex-wrap gap-4">
                  {[
                    ['查看发布版本', deployment.build_url],
                    ['查看升级工单', deployment.worksheet_url],
                  ].map(([label, url]) =>
                    url && /^https?:\/\//.test(url) ? (
                      <a
                        key={label}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        {label} <ArrowUpRight className="size-3" />
                      </a>
                    ) : null,
                  )}
                </div>
                {!!deployment.events?.length && (
                  <details>
                    <summary className="cursor-pointer text-muted-foreground">
                      部署时间线 · {deployment.events.length} 条
                    </summary>
                    <ol className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                      {deployment.events.map((event, index) => (
                        <li
                          key={index}
                          className="flex flex-wrap gap-x-3 gap-y-1"
                        >
                          <time className="shrink-0 text-muted-foreground">
                            {formatTime(event.timestamp)}
                          </time>
                          <span className="min-w-0 wrap-anywhere">
                            {event.message}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </div>
            </VerificationSection>
          )}
          {!!run.executionJson?.persistent_observation && (
            <PersistentObservation
              value={run.executionJson.persistent_observation}
            />
          )}
          {!!run.executionJson?.driver_runtimes?.length && (
            <VerificationSection
              title="SDK 执行环境"
              description="实际加载路径与库文件哈希，便于核对 SDK 矩阵。"
            >
              <div className="divide-y divide-border">
                {run.executionJson.driver_runtimes.map((driver) => (
                  <div
                    key={`${driver.driver}-${driver.sdk}`}
                    className="space-y-1 px-5 py-3 text-xs wrap-anywhere"
                  >
                    <p className="font-medium">
                      {driver.driver} · {driver.sdk} · {driver.scm_version}
                    </p>
                    <p className="text-muted-foreground">
                      库：<code>{driver.library}</code>
                    </p>
                    <p className="text-muted-foreground">
                      SHA256：<code>{driver.sha256}</code>
                    </p>
                  </div>
                ))}
              </div>
            </VerificationSection>
          )}
          {run.stage !== 'monitor' &&
            (protocol || (!generic && run.totalCases > 0)) && (
              <Foldout title="性能与诊断">
                {protocol ? (
                  <ProtocolMetrics protocol={protocol} />
                ) : (
                  <LegacyDiagnostics run={run} />
                )}
              </Foldout>
            )}
          {!!events.length && (
            <Foldout title={`故障演练时间线 · ${events.length} 条事件`}>
              <ol className="divide-y divide-border">
                {events.map((event, index) => (
                  <li
                    key={index}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                  >
                    <span className="font-mono wrap-anywhere">
                      #{event.round ?? index + 1} · {event.fault}
                      {event.target_ip &&
                        ` · ${event.target_ip}${event.target_port ? ` · ${event.target_port}` : ''}`}
                    </span>
                    <span className="text-muted-foreground">
                      {event.status} · {formatTime(event.timestamp ?? null)}
                    </span>
                  </li>
                ))}
              </ol>
            </Foldout>
          )}
          {(run.logTail || run.agentSummary || run.artifactsDir) && (
            <Foldout title="运行日志与产物">
              {run.artifactsDir && (
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  执行节点产物目录：<code>{run.artifactsDir}</code>
                </p>
              )}
              {run.agentSummary && <ReportText>{run.agentSummary}</ReportText>}
              {run.logTail && <ReportText>{run.logTail}</ReportText>}
            </Foldout>
          )}
        </Foldout>
      </div>
    </div>
  );
}

function VerificationChangeList({
  changes,
}: {
  changes: RelatedVerificationChange[];
}) {
  return (
    <div className="divide-y divide-border">
      {changes.map((change) => (
        <div key={change.url} className="space-y-2 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md bg-muted px-2 py-1 font-medium">
              {change.label}
            </span>
            <span className="text-muted-foreground">
              {change.relationLabel}
            </span>
            {change.status && (
              <span className="text-muted-foreground">
                记录时状态：
                {(
                  {
                    open: '待合入',
                    merged: '已合入',
                    closed: '已关闭',
                    submitted: '已提交',
                  } as Record<string, string>
                )[change.status] ?? change.status}
              </span>
            )}
            {change.source === 'verified_backfill' && (
              <span className="text-muted-foreground">经核对补录</span>
            )}
          </div>
          <a
            href={change.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-start gap-2 text-sm font-medium text-primary hover:underline"
          >
            <span className="wrap-anywhere">
              {change.requestLabel} · {change.title || '查看关联变更'}
            </span>
            <ArrowUpRight className="mt-0.5 size-4 shrink-0" />
          </a>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {change.repository && <span>{change.repository}</span>}
            {change.commit && (
              <span title={change.commit}>
                {change.relation === 'validated' ? '验证提交' : '关联提交'}：
                <code>{change.commit.slice(0, 12)}</code>
              </span>
            )}
            {change.branch && (
              <span className="wrap-anywhere">分支：{change.branch}</span>
            )}
          </div>
          {change.note && (
            <p className="text-xs leading-6 text-muted-foreground wrap-anywhere">
              {change.note}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function VerificationGateChecks({ run }: { run: VerificationRunRecord }) {
  const checks = run.verdictJson?.checks ?? [];
  const status = (check: (typeof checks)[number]) =>
    check.status === 'skip'
      ? '未验证'
      : check.status === 'observe' || check.blocking === false
        ? '仅观测'
        : check.status === 'pass' || check.status === 'passed'
          ? '通过'
          : ['fail', 'failed', 'error'].includes(check.status)
            ? '失败'
            : '未验证';
  const failed = checks.filter((check) => status(check) === '失败');
  const failedNames = [...new Set(run.verdictJson?.failed_checks ?? [])];
  const missingFailures = failedNames.filter(
    (name) => !checks.some((check) => check.name === name),
  );
  const failedCount = failed.length + missingFailures.length;
  if (!checks.length && !failedNames.length) return null;
  const preview = (value: unknown) =>
    value == null
      ? '未采集'
      : Array.isArray(value)
        ? `列表 · ${value.length} 项`
        : typeof value === 'object'
          ? `对象 · ${Object.keys(value).length} 个字段`
          : typeof value === 'string'
            ? value
            : JSON.stringify(value);
  return (
    <section
      aria-label="门禁判定"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center gap-2 px-5 pt-4 pb-3">
        <ShieldCheck className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">门禁判定</h2>
        <span className="ml-auto text-xs text-muted-foreground">
          {checks.filter((check) => status(check) === '通过').length} 项通过
          {failedCount > 0 && ` · ${failedCount} 项失败`}
          {checks.some((check) => status(check) === '仅观测') &&
            ` · ${checks.filter((check) => status(check) === '仅观测').length} 项仅观测`}
          {checks.some((check) => status(check) === '未验证') &&
            ` · ${checks.filter((check) => status(check) === '未验证').length} 项未验证`}
        </span>
      </div>
      <div className="grid grid-cols-1 items-start gap-2 px-5 pb-4 @3xl:grid-cols-2">
        {checks.map((check, index) => (
          <details
            key={`${check.name}-${index}`}
            className={cn(
              'group/check overflow-hidden rounded-lg border border-border',
              status(check) === '失败' && 'border-destructive/20',
            )}
          >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-5 py-3 text-xs hover:bg-muted/20 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 font-medium wrap-anywhere">
                {check.name}
              </span>

              <VerificationBadge
                tone={
                  status(check) === '失败'
                    ? 'failure'
                    : status(check) === '通过'
                      ? 'success'
                      : 'neutral'
                }
              >
                {status(check)}
              </VerificationBadge>
              <ChevronDown className="size-3.5 text-muted-foreground transition-transform group-open/check:rotate-180" />
            </summary>
            <div className="space-y-2 border-t border-border bg-muted/20 px-4 py-3 text-xs leading-6">
              <p className="wrap-anywhere">实际结果：{preview(check.actual)}</p>
              {check.expected != null && (
                <p className="wrap-anywhere">
                  判定依据：{String(check.expected)}
                </p>
              )}
              {check.detail && (
                <p className="text-muted-foreground wrap-anywhere">
                  {check.detail}
                </p>
              )}
              {check.actual != null && typeof check.actual === 'object' && (
                <ReportText>{JSON.stringify(check.actual, null, 2)}</ReportText>
              )}
            </div>
          </details>
        ))}
        {missingFailures.map((name) => (
          <div
            key={name}
            className="flex items-center justify-between gap-3 rounded-lg border border-destructive/20 px-5 py-3 text-xs"
          >
            <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
            <VerificationBadge tone="failure">失败</VerificationBadge>
          </div>
        ))}
      </div>
    </section>
  );
}

function ReportText({ children }: { children: string }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
      {children}
    </pre>
  );
}

function Foldout({
  title,
  children,
  detailsRef,
}: {
  title: string;
  children: ReactNode;
  detailsRef?: Ref<HTMLDetailsElement>;
}) {
  return (
    <details
      ref={detailsRef}
      className="group rounded-xl border border-border bg-card"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-5 py-4 text-sm font-medium hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        <FileText className="size-4 text-muted-foreground" />
        {title}
        <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border px-5 py-4">
        {children}
      </div>
    </details>
  );
}
