'use client';
import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, LoaderCircle, RotateCcw } from 'lucide-react';
import { steer } from '@/lib/steer-client';
import {
  canRecoverPersistentCohort,
  persistentRecoveryActive,
  persistentRecoveryLabels,
  persistentTaskState,
  type PersistentTask,
  type VerificationMonitorRecoveryRecord,
} from '@/lib/verification-monitor-recovery';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  VerificationBadge,
  VerificationSection,
  verificationSectionPadding,
} from './verification-ui';

type Observation = {
  status?: string;
  observed_at?: number;
  window_start?: number;
  window_end?: number;
  continuous?: boolean;
  error?: string;
  controller?: string;
  after?: Observation;
  cohorts?: {
    id: string;
    label?: string;
    driver?: string;
    status?: string;
    started_at?: number;
    generation?: string;
    reason?: string;
    runtime?: Record<string, string>;
    incidents?: { resolved_at?: number }[];
    expected_cases?: string[];
    live?: { timestamp?: number; cases?: PersistentTask[] };
  }[];
  incidents?: {
    id: string;
    message: string;
    timestamp: number;
    resolved_at?: number;
  }[];
};
const date = (n?: number) =>
  n ? new Date(n * 1000).toLocaleString() : '未记录';

const statusLabels: Record<string, string> = {
  healthy: '健康',
  failed: '存在异常',
  unknown: '无法确认',
  starting: '启动中',
  running: '运行中',
  stopped: '已停止',
};

const statusTones = {
  healthy: 'success',
  failed: 'failure',
  starting: 'pending',
  running: 'pending',
  stopped: 'neutral',
} as const;

export function PersistentObservation({
  value,
  live = false,
  stale = false,
  recoveries = [],
  recovering = false,
  recoveryBlocked = false,
  onRecover,
  onOpenSession,
}: {
  value: unknown;
  live?: boolean;
  stale?: boolean;
  recoveries?: VerificationMonitorRecoveryRecord[];
  recovering?: boolean;
  recoveryBlocked?: boolean;
  onRecover?: (cohort: NonNullable<Observation['cohorts']>[number]) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  if (!value || typeof value !== 'object') return null;
  const window = value as Observation;
  const observation = window.after ?? window;
  const statusKey = window.window_start ? window.status : observation.status;
  const statusLabel = stale
    ? '心跳超时'
    : (statusLabels[statusKey ?? ''] ?? '未验证');
  const statusTone = stale
    ? 'warning'
    : (statusTones[statusKey as keyof typeof statusTones] ?? 'neutral');
  const cohorts = observation.cohorts ?? [];
  const instanceTasks = cohorts.map((cohort) => ({
    cohort,
    tasks: cohort.live?.cases?.length
      ? cohort.live.cases
      : (cohort.expected_cases ?? []).map<PersistentTask>((id) => ({
          id,
          case_id: id.split('@')[0],
          meta_mode: id.split('@')[1],
        })),
    stale:
      stale ||
      !!(
        (observation.observed_at ?? 0) &&
        cohort.live?.timestamp &&
        (observation.observed_at ?? 0) - cohort.live.timestamp > 30
      ),
  }));
  const taskCount = instanceTasks.reduce(
    (count, instance) => count + instance.tasks.length,
    0,
  );
  const taskKinds = new Set(
    instanceTasks.flatMap((instance) =>
      instance.tasks.map((task) => task.case_id || task.id),
    ),
  ).size;
  const incidents = [...(observation.incidents ?? [])].sort(
    (a, b) => b.timestamp - a.timestamp,
  );
  const pendingIncidents = incidents.filter(
    (incident) => !incident.resolved_at,
  );
  const activeRecovery = recoveries.find(persistentRecoveryActive);
  const events = [
    ...incidents.map((incident) => ({
      kind: 'incident' as const,
      at: incident.timestamp,
      incident,
    })),
    ...recoveries.map((recovery) => ({
      kind: 'recovery' as const,
      at: Date.parse(recovery.createdAt) / 1000 || 0,
      recovery,
    })),
  ].sort((a, b) => b.at - a.at);
  const sampleAt = window.window_start
    ? window.window_end
    : observation.observed_at;
  const recoverable = cohorts.filter((cohort) =>
    canRecoverPersistentCohort(cohort, stale, recovering || recoveryBlocked),
  );

  return (
    <VerificationSection
      title={live ? '跨轮次持续任务观察' : '长稳观察窗口'}
      description={
        live
          ? '跟踪常驻任务和控制节点心跳，独立于单轮验证判定。'
          : window.window_start
            ? `${date(window.window_start)} — ${date(window.window_end)} · 原进程连续性${window.continuous ? '已验证' : '未验证'}`
            : `最近采样 ${date(observation.observed_at)}`
      }
      action={
        <div className="flex items-center gap-2">
          <VerificationBadge tone={statusTone}>{statusLabel}</VerificationBadge>
          {live && onRecover && recoverable.length === 1 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onRecover(recoverable[0])}
            >
              <RotateCcw className="size-3.5" />
              恢复异常任务
            </Button>
          )}
        </div>
      }
    >
      <div className={verificationSectionPadding}>
        {live && (
          <div className="grid gap-3 @lg:grid-cols-3">
            {[
              { label: '最近采样', value: date(sampleAt) },
              {
                label: '常驻任务',
                value: `${taskKinds} 类 · ${taskCount} 项 · ${cohorts.length} 个执行实例`,
              },
              {
                label: '待处理事件',
                value: `${pendingIncidents.length} 条`,
              },
            ].map((item) => (
              <div
                key={item.label}
                className="min-w-0 rounded-lg bg-muted/40 px-3 py-3"
              >
                <p className="text-xs text-muted-foreground">{item.label}</p>
                <p
                  className="mt-1 wrap-anywhere text-xs font-medium tabular-nums"
                  title={item.value}
                >
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        )}

        {live && instanceTasks.length > 0 && (
          <div className="mt-4 grid items-start gap-3 @xl:grid-cols-2">
            {instanceTasks.map(({ cohort, tasks, stale: taskStale }) => (
              <div
                key={cohort.id}
                className="min-w-0 overflow-hidden rounded-lg border border-border"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 px-3 py-2.5">
                  <span className="text-xs font-medium">
                    {cohort.label || cohort.id}
                  </span>
                  <VerificationBadge
                    tone={
                      taskStale
                        ? 'warning'
                        : (statusTones[
                            cohort.status as keyof typeof statusTones
                          ] ?? 'neutral')
                    }
                  >
                    {taskStale
                      ? '心跳超时'
                      : (statusLabels[cohort.status ?? ''] ?? '无法确认')}
                  </VerificationBadge>
                </div>
                {tasks.length ? (
                  <ul className="divide-y divide-border">
                    {tasks.map((task, index) => {
                      const state = persistentTaskState(
                        task,
                        cohort.status,
                        taskStale,
                      );
                      const name =
                        task.title ||
                        task.case_id ||
                        task.id ||
                        '任务名称未记录';
                      const mode =
                        task.meta_mode === 'standalone'
                          ? '单机池'
                          : task.meta_mode === 'distributed'
                            ? '分布式池'
                            : task.meta_mode;
                      return (
                        <li
                          key={
                            task.id ||
                            `${task.case_id}:${task.meta_mode}:${index}`
                          }
                          className="flex items-center justify-between gap-3 px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p
                              className="text-xs font-medium wrap-anywhere"
                              title={task.case_id || task.id}
                            >
                              {name}
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {mode || '模式未记录'}
                              {typeof task.ops === 'number' &&
                                ` · ${task.ops.toLocaleString()} 次操作`}
                              {typeof task.failures === 'number' &&
                                task.failures > 0 &&
                                ` · ${task.failures} 次失败`}
                            </p>
                          </div>
                          <VerificationBadge
                            tone={
                              taskStale && state !== 'failed'
                                ? 'warning'
                                : (statusTones[
                                    state as keyof typeof statusTones
                                  ] ?? 'neutral')
                            }
                          >
                            {taskStale && state !== 'failed'
                              ? '心跳超时'
                              : (statusLabels[state] ?? '无法确认')}
                          </VerificationBadge>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-3 py-3 text-xs text-muted-foreground">
                    尚未收到任务明细，无法确认各任务状态。
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {live && recoveryBlocked && onRecover && (
          <p className="mt-3 text-xs text-muted-foreground">
            确认当前验证已结束后，可恢复常驻任务。
          </p>
        )}
        {live && activeRecovery && (
          <div
            className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"
            aria-live="polite"
          >
            <LoaderCircle className="size-3.5 animate-spin" />
            {persistentRecoveryLabels[activeRecovery.status]}
            <span>
              {cohorts.find((cohort) => cohort.id === activeRecovery.cohortId)
                ?.label || activeRecovery.cohortId}
            </span>
          </div>
        )}

        {window.error && (
          <p className="mt-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">
            {window.error}
          </p>
        )}

        {(cohorts.length > 0 || events.length > 0) && (
          <details className="group/history mt-4 rounded-lg border border-border bg-background/40">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-medium marker:hidden [&::-webkit-details-marker]:hidden">
              <span>
                任务实例与事件记录
                <span className="ml-2 font-normal text-muted-foreground">
                  {cohorts.length} 个实例 · {incidents.length} 条异常事件 ·{' '}
                  {recoveries.length} 次恢复
                </span>
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/history:rotate-180" />
            </summary>
            <div className="border-t border-border p-3">
              {cohorts.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full whitespace-nowrap text-left text-xs">
                    <thead>
                      <tr>
                        {[
                          '任务实例',
                          '状态',
                          '本代启动时间',
                          '进程代次',
                          ...(onRecover ? ['操作'] : []),
                        ].map((label) => (
                          <th
                            key={label}
                            className="p-2 font-medium text-muted-foreground"
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {cohorts.map((c) => (
                        <tr key={c.id} className="border-t border-border">
                          <td className="p-2">{c.label || c.id}</td>
                          <td className="p-2">
                            {statusLabels[c.status ?? ''] ?? '未知'}
                          </td>
                          <td className="p-2">{date(c.started_at)}</td>
                          <td className="p-2" title={c.generation}>
                            {c.generation?.slice(0, 12) || '未记录'}
                          </td>
                          {onRecover && (
                            <td className="p-2">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  !canRecoverPersistentCohort(
                                    c,
                                    stale,
                                    recovering || recoveryBlocked,
                                  )
                                }
                                onClick={() => onRecover(c)}
                              >
                                <RotateCcw className="size-3.5" />
                                恢复
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {events.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {events.map((event) => {
                    const recovery =
                      event.kind === 'recovery' ? event.recovery : undefined;
                    const incident =
                      event.kind === 'incident' ? event.incident : undefined;
                    const label = recovery
                      ? cohorts.find(
                          (cohort) => cohort.id === recovery.cohortId,
                        )?.label || recovery.cohortId
                      : incident?.message;
                    const state = recovery
                      ? persistentRecoveryLabels[recovery.status]
                      : incident?.resolved_at
                        ? '已处理'
                        : '待处理';
                    const tone = recovery
                      ? recovery.status === 'succeeded'
                        ? 'success'
                        : recovery.status === 'failed'
                          ? 'failure'
                          : 'pending'
                      : incident?.resolved_at
                        ? 'neutral'
                        : 'failure';
                    return (
                      <li key={`${event.kind}:${recovery?.id || incident?.id}`}>
                        <details className="group/event rounded-lg border border-border">
                          <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5 text-xs marker:hidden [&::-webkit-details-marker]:hidden">
                            <span className="shrink-0 font-medium">
                              {recovery ? 'Agent 恢复' : '异常事件'}
                            </span>
                            <VerificationBadge tone={tone}>
                              {state}
                            </VerificationBadge>
                            <span
                              className="min-w-0 flex-1 truncate text-muted-foreground"
                              title={label}
                            >
                              {label}
                            </span>
                            <time className="hidden shrink-0 text-muted-foreground @lg:block">
                              {date(event.at)}
                            </time>
                            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/event:rotate-180" />
                          </summary>
                          <div className="space-y-3 border-t border-border p-3 text-xs leading-5 wrap-anywhere">
                            <p className="text-muted-foreground">
                              {date(event.at)}
                            </p>
                            {recovery ? (
                              <>
                                <p className="text-muted-foreground">
                                  {label} · 旧代次{' '}
                                  {recovery.previousGeneration.slice(0, 12)}
                                  {recovery.reportJson?.new_generation &&
                                    ` → ${recovery.reportJson.new_generation.slice(0, 12)}`}
                                </p>
                                {recovery.reason && (
                                  <p>恢复说明：{recovery.reason}</p>
                                )}
                                {recovery.errorMessage && (
                                  <p className="whitespace-pre-wrap text-destructive">
                                    {recovery.errorMessage}
                                  </p>
                                )}
                                {recovery.summary && (
                                  <p className="whitespace-pre-wrap">
                                    {recovery.summary}
                                  </p>
                                )}
                                {recovery.sessionId && onOpenSession && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      onOpenSession(recovery.sessionId)
                                    }
                                  >
                                    查看 Agent 过程{' '}
                                    <ArrowRight className="size-3.5" />
                                  </Button>
                                )}
                              </>
                            ) : (
                              <p className="whitespace-pre-wrap">
                                {incident?.message}
                              </p>
                            )}
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                展开事件查看原因、恢复结论和 Agent
                过程；历史事件不影响当前状态展示。
              </p>
            </div>
          </details>
        )}
      </div>
    </VerificationSection>
  );
}

export function VerificationMonitor({
  suiteId,
  enabled = false,
  blocked = false,
  onOpenSession,
}: {
  suiteId: string;
  enabled?: boolean;
  blocked?: boolean;
  onOpenSession?: (sessionId: string) => void;
}) {
  const [data, setData] = useState<{
    suiteId: string;
    lastSeenAt: string;
    snapshot: unknown;
  } | null>();
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
  const [recoveries, setRecoveries] = useState<
    VerificationMonitorRecoveryRecord[]
  >([]);
  const [recoveryError, setRecoveryError] = useState('');
  const [recoveryLoadError, setRecoveryLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [selected, setSelected] = useState<
    NonNullable<Observation['cohorts']>[number] | null
  >(null);
  const [reason, setReason] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () =>
      steer
        .verificationMonitors()
        .then((r) => {
          if (active) {
            setData(r.monitors.find((m) => m.suiteId === suiteId) ?? null);
            setError('');
            setNow(Date.now());
          }
        })
        .catch(() => {
          if (active) setError('无法获取持续任务状态，不能据此确认健康。');
        });
    void refresh();
    const refreshRecoveries = () =>
      steer
        .verificationMonitorRecoveries(suiteId)
        .then((result) => {
          if (active) {
            setRecoveries(result.recoveries);
            setRecoveryLoadError('');
          }
        })
        .catch(() => {
          if (active)
            setRecoveryLoadError(
              '无法读取恢复任务状态，暂时不能发起新的恢复。',
            );
        });
    void refreshRecoveries();
    const timer = setInterval(() => {
      void refresh();
      void refreshRecoveries();
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [suiteId]);
  async function recover() {
    if (!selected?.generation || submitting || blocked || recoveryLoadError)
      return;
    setSubmitting(true);
    setRecoveryError('');
    try {
      const record = await steer.recoverVerificationMonitor(suiteId, {
        cohortId: selected.id,
        generation: selected.generation,
        reason: reason.trim() || '用户从平台发起常驻任务恢复',
      });
      setRecoveries((previous) => [
        record,
        ...previous.filter((item) => item.id !== record.id),
      ]);
      setSelected(null);
      setReason('');
    } catch (error) {
      setRecoveryError(
        error instanceof Error ? error.message : '无法发起恢复任务。',
      );
    } finally {
      setSubmitting(false);
    }
  }
  if (!enabled && !data && !error) return null;
  if (data) {
    return (
      <>
        <PersistentObservation
          value={data.snapshot}
          live
          stale={!!error || now - Date.parse(data.lastSeenAt) > 120000}
          recoveries={recoveries}
          recovering={
            submitting ||
            !!recoveryLoadError ||
            recoveries.some(persistentRecoveryActive)
          }
          recoveryBlocked={blocked}
          onRecover={
            enabled
              ? (cohort) => {
                  setSelected(cohort);
                  setReason('');
                  setRecoveryError('');
                }
              : undefined
          }
          onOpenSession={onOpenSession}
        />
        {(error || recoveryLoadError || recoveryError) && (
          <p role="alert" className="text-xs text-destructive">
            {recoveryError || recoveryLoadError || error}
          </p>
        )}
        <Dialog
          open={selected !== null}
          onOpenChange={(open) => {
            if (!open && !submitting) setSelected(null);
          }}
        >
          <DialogContent>
            <DialogTitle>恢复常驻任务</DialogTitle>
            <DialogDescription>
              恢复 {selected?.label || selected?.id}。Agent
              会先保留旧代日志和数据、诊断原因，再优雅停止该实例并启动新代；同一套件的其他实例继续运行。恢复通过后关闭已处理事件，原始失败记录保留。
            </DialogDescription>
            <label
              htmlFor="monitor-recovery-reason"
              className="text-sm font-medium"
            >
              恢复说明（可选）
            </label>
            <Textarea
              id="monitor-recovery-reason"
              value={reason}
              maxLength={4096}
              onChange={(event) => setReason(event.target.value)}
              placeholder="补充已知原因或需要核验的修复"
            />
            {recoveryError && (
              <p role="alert" className="text-xs text-destructive">
                {recoveryError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                disabled={submitting}
                onClick={() => setSelected(null)}
              >
                取消
              </Button>
              <Button
                disabled={
                  submitting ||
                  blocked ||
                  !!recoveryLoadError ||
                  recoveries.some(persistentRecoveryActive)
                }
                onClick={() => void recover()}
              >
                {submitting ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <RotateCcw className="size-4" />
                )}
                交给 Agent 恢复
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <VerificationSection
      title="跨轮次持续任务观察"
      description={
        error ? (
          <span role="alert">{error}</span>
        ) : data === undefined ? (
          '正在读取常驻任务状态…'
        ) : (
          '尚未收到持续任务心跳。'
        )
      }
      action={
        <VerificationBadge tone={error ? 'warning' : 'neutral'}>
          {error ? '无法确认' : data === undefined ? '读取中' : '等待心跳'}
        </VerificationBadge>
      }
    />
  );
}
