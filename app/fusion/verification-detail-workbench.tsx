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
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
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
import { type VerificationProtocol } from '@/lib/verification-contract';
import {
  detailCases,
  detailCategories,
  detailPage,
  detailResultGroup,
  type DetailResultFilter,
  detailDuration,
  detailTime,
  detailTimeline,
  evidenceURL,
  type DetailCase,
  type DetailTimeline,
} from '@/lib/verification-detail';
import {
  VerificationBadge,
  VerificationSection,
  verificationSectionPadding,
} from './verification-ui';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
  const tone =
    status === 'passed'
      ? 'success'
      : ['failed', 'error', 'conflict'].includes(status)
        ? 'failure'
        : status === 'running'
          ? 'pending'
          : problematic(status)
            ? 'warning'
            : 'neutral';
  return (
    <VerificationBadge tone={tone} spinning={status === 'running'}>
      {label(status)}
    </VerificationBadge>
  );
}

function Timeline({ entries }: { entries: DetailTimeline[] }) {
  const intervals = entries.filter(
    (row) => row.startedAt !== undefined && row.finishedAt !== undefined,
  );
  const min = intervals.length
    ? Math.min(...intervals.map((row) => row.startedAt!))
    : 0;
  const max = intervals.length
    ? Math.max(...intervals.map((row) => row.finishedAt!))
    : 0;
  const span = max - min;
  return (
    <section aria-label="测试时间轴" className="border-b border-border">
      <h3 className="px-4 pt-1 text-xs font-semibold @lg:px-5">测试时间轴</h3>
      {!intervals.length ? (
        <p className="px-4 py-3 text-xs text-muted-foreground @lg:px-5">
          此记录未回传阶段起止时间；Case 累计执行耗时见下方明细。
        </p>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[680px] px-4 py-3 @lg:px-5">
            <div className="grid grid-cols-[180px_minmax(0,1fr)_175px] gap-3 pb-2 text-[10px] text-muted-foreground">
              <span>执行阶段 / 环境</span>
              <span className="flex justify-between">
                <span>{detailTime(min)}</span>
                <span>{detailTime(max)}</span>
              </span>
              <span className="text-right">时间段 · 耗时</span>
            </div>
            {entries.map((row) => {
              const known =
                row.startedAt !== undefined &&
                row.finishedAt !== undefined &&
                span > 0;
              return (
                <div
                  key={row.id}
                  className="grid grid-cols-[180px_minmax(0,1fr)_175px] items-center gap-3 border-t border-border/60 py-2 text-xs"
                >
                  <span className="wrap-anywhere">{row.label}</span>
                  <span className="relative h-5 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px)] bg-size-[25%_100%]">
                    {known ? (
                      <span
                        className="absolute top-1 h-3 min-w-1 rounded bg-primary/20"
                        style={{
                          left: `${((row.startedAt! - min) / span) * 100}%`,
                          width: `${((row.finishedAt! - row.startedAt!) / span) * 100}%`,
                        }}
                      />
                    ) : (
                      <span className="text-[10px] text-muted-foreground">
                        起止时间未记录
                      </span>
                    )}
                  </span>
                  <span className="text-right text-[10px] text-muted-foreground tabular-nums">
                    {detailTime(row.startedAt)}–{detailTime(row.finishedAt)}
                    <strong className="ml-2 font-medium text-foreground">
                      {detailDuration(row.seconds)}
                    </strong>
                  </span>
                </div>
              );
            })}
            <p className="mt-2 text-[11px] text-muted-foreground">
              时间来自各执行机；重叠表示并行，分类耗时不相加。
              {entries.some((r) => r.measured > 0 && r.measured < r.count) &&
                ' 部分类别仅覆盖已回传时间的记录。'}
            </p>
          </div>
        </div>
      )}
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
  const [resultFilter, setResultFilter] = useState<DetailResultFilter>('');
  const [selected, setSelected] = useState<DetailCase | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  useImperativeHandle(
    commandRef,
    () => ({
      showFailures() {
        setResultFilter('failed');
        setSearch('');
        setStage('');
        setFacets({});
        setPage(1);
        document
          .getElementById('verification-detail-cases')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    }),
    [],
  );
  const active = ['running', 'queued'].includes(run.status);
  const categories = useMemo(
    () => detailCategories(rows, protocol),
    [rows, protocol],
  );
  const filtered = rows.filter(
    (r) =>
      (!stage || r.stage === stage) &&
      (!search ||
        `${r.caseId} ${r.title}`
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (!resultFilter ||
        (resultFilter === 'issues'
          ? problematic(r.status)
          : detailResultGroup(r.status) === resultFilter)) &&
      Object.entries(facets).every(([k, v]) => !v || r.dimensions[k] === v),
  );
  const priority = (status: string) =>
    detailResultGroup(status) === 'failed' ? 2 : problematic(status) ? 1 : 0;
  const ranked = [...filtered].sort(
    (a, b) => priority(b.status) - priority(a.status),
  );
  const pagination = detailPage(ranked, page, pageSize);
  const dimensions =
    protocol?.manifest.dimensions ??
    [...new Set(rows.flatMap((r) => Object.keys(r.dimensions)))].map((id) => ({
      id,
      label: id,
    }));
  const stages = categories;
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
    setPage(1);
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!active && (
        <VerificationSection
          id="verification-detail-cases"
          title="测试执行"
          action={
            <span className="text-xs text-muted-foreground tabular-nums">
              {rows.length} 个 Case 实例 ·{' '}
              {rows.filter((r) => r.status === 'passed').length} 通过 ·{' '}
              <span className={failed ? 'text-destructive' : ''}>
                {failed} 失败
              </span>
              {rows.some((r) => detailResultGroup(r.status) === 'other') &&
                ` · ${rows.filter((r) => detailResultGroup(r.status) === 'other').length} 其他状态`}
            </span>
          }
        >
          <div
            className={cn(
              'grid grid-cols-1 gap-3 px-4 py-4 @lg:px-5',
              categories.length > 1 && '@xl:grid-cols-2',
              categories.length > 2 && '@5xl:grid-cols-3',
            )}
          >
            {categories.map((category) => (
              <div
                key={category.id}
                className={cn(
                  'min-w-0 rounded-lg border border-border bg-muted/40',
                  stage === category.id && 'border-primary/25 bg-primary/5',
                )}
              >
                <button
                  type="button"
                  aria-pressed={stage === category.id && !resultFilter}
                  aria-label={`${category.label}，全部 ${category.total} 个实例`}
                  className="flex w-full items-start justify-between gap-3 rounded-t-lg px-4 pt-3 pb-2 text-left hover:bg-muted"
                  onClick={() =>
                    reset(() => {
                      setStage(category.id);
                      setResultFilter('');
                      setSearch('');
                      setFacets({});
                    })
                  }
                >
                  <span className="min-w-0 text-sm font-medium wrap-anywhere">
                    {category.label}
                    <small className="mt-1 block text-xs font-normal text-muted-foreground">
                      按阶段与环境组合统计
                    </small>
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {category.total}
                    <small className="ml-1 text-[11px] font-normal text-muted-foreground">
                      Case
                    </small>
                  </span>
                </button>
                <div className="flex flex-wrap gap-1 px-3 pb-2">
                  {(
                    [
                      ['passed', '通过', category.passed],
                      ['failed', '失败', category.failed],
                      ['other', '其他状态', category.other],
                    ] as const
                  )
                    .filter(([id, , count]) => id !== 'other' || count > 0)
                    .map(([id, name, count]) => (
                      <Button
                        key={id}
                        variant="ghost"
                        size="xs"
                        disabled={!count}
                        aria-label={`${category.label}，${name} ${count} 个实例`}
                        aria-pressed={
                          stage === category.id && resultFilter === id
                        }
                        className={cn(
                          'gap-1.5 font-normal',
                          id === 'passed'
                            ? 'text-emerald-800 dark:text-emerald-300'
                            : id === 'failed'
                              ? 'text-destructive'
                              : 'text-muted-foreground',
                          stage === category.id &&
                            resultFilter === id &&
                            'bg-primary/10 ring-1 ring-primary/25',
                        )}
                        onClick={() =>
                          reset(() => {
                            setStage(category.id);
                            setResultFilter(id);
                            setSearch('');
                            setFacets({});
                          })
                        }
                      >
                        <span className="size-1.5 rounded-full bg-current opacity-70" />
                        {name}
                        <strong className="font-semibold tabular-nums">
                          {count}
                        </strong>
                      </Button>
                    ))}
                </div>
              </div>
            ))}
            {!categories.length && (
              <p className="text-xs text-muted-foreground">
                未回传逐 Case 记录，请查看门禁判定与运行证据。
              </p>
            )}
          </div>
          <Timeline entries={entries} />
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 @lg:px-5">
            <h3 className="text-xs font-semibold">Case 明细</h3>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                reset(() => {
                  setResultFilter('');
                  setSearch('');
                  setStage('');
                  setFacets({});
                })
              }
            >
              查看全部 Case
            </Button>
          </div>
          <div className={verificationSectionPadding}>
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
              resultFilter={resultFilter}
              onResultFilter={(value) => reset(() => setResultFilter(value))}
              issuesOnly={resultFilter === 'issues'}
              issues={rows.filter((r) => problematic(r.status)).length}
              onIssuesOnly={(v) =>
                reset(() => setResultFilter(v ? 'issues' : ''))
              }
            >
              <span className="text-xs text-muted-foreground">
                {filtered.length} 条记录
              </span>
            </VerificationFilters>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="border-y border-border bg-muted/40 text-xs text-muted-foreground">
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
                {pagination.rows.map((row) => (
                  <tr key={row.id} className="hover:bg-muted/30">
                    <td className="max-w-80 px-4 py-2.5">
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
                    <td className="px-4 py-2.5">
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
                    <td className="max-w-56 px-4 py-2.5">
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
                    <td className="whitespace-nowrap px-4 py-2.5">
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
                    <td className="px-4 py-2.5">
                      <ResultBadge status={row.status} />
                    </td>
                    <td className="px-4 py-2.5">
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
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-muted-foreground @lg:px-5">
            <output aria-live="polite">
              {pagination.start}–{pagination.end} / {filtered.length} 条
            </output>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span>每页</span>
              <Select
                items={[10, 20, 50].map((value) => ({
                  value: String(value),
                  label: String(value),
                }))}
                value={String(pageSize)}
                onValueChange={(value) => {
                  setPageSize(Number(value) || 10);
                  setPage(1);
                }}
              >
                <SelectTrigger size="sm" aria-label="每页条数">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[10, 20, 50].map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="上一页"
                disabled={pagination.current === 1}
                onClick={() => setPage(pagination.current - 1)}
              >
                <ChevronLeft />
              </Button>
              <span className="tabular-nums">
                第 {pagination.current} / {pagination.pages} 页
              </span>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="下一页"
                disabled={pagination.current === pagination.pages}
                onClick={() => setPage(pagination.current + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          {elapsed !== undefined && (
            <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground @lg:px-5">
              执行器耗时 {detailDuration(elapsed)} · Case 耗时为累计执行时间
            </p>
          )}
        </VerificationSection>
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
