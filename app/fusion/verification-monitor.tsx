'use client';
import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, LoaderCircle, RotateCcw } from 'lucide-react';
import { steer } from '@/lib/steer-client';
import {
  canRecoverPersistentCohort,
  persistentRecoveryActive,
  persistentRecoveryLabels,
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
};

const statusTones = {
  healthy: 'success',
  failed: 'failure',
  starting: 'pending',
} as const;

export function PersistentObservation({
  value,
  live = false,
  stale = false,
  recovery,
  recovering = false,
  recoveryBlocked = false,
  onRecover,
  onOpenSession,
}: {
  value: unknown;
  live?: boolean;
  stale?: boolean;
  recovery?: VerificationMonitorRecoveryRecord;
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
  const incidents = [...(observation.incidents ?? [])].sort(
    (a, b) => b.timestamp - a.timestamp,
  );
  const pendingIncidents = incidents.filter(
    (incident) => !incident.resolved_at,
  );
  const recentPending = pendingIncidents.slice(0, 2);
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
              { label: '常驻任务实例', value: `${cohorts.length} 个` },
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

        {live && recoveryBlocked && onRecover && (
          <p className="mt-3 text-xs text-muted-foreground">
            当前验证正在执行，完成后可恢复常驻任务。
          </p>
        )}
        {live && recovery && (
          <div
            className="mt-4 rounded-lg border border-border bg-muted/30 px-3 py-3"
            aria-live="polite"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium">
                {persistentRecoveryActive(recovery) && (
                  <LoaderCircle className="size-3.5 animate-spin" />
                )}
                最近恢复
                <VerificationBadge
                  tone={
                    recovery.status === 'succeeded'
                      ? 'success'
                      : recovery.status === 'failed'
                        ? 'failure'
                        : 'pending'
                  }
                >
                  {persistentRecoveryLabels[recovery.status]}
                </VerificationBadge>
                <span className="font-normal text-muted-foreground">
                  {new Date(recovery.createdAt).toLocaleString()}
                </span>
              </div>
              {recovery.sessionId && onOpenSession && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpenSession(recovery.sessionId)}
                >
                  查看 Agent 过程 <ArrowRight className="size-3.5" />
                </Button>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {cohorts.find((cohort) => cohort.id === recovery.cohortId)
                ?.label || recovery.cohortId}
              {' · '}旧代次 {recovery.previousGeneration.slice(0, 12)}
              {recovery.reportJson?.new_generation &&
                ` → ${recovery.reportJson.new_generation.slice(0, 12)}`}
            </p>
            {recovery.errorMessage && (
              <p
                role="alert"
                className="mt-2 text-xs leading-5 text-destructive wrap-anywhere"
              >
                {recovery.errorMessage}
              </p>
            )}
            {recovery.summary && (
              <p className="mt-2 whitespace-pre-wrap text-xs leading-5 wrap-anywhere">
                {recovery.summary}
              </p>
            )}
            {persistentRecoveryActive(recovery) && (
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Agent
                将保留现场、诊断失败并恢复选中的任务；新代次通过数据和持续进度校验后才会确认恢复。
              </p>
            )}
          </div>
        )}

        {window.error && (
          <p className="mt-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">
            {window.error}
          </p>
        )}

        {recentPending.length > 0 && (
          <div className="mt-4 space-y-2">
            {recentPending.map((incident) => (
              <article
                key={incident.id}
                className="rounded-lg border border-rose-200/70 bg-rose-50/60 px-3 py-2.5 dark:border-rose-950 dark:bg-rose-950/20"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <time>{date(incident.timestamp)}</time>
                  <span className="font-medium text-rose-700 dark:text-rose-300">
                    待处理
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 wrap-anywhere">
                  {incident.message}
                </p>
              </article>
            ))}
          </div>
        )}

        {(cohorts.length > 0 || incidents.length > 0) && (
          <details className="group mt-4 rounded-lg border border-border bg-background/40">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-medium marker:hidden [&::-webkit-details-marker]:hidden">
              <span>
                任务实例与事件记录
                <span className="ml-2 font-normal text-muted-foreground">
                  {cohorts.length} 个实例 · {incidents.length} 条事件
                </span>
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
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
              {incidents.length > 0 && (
                <ul className="mt-3 space-y-3">
                  {incidents.map((incident) => (
                    <li
                      key={incident.id}
                      className="text-xs leading-6 wrap-anywhere"
                    >
                      <span className="text-muted-foreground">
                        {date(incident.timestamp)} ·{' '}
                        {incident.resolved_at ? '已处理' : '待处理'}
                      </span>
                      <p>{incident.message}</p>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                自动排障记录可在“运行记录”的持续监控事件中查看；事件不会因重启而消失。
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
  hidden = false,
  blocked = false,
  onOpenSession,
}: {
  suiteId: string;
  enabled?: boolean;
  hidden?: boolean;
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
  if (hidden || (!error && (data === undefined || (!data && !enabled))))
    return null;
  if (data) {
    return (
      <>
        <PersistentObservation
          value={data.snapshot}
          live
          stale={!!error || now - Date.parse(data.lastSeenAt) > 120000}
          recovery={recoveries[0]}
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
        error ? <span role="alert">{error}</span> : '尚未收到持续任务心跳。'
      }
      action={
        <VerificationBadge tone={error ? 'warning' : 'neutral'}>
          {error ? '无法确认' : '等待心跳'}
        </VerificationBadge>
      }
    />
  );
}
