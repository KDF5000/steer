'use client';

import { VerificationMonitor } from './verification-monitor';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CircleAlert,
  Clock3,
  FlaskConical,
  GitBranch,
  GitCommitHorizontal,
  History,
  Layers,
  LoaderCircle,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  steer,
  type TriggerVerificationRunInput,
  type VerificationRunRecord,
  type VerificationSuiteInput,
  type VerificationSuiteRecord,
} from '@/lib/steer-client';
import {
  VerificationSettings,
  type VerificationResources,
} from './verification-settings';
import {
  isVerificationActive,
  VerificationEmpty,
  VerificationFailureOverview,
  VerificationHistory,
  VerificationLoadError,
  VerificationMetrics,
  VerificationRunDetail,
  VerificationRunMeta,
  VerificationSection,
  VerificationStatus,
} from './verification-results';

type Tab = 'adapter' | 'overview' | 'runs';
type Confirmation = 'delete' | 'unfreeze' | 'stop';
const verificationTabClass =
  'h-full rounded-none border-0 px-2 focus-visible:ring-inset focus-visible:-outline-offset-2 group-data-[orientation=horizontal]/tabs:after:bottom-0 @lg:px-4';
const phases = [
  {
    icon: Layers,
    title: '配置验证套件',
    description: '指定被测仓和验证资产，绑定执行节点上的 Agent。',
  },
  {
    icon: Play,
    title: '发起第一次运行',
    description: '先用 Dry run 检查接入，再运行 Stage 1 或常驻场景。',
  },
  {
    icon: History,
    title: '查看结果与证据',
    description: '在运行记录中查看门禁和用例结果，必要时进入 Agent 会话排查。',
  },
];

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function VerificationView({
  scope,
  onOpenSession,
}: {
  scope: string;
  onOpenSession: (sessionId: string) => void;
}) {
  const [suites, setSuites] = useState<VerificationSuiteRecord[] | null>(null);
  const [suiteError, setSuiteError] = useState('');
  const [resources, setResources] = useState<VerificationResources | null>(
    null,
  );
  const [resourcesError, setResourcesError] = useState('');
  const [resourcesRefresh, setResourcesRefresh] = useState(0);
  const [suiteId, setSuiteId] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [creating, setCreating] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  const [suiteRefresh, setSuiteRefresh] = useState(0);
  const main = useRef<HTMLElement>(null);
  const suite = suites?.find((item) => item.id === suiteId) ?? suites?.[0];

  useEffect(() => {
    const controller = new AbortController();
    void steer
      .bootstrap(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setResources({
          agents: data.agents ?? [],
          projects: data.projects ?? [],
          skills: data.skills ?? [],
        });
        setResourcesError('');
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResourcesError(message(error, '无法加载工作区资源。'));
      });
    return () => controller.abort();
  }, [scope, resourcesRefresh]);

  const fastPoll = suite?.status === 'running';
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function load() {
      if (running) return;
      running = true;
      try {
        const result = await steer.verificationSuites(controller.signal);
        if (controller.signal.aborted) return;
        setSuites(result.suites ?? []);
        setSuiteError('');
      } catch (error) {
        if (!controller.signal.aborted)
          setSuiteError(message(error, '无法加载验证套件。'));
      } finally {
        running = false;
      }
    }
    void load();
    const timer = window.setInterval(
      () => {
        if (!document.hidden) void load();
      },
      fastPoll ? 4000 : 30000,
    );
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [scope, suiteRefresh, fastPoll]);

  const upsertSuite = useCallback((next: VerificationSuiteRecord) => {
    setSuites((items) =>
      items?.some((item) => item.id === next.id)
        ? items.map((item) => (item.id === next.id ? next : item))
        : [next, ...(items ?? [])],
    );
    setSuiteRefresh((value) => value + 1);
  }, []);
  const retryResources = () => setResourcesRefresh((previous) => previous + 1);
  const refreshSuites = useCallback(
    () => setSuiteRefresh((previous) => previous + 1),
    [],
  );
  const moveTo = (next: Tab) => {
    setTab(next);
    main.current?.scrollTo(0, 0);
  };
  async function create(input: VerificationSuiteInput) {
    setCreatePending(true);
    try {
      const next = await steer.createVerificationSuite(input);
      upsertSuite(next);
      setSuiteId(next.id);
      setCreating(false);
      moveTo('overview');
    } finally {
      setCreatePending(false);
    }
  }

  return (
    <main
      ref={main}
      className="@container h-full min-h-0 min-w-0 flex-1 overflow-y-auto bg-muted/45 text-foreground"
    >
      <div className="sticky top-0 z-20 border-b border-border bg-background">
        <header className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-3 @xl:px-7">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
            <div className="flex shrink-0 items-center gap-3">
              <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
                <ShieldCheck className="size-4" />
              </span>
              <h1 className="text-sm font-semibold whitespace-nowrap">
                持续验证
              </h1>
            </div>
            {suite && (
              <Select
                items={suites?.map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
                value={suite.id}
                onValueChange={(id) => {
                  if (!id || id === suite.id) return;
                  setSuiteId(id);
                  moveTo('overview');
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="切换验证套件"
                  title={suite.name}
                  className="min-w-0 max-w-full gap-2 border-border bg-card text-xs font-medium hover:border-input @xl:max-w-72"
                >
                  <Layers
                    aria-hidden="true"
                    className="size-3.5 text-muted-foreground"
                  />
                  <SelectValue className="min-w-0">
                    <span className="truncate">{suite.name}</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  alignItemWithTrigger={false}
                  sideOffset={8}
                  className="w-72 max-w-[calc(100vw_-_1.5rem)]"
                >
                  <SelectGroup>
                    <SelectLabel className="flex items-center justify-between gap-2">
                      <span>验证套件</span>
                      <span className="tabular-nums">{suites?.length} 个</span>
                    </SelectLabel>
                    {suites?.map((item) => (
                      <SelectItem
                        key={item.id}
                        value={item.id}
                        label={item.name}
                        title={item.name}
                        className="text-xs"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {item.name}
                        </span>
                        <VerificationStatus status={item.status} />
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </div>
          <Button
            variant="outline"
            onClick={() => setCreating(true)}
            disabled={!suites}
          >
            <Plus /> 新建套件
          </Button>
        </header>
      </div>

      <div className="mx-auto max-w-[1240px] space-y-5 px-4 pt-5 pb-12 @xl:px-7 @xl:pt-7">
        {suiteError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/20 bg-card px-4 py-3 text-sm text-destructive"
          >
            <CircleAlert className="size-4" />
            {suiteError}
            <Button variant="outline" size="sm" onClick={refreshSuites}>
              重试
            </Button>
          </div>
        )}
        {suite ? (
          <SuiteWorkspace
            key={suite.id}
            suite={suite}
            tab={tab}
            onTabChange={moveTo}
            resources={resources}
            resourcesError={resourcesError}
            onRetryResources={retryResources}
            onSuiteUpdate={upsertSuite}
            onRefreshSuites={refreshSuites}
            onDelete={() => {
              setSuites(
                (items) => items?.filter((item) => item.id !== suite.id) ?? [],
              );
              setSuiteId('');
              refreshSuites();
              moveTo('overview');
            }}
            onOpenSession={onOpenSession}
          />
        ) : suites ? (
          <Welcome onCreate={() => setCreating(true)} />
        ) : (
          !suiteError && (
            <VerificationEmpty title="正在加载验证工作台">
              正在读取当前工作区的套件。
            </VerificationEmpty>
          )
        )}
      </div>

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!createPending) setCreating(open);
        }}
      >
        <DialogContent
          className="@container flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[650px]"
          showCloseButton={!createPending}
        >
          <div className="shrink-0 border-b border-border bg-primary/5 px-5 py-5 pr-12">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-primary">
              <Layers className="size-4" /> 套件接入
            </div>
            <DialogTitle className="text-xl font-semibold">
              新建验证套件
            </DialogTitle>
            <DialogDescription className="mt-2">
              配置验证目标、测试资产和执行
              Agent。创建后先手动试跑，不会自动启动定时任务。
            </DialogDescription>
          </div>
          <VerificationSettings
            resources={resources}
            resourcesError={resourcesError}
            onRetryResources={retryResources}
            onSave={create}
            onCancel={() => setCreating(false)}
          />
        </DialogContent>
      </Dialog>
    </main>
  );
}

function Welcome({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="space-y-4">
      <section className="relative isolate overflow-hidden rounded-2xl border border-primary/15 bg-card">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--steer-accent-soft),transparent_63%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 -z-10 hidden size-[26rem] rounded-full border border-primary/10 @xl:block"
        >
          <div className="absolute inset-10 rounded-full border border-primary/10" />
          <div className="absolute inset-20 rounded-full border border-primary/10" />
          <ShieldCheck className="absolute top-[45%] left-[38%] size-22 stroke-[0.85] text-primary/15" />
        </div>
        <div className="max-w-[42rem] px-6 py-8 @xl:px-9 @xl:py-11">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-primary/15 bg-background/80 px-3 py-1 text-xs font-medium text-primary">
            <FlaskConical className="size-3.5" /> 验证工作台
          </div>
          <h2 className="text-2xl leading-tight font-semibold tracking-tight @xl:text-3xl">
            把项目测试接入持续验证
          </h2>
          <p className="mt-3 max-w-lg text-sm leading-6 text-muted-foreground">
            用套件定义测什么、在哪执行。Steer 把任务交给执行节点上的 Agent，验证
            Skill 负责执行并回传可追溯的结果。
          </p>
          <Button size="lg" className="mt-6 px-4" onClick={onCreate}>
            创建第一个套件 <ArrowRight />
          </Button>
        </div>
      </section>
      <ol className="grid gap-3 @xl:grid-cols-3">
        {phases.map(({ icon: Icon, title, description }, index) => (
          <li
            key={title}
            className="rounded-xl border border-border bg-card p-5"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="grid size-8 place-items-center rounded-lg bg-primary/8 text-primary">
                <Icon className="size-4" />
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                0{index + 1}
              </span>
            </div>
            <h3 className="text-sm font-semibold">{title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function SuiteWorkspace({
  suite,
  tab,
  onTabChange,
  resources,
  resourcesError,
  onRetryResources,
  onSuiteUpdate,
  onRefreshSuites,
  onDelete,
  onOpenSession,
}: {
  suite: VerificationSuiteRecord;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  resources: VerificationResources | null;
  resourcesError: string;
  onRetryResources: () => void;
  onSuiteUpdate: (suite: VerificationSuiteRecord) => void;
  onRefreshSuites: () => void;
  onDelete: () => void;
  onOpenSession: (id: string) => void;
}) {
  const [runs, setRuns] = useState<VerificationRunRecord[] | null>(null);
  const [runError, setRunError] = useState('');
  const [actionError, setActionError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [runDialog, setRunDialog] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [pending, setPending] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const detailAnchor = useRef<HTMLDivElement>(null);
  const latest = runs?.find((run) => run.stage !== 'monitor');
  const selected = runs?.find((run) => run.id === selectedRunId);
  const fastPoll =
    suite.status === 'running' ||
    !!runs?.some(
      (run) => isVerificationActive(run) || run.triageStatus === 'running',
    );
  const suiteId = suite.id;
  const agent = resources?.agents.find((item) => item.id === suite.agentId);
  const agentName =
    agent?.name ??
    (suite.agentId
      ? resources
        ? '已绑定的 Agent 不可用'
        : '已绑定 Agent'
      : '尚未绑定');
  const blockReason =
    suite.status === 'frozen'
      ? '套件冻结中，请先检查失败原因。'
      : fastPoll &&
          (suite.status === 'running' ||
            (!!latest && isVerificationActive(latest)))
        ? '已有验证任务在运行。'
        : !suite.agentId || (resources && !agent)
          ? '请先在 Skill 适配中绑定可用 Agent。'
          : '';

  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function load() {
      if (running) return;
      running = true;
      try {
        const result = await steer.verificationRuns(
          suiteId,
          30,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setRuns(result.runs ?? []);
          setRunError('');
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setRunError(message(error, '无法读取运行记录。'));
      } finally {
        running = false;
      }
    }
    void load();
    const timer = window.setInterval(
      () => {
        if (!document.hidden) void load();
      },
      fastPoll ? 4000 : 30000,
    );
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [suiteId, refresh, fastPoll]);

  useEffect(() => {
    if (tab === 'runs' && selectedRunId) detailAnchor.current?.focus();
  }, [tab, selectedRunId]);

  function openRun(run: VerificationRunRecord) {
    setActionError('');
    setSelectedRunId(run.id);
    onTabChange('runs');
  }

  function updateRun(run: VerificationRunRecord) {
    setRuns((current) =>
      current?.some((item) => item.id === run.id)
        ? current.map((item) => (item.id === run.id ? run : item))
        : [run, ...(current ?? [])],
    );
    setRefresh((value) => value + 1);
  }

  async function startRun(input: TriggerVerificationRunInput) {
    const run = await steer.triggerVerificationRun(suiteId, input);
    updateRun(run);
    onRefreshSuites();
    setRunDialog(false);
    openRun(run);
  }

  async function confirmAction() {
    setPending(true);
    setActionError('');
    try {
      if (confirm === 'delete') {
        await steer.deleteVerificationSuite(suiteId);
        onDelete();
      } else if (confirm === 'unfreeze') {
        onSuiteUpdate(await steer.unfreezeVerificationSuite(suiteId));
      } else if (confirm === 'stop' && selected) {
        await steer.cancelVerificationRun(selected.id);
        setRefresh((value) => value + 1);
        onRefreshSuites();
      }
      setConfirm(null);
    } catch (error) {
      setActionError(message(error, '操作失败，请重试。'));
    } finally {
      setPending(false);
    }
  }

  async function triage(run: VerificationRunRecord) {
    setPending(true);
    setActionError('');
    try {
      updateRun(await steer.triageVerificationRun(run.id));
    } catch (error) {
      setActionError(message(error, '无法发起 AI 排障。'));
    } finally {
      setPending(false);
    }
  }

  const confirmation =
    confirm &&
    {
      delete: {
        title: '删除验证套件？',
        description: `「${suite.name}」及其运行记录将被删除，此操作无法撤销。`,
        action: '删除套件',
      },
      unfreeze: {
        title: '解除套件冻结？',
        description:
          '请先确认异常已处理。解冻会允许手动运行，并恢复已启用的定时任务。',
        action: '解除冻结',
      },
      stop: {
        title: '停止本次运行？',
        description:
          'Steer 将向执行节点发送取消请求。本次运行可能无法回传完整报告。',
        action: '停止运行',
      },
    }[confirm];

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 @xl:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 className="text-lg leading-tight font-semibold tracking-tight wrap-anywhere @xl:text-xl">
                {suite.name}
              </h2>
              <VerificationStatus status={suite.status} />
            </div>
            {suite.description && (
              <p className="mt-1.5 text-sm wrap-anywhere text-muted-foreground">
                {suite.description}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Bot className="size-3.5 shrink-0" />
                <span className="wrap-anywhere">{agentName}</span>
              </span>
              <span
                className="inline-flex min-w-0 items-center gap-1.5"
                title={suite.targetRepoUrl || undefined}
              >
                <GitBranch className="size-3.5 shrink-0" />
                <span className="font-mono wrap-anywhere">
                  {suite.targetBranch || 'main'}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock3 className="size-3.5" />
                {suite.enabled && suite.scheduleCron ? (
                  <code>{suite.scheduleCron} UTC</code>
                ) : (
                  '手动运行'
                )}
              </span>
            </div>
          </div>
          <Button
            size="lg"
            disabled={!!blockReason || pending}
            title={blockReason || undefined}
            onClick={() => setRunDialog(true)}
          >
            <Play /> 发起验证
          </Button>
        </div>
        {suite.status === 'frozen' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
            <span className="flex items-center gap-2">
              <CircleAlert className="size-4 shrink-0" />
              门禁要求冻结套件。检查失败原因并确认环境恢复后，再解除冻结。
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                setActionError('');
                setConfirm('unfreeze');
              }}
            >
              解除冻结
            </Button>
          </div>
        )}
      </div>

      <Tabs
        className="min-w-0 flex-col"
        value={tab}
        onValueChange={(value) => {
          setActionError('');
          onTabChange(value as Tab);
        }}
      >
        <div className="flex overflow-x-auto border-b border-border">
          <TabsList
            variant="line"
            aria-label="持续验证工作台"
            className="gap-0 p-0 group-data-[orientation=horizontal]/tabs:h-10"
          >
            <TabsTrigger value="adapter" className={verificationTabClass}>
              <Settings2 /> Skill 适配
            </TabsTrigger>
            <TabsTrigger value="overview" className={verificationTabClass}>
              <Activity /> 运行总览
            </TabsTrigger>
            <TabsTrigger value="runs" className={verificationTabClass}>
              <History /> 运行记录
            </TabsTrigger>
          </TabsList>
        </div>

        {actionError && !confirm && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-lg border border-destructive/20 bg-card px-4 py-3 text-xs wrap-anywhere text-destructive"
          >
            {actionError}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="关闭错误"
              onClick={() => setActionError('')}
            >
              <X />
            </Button>
          </div>
        )}

        <TabsContent value="adapter" keepMounted className="pt-2">
          <VerificationSettings
            key={settingsVersion}
            suite={suite}
            resources={resources}
            resourcesError={resourcesError}
            onRetryResources={onRetryResources}
            onSave={async (input) => {
              onSuiteUpdate(
                await steer.updateVerificationSuite(suiteId, input),
              );
            }}
            onDelete={() => {
              setActionError('');
              setConfirm('delete');
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 text-muted-foreground"
            onClick={() => setSettingsVersion((value) => value + 1)}
          >
            恢复已保存的配置
          </Button>
        </TabsContent>

        <TabsContent value="overview" className="flex flex-col gap-4 pt-2">
          {runError && (
            <VerificationLoadError
              error={runError}
              onRetry={() => setRefresh((value) => value + 1)}
            />
          )}
          {latest ? (
            <VerificationSection
              title="最近一次验证"
              description={<VerificationRunMeta run={latest} />}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {latest.sessionId && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenSession(latest.sessionId)}
                    >
                      <Bot /> Agent 会话
                    </Button>
                  )}
                  <Button size="sm" onClick={() => openRun(latest)}>
                    查看详情 <ArrowRight />
                  </Button>
                </div>
              }
            >
              <div className="flex flex-col gap-4 p-4 @lg:p-5">
                {latest.errorMessage && latest.status !== 'failed' && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2.5 text-xs leading-5 wrap-anywhere text-destructive">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" />
                    <span>{latest.errorMessage}</span>
                  </div>
                )}
                {!latest.errorMessage && isVerificationActive(latest) && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                    等待执行节点回传报告；可进入详情查看实时阶段和用例进度。
                  </div>
                )}

                {latest.status === 'failed' && (
                  <VerificationFailureOverview
                    run={latest}
                    onShowFailures={() => openRun(latest)}
                    onShowTriage={() => openRun(latest)}
                  />
                )}

                <div className="rounded-xl border border-border bg-muted/25 p-3 @lg:p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold">执行指标与覆盖</h3>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        来自本轮回传的 verification
                        report，覆盖计数与门禁判定以协议为准。
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {latest.id}
                    </span>
                  </div>
                  <VerificationMetrics run={latest} embedded />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span
                      className="inline-flex items-center gap-1.5"
                      title="套件当前已验证游标；只有门禁通过且允许推进时才会更新"
                    >
                      <GitCommitHorizontal className="size-3.5 shrink-0" />
                      已验证提交
                      {suite.lastVerifiedCommit ? (
                        <code className="font-mono">
                          {suite.lastVerifiedCommit.slice(0, 12)}
                        </code>
                      ) : (
                        '暂无'
                      )}
                    </span>
                    {(latest.commitFrom || latest.commitTo) && (
                      <span
                        className="inline-flex items-center gap-1.5 font-mono"
                        title={`本轮验证范围：${latest.commitFrom || '—'} → ${latest.commitTo || '—'}`}
                      >
                        {latest.commitFrom.slice(0, 8) || '—'} →{' '}
                        {latest.commitTo.slice(0, 8) || '—'}
                      </span>
                    )}
                    {latest.advanceCursor && (
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        本轮已推进游标
                      </span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onTabChange('adapter')}
                  >
                    Skill 适配 <ArrowUpRight />
                  </Button>
                </div>
              </div>
            </VerificationSection>
          ) : runs && !runError ? (
            <VerificationSection
              title="首次验证"
              description="建议先试跑，确认 Agent 能找到验证资产并回传报告。"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/8 text-primary">
                    <FlaskConical className="size-4" />
                  </span>
                  <div>
                    <p className="text-sm font-medium">
                      从 Stage 1 的 Dry run 开始
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {blockReason || '检查通过后，再发起正式验证。'}
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!!blockReason}
                  onClick={() => setRunDialog(true)}
                >
                  配置试跑 <ArrowRight />
                </Button>
              </div>
            </VerificationSection>
          ) : (
            !runError && (
              <VerificationEmpty title="正在读取最近一次运行">
                验证结果和门禁指标会显示在这里。
              </VerificationEmpty>
            )
          )}

          <VerificationMonitor
            key={suite.id}
            suiteId={suite.id}
            enabled={
              (
                suite.profileJson?.long_running as
                  | { enabled?: boolean }
                  | undefined
              )?.enabled === true
            }
          />

          {!latest && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <GitCommitHorizontal className="size-3.5 shrink-0" />
                已验证提交：
                {suite.lastVerifiedCommit ? (
                  <code title={suite.lastVerifiedCommit}>
                    {suite.lastVerifiedCommit.slice(0, 12)}
                  </code>
                ) : (
                  '暂无'
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onTabChange('adapter')}
              >
                查看适配 <ArrowUpRight />
              </Button>
            </div>
          )}
        </TabsContent>

        <TabsContent value="runs" className="pt-2">
          {selected ? (
            <div ref={detailAnchor} tabIndex={-1} className="outline-none">
              <VerificationRunDetail
                key={selected.id}
                run={selected}
                busy={pending}
                onBack={() => {
                  setSelectedRunId('');
                  setActionError('');
                  onTabChange('runs');
                }}
                onOpenSession={onOpenSession}
                onStop={() => {
                  setActionError('');
                  setConfirm('stop');
                }}
                onTriage={() => void triage(selected)}
              />
            </div>
          ) : (
            <VerificationHistory
              runs={runs ?? []}
              loading={!runs && !runError}
              error={runError}
              onRetry={() => setRefresh((value) => value + 1)}
              onSelect={openRun}
            />
          )}
        </TabsContent>
      </Tabs>

      {runDialog && (
        <RunDialog
          agentName={agentName}
          onClose={() => setRunDialog(false)}
          onStart={startRun}
          blockReason={blockReason}
        />
      )}
      <Dialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirm(null);
        }}
      >
        {confirmation && (
          <DialogContent showCloseButton={!pending}>
            <DialogTitle className="pr-8">{confirmation.title}</DialogTitle>
            <DialogDescription>{confirmation.description}</DialogDescription>
            {actionError && (
              <p
                role="alert"
                className="text-xs wrap-anywhere text-destructive"
              >
                {actionError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setConfirm(null);
                  setActionError('');
                }}
              >
                取消
              </Button>
              <Button
                variant={confirm === 'unfreeze' ? 'default' : 'destructive'}
                disabled={pending}
                onClick={() => void confirmAction()}
              >
                {pending && <LoaderCircle className="animate-spin" />}
                {confirmation.action}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function RunDialog({
  agentName,
  onClose,
  onStart,
  blockReason,
}: {
  agentName: string;
  onClose: () => void;
  onStart: (input: TriggerVerificationRunInput) => Promise<void>;
  blockReason: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setPending(true);
    setError('');
    try {
      await onStart({ stage: 'auto' });
    } catch (failure) {
      setError(message(failure, '无法发起验证。'));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        className="@container flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[560px]"
        showCloseButton={!pending}
      >
        <div className="shrink-0 border-b border-border bg-primary/5 px-5 py-5 pr-12">
          <DialogTitle className="text-xl font-semibold">发起验证</DialogTitle>
          <DialogDescription className="mt-2">
            本次任务将派发给 {agentName}。
          </DialogDescription>
        </div>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!blockReason) void submit();
          }}
        >
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            <div className="rounded-lg border border-border bg-muted/40 px-4 py-4 text-sm leading-relaxed text-muted-foreground">
              Agent 将分析本次代码变更与现有测试覆盖，补充缺失的 Case，并按
              Skill 编排流量、升级、故障与恢复验证。
              <p className="mt-2">
                执行计划、补充的 Case 和验证结果会记录在本次运行中。
              </p>
            </div>
            {(error || blockReason) && (
              <p
                role="alert"
                className="text-xs wrap-anywhere text-destructive"
              >
                {error || blockReason}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-muted/45 px-5 py-3">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" disabled={pending || !!blockReason}>
              {pending ? <LoaderCircle className="animate-spin" /> : <Play />}
              开始验证
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
