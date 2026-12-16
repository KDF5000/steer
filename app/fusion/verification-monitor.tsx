'use client';
import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { steer } from '@/lib/steer-client';
import { cn } from '@/lib/utils';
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
}: {
  value: unknown;
  live?: boolean;
  stale?: boolean;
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
  const unresolvedCount = incidents.filter(
    (incident) => !incident.resolved_at,
  ).length;
  const recentIncidents = incidents.slice(0, 2);
  const sampleAt = window.window_start
    ? window.window_end
    : observation.observed_at;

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
        <VerificationBadge tone={statusTone}>{statusLabel}</VerificationBadge>
      }
    >
      <div className={verificationSectionPadding}>
        {live && (
          <div className="grid gap-3 @lg:grid-cols-3">
            {[
              { label: '最近采样', value: date(sampleAt) },
              { label: '常驻任务实例', value: `${cohorts.length} 个` },
              {
                label: '异常事件',
                value: incidents.length
                  ? `${unresolvedCount} 未恢复 / ${incidents.length} 总`
                  : '无',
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

        {window.error && (
          <p className="mt-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">
            {window.error}
          </p>
        )}

        {recentIncidents.length > 0 && (
          <div className="mt-4 space-y-2">
            {recentIncidents.map((incident) => (
              <article
                key={incident.id}
                className="rounded-lg border border-rose-200/70 bg-rose-50/60 px-3 py-2.5 dark:border-rose-950 dark:bg-rose-950/20"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <time>{date(incident.timestamp)}</time>
                  <span
                    className={cn(
                      'font-medium',
                      incident.resolved_at
                        ? 'text-muted-foreground'
                        : 'text-rose-700 dark:text-rose-300',
                    )}
                  >
                    {incident.resolved_at ? '已处理' : '未解决'}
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
                任务实例与全部事件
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
                        {['任务实例', '状态', '本代启动时间', '进程代次'].map(
                          (label) => (
                            <th
                              key={label}
                              className="p-2 font-medium text-muted-foreground"
                            >
                              {label}
                            </th>
                          ),
                        )}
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
                        {incident.resolved_at ? '已处理' : '未解决'}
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
}: {
  suiteId: string;
  enabled?: boolean;
}) {
  const [data, setData] = useState<{
    suiteId: string;
    lastSeenAt: string;
    snapshot: unknown;
  } | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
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
    const timer = setInterval(refresh, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [suiteId]);
  if (!data && !enabled && !error) return null;
  if (data && !error) {
    return (
      <PersistentObservation
        value={data.snapshot}
        live
        stale={now - Date.parse(data.lastSeenAt) > 120000}
      />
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
