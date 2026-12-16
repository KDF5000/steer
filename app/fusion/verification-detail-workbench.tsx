'use client';

import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
  type Ref,
} from 'react';
import {
  ArrowUpRight,
  Check,
  Clock3,
  Copy,
  Download,
  FileText,
  ListChecks,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  steer,
  type ArtifactRecord,
  type VerificationRunRecord,
} from '@/lib/steer-client';
import { cn } from '@/lib/utils';
import {
  verificationExecutionCounts,
  verificationExecutions,
  type VerificationProtocol,
} from '@/lib/verification-contract';
import {
  detailCases,
  detailDuration,
  detailTime,
  detailTimeline,
  evidenceURL,
  type DetailCase,
  type DetailTimeline,
} from '@/lib/verification-detail';
import { VerificationFilters } from './verification-filters';

const label = (status: string) =>
  ({
    passed: '通过',
    failed: '失败',
    error: '执行错误',
    running: '运行中',
    skipped: '跳过',
    cancelled: '已停止',
    missing: '未回传',
    conflict: '记录冲突',
    unexpected: '计划外',
    incomplete: '未完成',
    recorded: '已记录',
  })[status] ?? status;
const problematic = (status: string) =>
  [
    'failed',
    'error',
    'missing',
    'conflict',
    'incomplete',
    'skipped',
    'unexpected',
  ].includes(status);
function ResultBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[11px]',
        status === 'passed'
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : ['failed', 'error', 'conflict'].includes(status)
            ? 'bg-destructive/10 text-destructive'
            : status === 'running'
              ? 'bg-primary/10 text-primary'
              : 'bg-muted text-muted-foreground',
      )}
    >
      <span className="size-1 rounded-full bg-current" />
      {label(status)}
    </span>
  );
}
function Timeline({
  entries,
  selected,
  onSelect,
  active,
}: {
  entries: DetailTimeline[];
  selected: string;
  onSelect: (entry: DetailTimeline) => void;
  active: boolean;
}) {
  const intervals = entries.filter(
    (r) => r.startedAt !== undefined && r.finishedAt !== undefined,
  );
  if (!intervals.length && !active) {
    return (
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="px-5 py-4">
          <h2 className="text-sm font-semibold">测试分类与结果</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            此历史记录未采集分类起止时间，按阶段与执行环境展示结果；单项耗时见下方
            Case 列表。
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 px-5 pb-5 @xl:grid-cols-2 @4xl:grid-cols-3">
          {entries
            .filter((row) => row.count > 0)
            .map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onSelect(row)}
                aria-pressed={selected === row.id}
                className={cn(
                  'flex items-start justify-between gap-3 rounded-lg border border-border p-3.5 text-left hover:bg-muted/40',
                  selected === row.id && 'border-primary/30 bg-primary/5',
                )}
              >
                <span className="min-w-0">
                  <span className="block text-xs font-medium break-words">
                    {row.label}
                  </span>
                  <span className="mt-2 block text-[11px] text-muted-foreground">
                    {row.count} 项检查 · 点击查看 Case
                  </span>
                </span>
                <ResultBadge status={row.status} />
              </button>
            ))}
          {!entries.some((row) => row.count > 0) && (
            <p className="text-xs text-muted-foreground">
              未回传分类执行明细，可继续查看本轮验收与证据。
            </p>
          )}
        </div>
      </section>
    );
  }
  const starts = intervals.map((r) => r.startedAt!);
  const ends = intervals.map((r) => r.finishedAt!);
  const min = starts.length ? Math.min(...starts) : 0;
  const max = ends.length ? Math.max(...ends) : 0;
  const span = max - min;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold">测试时间轴</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {intervals.length
              ? '同一时间标尺呈现各类测试的执行窗口，点击测试行筛选下方 Case。'
              : active
                ? '等待执行节点回传阶段时间，暂不推算进度。'
                : '此历史报告未记录分类起止时间，可继续查看各 Case 已回传的耗时。'}
          </p>
        </div>
        {span > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {detailTime(min)} → {detailTime(max)}
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[680px] px-5 pb-4">
          <div className="grid grid-cols-[230px_minmax(0,1fr)_145px] pb-2 text-[10px] text-muted-foreground">
            <span>测试类别 / 阶段</span>
            <div className="relative h-4">
              {span > 0 &&
                Array.from({ length: 5 }, (_, i) => (
                  <span
                    key={i}
                    className={cn(
                      'absolute whitespace-nowrap tabular-nums',
                      i === 4
                        ? '-translate-x-full'
                        : i > 0
                          ? '-translate-x-1/2'
                          : '',
                    )}
                    style={{ left: `${i * 25}%` }}
                  >
                    {detailTime(min + (span * i) / 4)}
                  </span>
                ))}
            </div>
            <span className="text-right">时间段 · 耗时 / 结果</span>
          </div>
          {entries.length === 0 ? (
            <p className="py-7 text-center text-xs text-muted-foreground">
              {active
                ? '测试正在准备或执行，尚未收到阶段记录。'
                : '未记录测试类别和执行时间。'}
            </p>
          ) : (
            entries.map((row) => {
              const known =
                row.startedAt !== undefined &&
                row.finishedAt !== undefined &&
                span > 0;
              return (
                <button
                  key={row.id}
                  type="button"
                  disabled={!row.stage}
                  onClick={() => onSelect(row)}
                  aria-pressed={selected === row.id}
                  className={cn(
                    'grid w-full grid-cols-[230px_minmax(0,1fr)_145px] items-center border-t border-border/60 py-2.5 text-left disabled:cursor-default',
                    row.stage && 'hover:bg-muted/40',
                    selected === row.id && 'bg-primary/5',
                  )}
                >
                  <span className="flex items-center gap-2 pr-3 text-xs">
                    <ListChecks className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 break-words">{row.label}</span>
                  </span>
                  <span className="relative h-7 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px)] bg-size-[25%_100%]">
                    {known ? (
                      <span
                        className={cn(
                          'absolute top-1.5 flex h-4 min-w-1 items-center justify-center overflow-hidden rounded text-[10px]',
                          row.status === 'failed'
                            ? 'bg-destructive/20 text-destructive'
                            : row.status === 'passed'
                              ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                              : row.count
                                ? 'bg-primary/20 text-primary'
                                : 'bg-muted text-muted-foreground',
                        )}
                        style={{
                          left: `${((row.startedAt! - min) / span) * 100}%`,
                          width: `${((row.finishedAt! - row.startedAt!) / span) * 100}%`,
                        }}
                      >
                        {row.count > 0 &&
                          `${row.count} 项 · ${label(row.status)}`}
                      </span>
                    ) : (
                      <span className="absolute inset-y-0 left-2 flex items-center text-[10px] text-muted-foreground">
                        起止时间未记录
                      </span>
                    )}
                  </span>
                  <span className="pl-3 text-right text-xs tabular-nums">
                    {detailDuration(row.seconds)}
                    <small className="mt-0.5 block text-[10px] text-muted-foreground">
                      {row.count
                        ? `${row.count} 项 · ${label(row.status)}`
                        : label(row.status)}
                    </small>
                  </span>
                </button>
              );
            })
          )}
          <p className="mt-3 border-t border-border pt-3 text-[11px] leading-5 text-muted-foreground">
            时间来自执行器记录，重叠表示并行，分类耗时不相加。
            {entries.some((r) => r.measured > 0 && r.measured < r.count) &&
              ' 部分类别仅回传部分 Case 时间，时间条仅覆盖已知记录。'}
            各测试机使用自身时钟，未回传时间的记录保留为“未记录”。
          </p>
        </div>
      </div>
    </section>
  );
}
function CaseEvidence({
  row,
  run,
}: {
  row: DetailCase;
  run: VerificationRunRecord;
}) {
  const ids = useMemo(
    () => [...new Set([run.taskId, run.triageTaskId].filter(Boolean))],
    [run.taskId, run.triageTaskId],
  );
  const key = ids.join(':');
  const [state, setState] = useState<{
    key: string;
    files: ArtifactRecord[];
    error: string;
  }>({ key: '', files: [], error: '' });
  const [copied, setCopied] = useState('');
  const [preview, setPreview] = useState<{
    name: string;
    text: string;
    error: string;
  } | null>(null);
  useEffect(() => {
    if (!ids.length) return;
    const controller = new AbortController();
    Promise.all(ids.map((id) => steer.taskArtifacts(id, controller.signal)))
      .then((groups) => {
        if (!controller.signal.aborted)
          setState({ key, files: groups.flat(), error: '' });
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setState({
            key,
            files: [],
            error: e instanceof Error ? e.message : '读取产物失败',
          });
      });
    return () => controller.abort();
  }, [ids, key]);
  const artifacts = state.key === key ? state.files : [];
  const fallback = (run.triageJson?.log_references ?? []).map((r, i) => ({
    id: `run-${i}`,
    label: r.label,
    locator: r.locator,
    host: r.host,
    artifact_name: r.artifact_name,
  }));
  const refs = row.references.length ? row.references : fallback;
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch {
      setCopied('复制失败，请手动选择路径复制。');
    }
  }
  async function read(artifact: ArtifactRecord) {
    setPreview({ name: artifact.name, text: '读取中…', error: '' });
    try {
      const content = await steer.artifactContent(artifact.id);
      setPreview({ name: artifact.name, text: content.content, error: '' });
    } catch (e) {
      setPreview({
        name: artifact.name,
        text: '',
        error: e instanceof Error ? e.message : '读取失败',
      });
    }
  }
  return (
    <div className="space-y-4">
      <p className="text-xs leading-6 text-muted-foreground">
        {row.references.length
          ? '以下为此执行实例关联的证据；共享日志需按执行 ID、Case 名称和时间检索。'
          : '此历史记录未关联 Case 专属证据。以下展示本轮共享日志与诊断包，不代表该 Case 的独立日志。'}
      </p>
      {refs.map((ref) => {
        const artifact = artifacts.find(
          (a) => a.name.split('/').pop() === ref.artifact_name,
        );
        const url = evidenceURL(ref.locator);
        return (
          <div key={ref.id} className="rounded-lg border border-border p-3">
            <p className="text-xs font-medium">
              {ref.label || ref.artifact_name || '执行证据'}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {ref.host || '执行位置未记录'}
            </p>
            {ref.locator && (
              <code className="mt-2 block whitespace-pre-wrap break-all rounded bg-muted/50 p-2 text-[11px]">
                {ref.locator}
              </code>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {url && (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary"
                >
                  打开日志 <ArrowUpRight className="size-3" />
                </a>
              )}
              {ref.locator && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void copy(
                      `${ref.host || ''}\n${ref.locator}\n执行 ID: ${row.result?.id || row.id}`,
                    )
                  }
                >
                  <Copy />
                  复制定位信息
                </Button>
              )}
              {artifact && (
                <>
                  <a
                    href={steer.artifactDownloadURL(artifact.id)}
                    className="inline-flex items-center gap-1 text-xs text-primary"
                  >
                    <Download className="size-3" />
                    下载证据
                  </a>
                  {/\.(log|txt|json|md)$/i.test(artifact.name) &&
                    artifact.size !== null &&
                    artifact.size <= 512 * 1024 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void read(artifact)}
                      >
                        查看内容
                      </Button>
                    )}
                </>
              )}
            </div>
          </div>
        );
      })}
      {!refs.length && (
        <p className="text-xs text-muted-foreground">
          未回传日志引用。
          {run.artifactsDir && (
            <>
              本轮产物目录：
              <code className="mt-2 block break-all">{run.artifactsDir}</code>
              <Button
                className="mt-2"
                variant="outline"
                size="sm"
                onClick={() => void copy(run.artifactsDir)}
              >
                复制目录
              </Button>
            </>
          )}
        </p>
      )}
      {ids.length > 0 && state.key !== key && (
        <p className="text-xs text-muted-foreground">正在读取可下载产物…</p>
      )}
      {state.key === key && state.error && (
        <p role="alert" className="text-xs text-destructive">
          {state.error}
        </p>
      )}
      <output className="block text-xs text-muted-foreground">
        {copied && (copied.startsWith('复制失败') ? copied : '已复制定位信息')}
      </output>
      {preview && (
        <div className="rounded-lg border border-border p-3">
          <p className="mb-2 text-xs font-medium">{preview.name}</p>
          {preview.error ? (
            <p role="alert" className="text-xs text-destructive">
              {preview.error}
            </p>
          ) : (
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-muted/60 p-3 text-[11px]">
              {preview.text}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
function CaseDrawer({
  row,
  run,
  protocol,
  onClose,
  onOpenSession,
}: {
  row: DetailCase | null;
  run: VerificationRunRecord;
  protocol?: VerificationProtocol;
  onClose: () => void;
  onOpenSession: (id: string) => void;
}) {
  const stage =
    protocol?.manifest.stages.find((s) => s.id === row?.stage)?.label ||
    row?.stage;
  return (
    <Sheet
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-[560px]">
        <SheetHeader>
          <SheetTitle className="pr-8 font-mono break-all">
            {row?.caseId || 'Case 详情'}
          </SheetTitle>
          <SheetDescription>{row?.title}</SheetDescription>
        </SheetHeader>
        {row && (
          <div className="space-y-5 px-5 pb-6">
            <ResultBadge status={row.status} />
            <dl className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <dt className="text-muted-foreground">执行阶段</dt>
                <dd className="mt-1">{stage}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">耗时（累计执行）</dt>
                <dd className="mt-1">{detailDuration(row.seconds)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">开始 / 结束</dt>
                <dd className="mt-1 tabular-nums">
                  {detailTime(row.startedAt)} → {detailTime(row.finishedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {row.dimensions.sdk || row.dimensions.rpc_target
                    ? 'SDK / 执行方式'
                    : '执行方式'}
                </dt>
                <dd className="mt-1">
                  {row.dimensions.sdk
                    ? `${row.dimensions.sdk} · ${row.sdkVersion || '版本未记录'}`
                    : row.dimensions.rpc_target
                      ? 'RPC 直连 · 不依赖 SDK'
                      : row.dimensions[
                          protocol?.manifest.matrix_dimension || ''
                        ] || '执行信息未记录'}
                </dd>
              </div>
              {Object.entries(row.dimensions)
                .filter(([id]) => id !== 'sdk')
                .map(([id, value]) => (
                  <div key={id}>
                    <dt className="text-muted-foreground">
                      {protocol?.manifest.dimensions.find((d) => d.id === id)
                        ?.label || id}
                    </dt>
                    <dd className="mt-1 break-all">{value || '未记录'}</dd>
                  </div>
                ))}
            </dl>
            {row.error && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3">
                <h3 className="text-xs font-semibold text-destructive">
                  本 Case 失败原因
                </h3>
                <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-6">
                  {row.error}
                </p>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  接口错误是执行事实；根因以本轮 AI 分析及日志证据为准。
                </p>
                {run.sessionId && (
                  <Button
                    className="mt-2"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      onOpenSession(run.triageSessionId || run.sessionId)
                    }
                  >
                    打开排查会话 <ArrowUpRight />
                  </Button>
                )}
              </div>
            )}
            <Tabs defaultValue="scenario">
              <TabsList variant="line" className="w-full justify-start">
                <TabsTrigger value="scenario">测试内容</TabsTrigger>
                <TabsTrigger value="execution">执行明细</TabsTrigger>
                <TabsTrigger value="logs">日志与证据</TabsTrigger>
              </TabsList>
              <TabsContent value="scenario" className="space-y-4 pt-3">
                <div>
                  <h3 className="text-xs font-semibold">选用依据与测试场景</h3>
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-muted-foreground">
                    {row.reason}
                  </p>
                </div>
                {row.operations.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold">本轮实际调用</h3>
                    <p className="mt-2 font-mono text-xs leading-6">
                      {row.operations.join(' → ')}
                    </p>
                  </div>
                )}
                {row.source && (
                  <div>
                    <h3 className="text-xs font-semibold">测试源码</h3>
                    <code className="mt-2 block break-all text-xs text-muted-foreground">
                      {row.source}
                    </code>
                  </div>
                )}
                {row.result?.evidence?.map((entry) => (
                  <div key={entry.window_id}>
                    <h3 className="text-xs font-semibold">
                      {protocol?.windows?.find((w) => w.id === entry.window_id)
                        ?.label || entry.window_id}
                    </h3>
                    {entry.groups.map((g, i) => (
                      <div
                        key={i}
                        className="mt-2 rounded border border-border p-2 text-xs"
                      >
                        <span>
                          {g.label} · {label(g.status)}
                        </span>
                        {g.checks.map((c, j) => (
                          <p key={j} className="mt-1 text-muted-foreground">
                            {c.label}：{c.actual ?? '未采集'}
                            {c.minimum !== undefined && ` / 最少 ${c.minimum}`}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                ))}
              </TabsContent>
              <TabsContent value="execution" className="space-y-3 pt-3">
                <p className="break-all font-mono text-xs text-muted-foreground">
                  执行 ID：{row.result?.id || row.id}
                </p>
                <p className="break-all text-xs text-muted-foreground">
                  测试资产：{protocol?.asset_revision || '未记录'}
                </p>
                <p className="break-all text-xs text-muted-foreground">
                  目标提交：{run.commitTo || '未记录'}
                </p>
                <dl className="grid grid-cols-2 gap-3">
                  {Object.entries(row.metrics).map(([id, value]) => (
                    <div key={id} className="rounded-lg bg-muted/40 p-3">
                      <dt className="text-[11px] text-muted-foreground">
                        {protocol?.manifest.metrics.find((m) => m.id === id)
                          ?.label || id}
                      </dt>
                      <dd className="mt-1 text-sm tabular-nums">
                        {value ?? '未采集'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </TabsContent>
              <TabsContent value="logs" className="pt-3">
                <CaseEvidence key={row.id} row={row} run={run} />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
export type VerificationWorkbenchHandle = { showFailures: () => void };

export function VerificationDetailWorkbench({
  run,
  protocol,
  onOpenSession,
  commandRef,
}: {
  run: VerificationRunRecord;
  protocol?: VerificationProtocol;
  onOpenSession: (id: string) => void;
  commandRef?: Ref<VerificationWorkbenchHandle>;
}) {
  const rows = useMemo(() => detailCases(run, protocol), [run, protocol]);
  const entries = useMemo(
    () => detailTimeline(rows, protocol),
    [rows, protocol],
  );
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState('');
  const [facets, setFacets] = useState<Record<string, string>>({});
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [selected, setSelected] = useState<DetailCase | null>(null);
  const [selectedTime, setSelectedTime] = useState('');
  const [limit, setLimit] = useState(50);
  useImperativeHandle(
    commandRef,
    () => ({
      showFailures() {
        setIssuesOnly(true);
        setSearch('');
        setStage('');
        setFacets({});
        setSelectedTime('');
        setLimit(50);
        document
          .getElementById('verification-detail-cases')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    }),
    [],
  );
  const active = ['running', 'queued'].includes(run.status);
  const counts = protocol
    ? verificationExecutionCounts(verificationExecutions(protocol))
    : undefined;
  const filtered = rows.filter(
    (r) =>
      (!stage || r.stage === stage) &&
      (!search ||
        `${r.caseId} ${r.title}`
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (!issuesOnly || problematic(r.status)) &&
      Object.entries(facets).every(([k, v]) => !v || r.dimensions[k] === v),
  );
  const dimensions =
    protocol?.manifest.dimensions ??
    [...new Set(rows.flatMap((r) => Object.keys(r.dimensions)))].map((id) => ({
      id,
      label: id,
    }));
  const stages =
    protocol?.manifest.stages ??
    [...new Set(rows.map((r) => r.stage))].map((id) => ({ id, label: id }));
  const elapsed =
    protocol?.metrics.elapsed_sec ?? run.executionJson?.elapsed_sec;
  const hasCaseTiming = rows.some(
    (row) => row.startedAt !== undefined || row.finishedAt !== undefined,
  );
  const failed = rows.filter((r) =>
    ['failed', 'error', 'conflict'].includes(r.status),
  ).length;
  const reset = (action: () => void) => {
    action();
    setLimit(50);
    setSelectedTime('');
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {run.status === 'passed' && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-5 py-4">
          <Check className="mt-0.5 size-4 text-emerald-700" />
          <div>
            <h2 className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              本轮通过
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              确定性验收已通过。
              {run.advanceCursor ? '验证游标已推进。' : '本轮未推进验证游标。'}
            </p>
          </div>
        </div>
      )}
      <dl className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
        {[
          {
            label: '测试执行耗时',
            value: detailDuration(elapsed),
            note: '执行器记录的实验耗时，与平台整轮耗时区分',
            icon: Clock3,
          },
          {
            label: '检查结果',
            value: counts
              ? protocol?.plan.expected_results !== undefined
                ? `${counts.passed} / ${counts.expected}`
                : `已回传 ${counts.received} 项`
              : `已回传 ${rows.length} 项`,
            note: failed
              ? `${failed} 项失败 / 执行错误`
              : active
                ? '最终结果等待完整报告'
                : '按实际执行实例统计',
            icon: ListChecks,
          },
          {
            label: '测试组成',
            value: `${new Set(rows.map((r) => r.stage)).size} 类 · ${new Set(rows.map((r) => r.caseId)).size} 个 Case`,
            note: '跨阶段与环境组合展开',
            icon: FileText,
          },
          {
            label: 'Core / ASAN',
            value:
              run.infraJson?.core_metrics_valid === true ||
              run.infraJson?.infra_metrics_valid === true
                ? `${run.coreDumps} / ${(run.infraJson?.asan_metrics_valid ?? run.infraJson?.infra_metrics_valid) === true ? run.asanErrors : '未验证'}`
                : '未验证',
            note: '以本轮基础设施采集证据为准',
            icon: ShieldCheck,
          },
        ].map(({ label: heading, value, note, icon: Icon }) => (
          <div
            key={heading}
            className="rounded-xl border border-border bg-card px-4 py-3.5"
          >
            <dt className="flex items-center gap-2 text-xs text-muted-foreground">
              <Icon className="size-3.5" />
              {heading}
            </dt>
            <dd className="mt-2 text-xl font-semibold tabular-nums">{value}</dd>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              {note}
            </p>
          </div>
        ))}
      </dl>
      <Timeline
        entries={entries}
        selected={selectedTime}
        active={active}
        onSelect={(entry) => {
          setStage(entry.stage || '');
          setFacets(entry.facet ? { [entry.facet.id]: entry.facet.value } : {});
          setSelectedTime(entry.id);
          setLimit(50);
        }}
      />
      {!active && (
        <section
          id="verification-detail-cases"
          className="overflow-hidden rounded-xl border border-border bg-card"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold">测试 Case</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                每行对应一个阶段与环境组合，点击查看测试内容和本轮证据。
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                reset(() => {
                  setIssuesOnly(true);
                  setSearch('');
                  setStage('');
                  setFacets({});
                })
              }
            >
              查看异常项 · {rows.filter((r) => problematic(r.status)).length}
            </Button>
          </div>
          <div className="px-5 pb-4">
            <VerificationFilters
              search={search}
              onSearch={(v) => reset(() => setSearch(v))}
              stage={stage}
              stages={stages
                .filter((s) => rows.some((r) => r.stage === s.id))
                .map((s) => ({ value: s.id, label: s.label }))}
              onStage={(v) => reset(() => setStage(v))}
              facets={dimensions.map((d) => ({
                id: d.id,
                label: d.label,
                value: facets[d.id] || '',
                options: [
                  ...new Set(
                    rows
                      .filter((r) => !stage || r.stage === stage)
                      .map((r) => r.dimensions[d.id])
                      .filter((v) => v !== undefined),
                  ),
                ]
                  .sort()
                  .map((v) => ({ value: v, label: v || '未记录' })),
              }))}
              onFacet={(id, v) =>
                reset(() => setFacets((old) => ({ ...old, [id]: v })))
              }
              onResetFacets={() => reset(() => setFacets({}))}
              issuesOnly={issuesOnly}
              issues={rows.filter((r) => problematic(r.status)).length}
              onIssuesOnly={(v) => reset(() => setIssuesOnly(v))}
            >
              <span className="text-xs text-muted-foreground">
                {filtered.length} 条记录
              </span>
            </VerificationFilters>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="border-y border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  {[
                    'Case / 测试场景',
                    '执行方式 / 版本',
                    '环境 / 测试机',
                    hasCaseTiming ? '时间段 / 耗时' : '执行耗时',
                    '结果',
                    '证据',
                  ].map((h) => (
                    <th key={h} scope="col" className="px-4 py-2.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.slice(0, limit).map((row) => (
                  <tr key={row.id} className="hover:bg-muted/30">
                    <td className="max-w-80 px-4 py-3.5">
                      <button
                        className="text-left font-mono font-medium break-all hover:text-primary"
                        onClick={() => setSelected(row)}
                      >
                        {row.caseId}
                      </button>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {row.title} ·{' '}
                        {stages.find((s) => s.id === row.stage)?.label ||
                          row.stage}
                      </p>
                      {row.error && (
                        <p
                          className="mt-1 line-clamp-2 text-[11px] text-destructive"
                          title={row.error}
                        >
                          {row.error}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <p>
                        {row.dimensions.sdk ||
                          (row.dimensions.rpc_target
                            ? 'RPC 直连'
                            : row.dimensions[
                                protocol?.manifest.matrix_dimension || ''
                              ] || '未记录')}
                      </p>
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                        {row.dimensions.sdk
                          ? row.sdkVersion || '版本未记录'
                          : row.dimensions.rpc_target
                            ? '不依赖 SDK'
                            : '—'}
                      </p>
                    </td>
                    <td className="max-w-56 px-4 py-3.5">
                      <p>
                        {dimensions
                          .filter(
                            (d) =>
                              !['sdk', 'driver'].includes(d.id) &&
                              row.dimensions[d.id] !== undefined,
                          )
                          .map((d) => row.dimensions[d.id])
                          .join(' · ') || '未记录'}
                      </p>
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                        {row.dimensions.driver ||
                          (row.dimensions.rpc_target
                            ? 'RPC 执行机未记录'
                            : '测试机未记录')}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      {hasCaseTiming && (
                        <p className="text-[11px] tabular-nums">
                          {row.startedAt !== undefined ||
                          row.finishedAt !== undefined
                            ? `${detailTime(row.startedAt)} – ${detailTime(row.finishedAt)}`
                            : '未采集起止时间'}
                        </p>
                      )}
                      <p
                        className={cn(
                          'text-[11px] tabular-nums',
                          hasCaseTiming && 'mt-1 text-muted-foreground',
                        )}
                      >
                        {row.seconds === undefined
                          ? '—'
                          : detailDuration(row.seconds)}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <ResultBadge status={row.status} />
                    </td>
                    <td className="px-4 py-3.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelected(row)}
                      >
                        详情 <ArrowUpRight />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && (
              <p className="py-10 text-center text-xs text-muted-foreground">
                没有符合筛选条件的 Case。
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-3 px-5 py-3 text-[11px] text-muted-foreground">
            <span>
              显示 {Math.min(limit, filtered.length)} / {filtered.length} 条 ·
              耗时为累计执行时间
            </span>
            {filtered.length > limit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setLimit((n) => n + 100)}
              >
                加载更多
              </Button>
            )}
          </div>
        </section>
      )}
      <CaseDrawer
        key={selected?.id || 'closed'}
        row={selected}
        run={run}
        protocol={protocol}
        onClose={() => setSelected(null)}
        onOpenSession={onOpenSession}
      />
    </div>
  );
}
