'use client';
import { useEffect, useState } from 'react';
import { steer } from '@/lib/steer-client';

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
  const statuses: Record<string, string> = {
    healthy: '健康',
    failed: '失败',
    unknown: '无法确认',
    starting: '启动中',
  };
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold">
        {live ? '持续任务状态' : '长稳观察窗口'} ·{' '}
        {stale
          ? '心跳超时'
          : (statuses[
              (window.window_start ? window.status : observation.status) ?? ''
            ] ?? '未验证')}
      </h2>
      <p className="mt-2 text-xs leading-6 text-muted-foreground">
        {window.window_start
          ? `${date(window.window_start)} — ${date(window.window_end)} · 原进程连续性${window.continuous ? '已验证' : '未验证'}`
          : `最近采样 ${date(observation.observed_at)}`}
        。持续运行时长不等于当前服务端版本已验证时长。
      </p>
      {window.error && (
        <p className="mt-3 text-xs text-destructive">{window.error}</p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-xs">
          <thead>
            <tr>
              {['任务实例', '状态', '本代启动时间', '进程代次'].map((label) => (
                <th key={label} className="p-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {observation.cohorts?.map((c) => (
              <tr key={c.id} className="border-t border-border">
                <td className="p-2">{c.label || c.id}</td>
                <td className="p-2">{statuses[c.status ?? ''] ?? '未知'}</td>
                <td className="p-2">{date(c.started_at)}</td>
                <td className="p-2" title={c.generation}>
                  {c.generation?.slice(0, 12) || '未记录'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!observation.incidents?.length && (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs">
            异常事件 · {observation.incidents.length} 条
          </summary>
          <ul className="mt-3 space-y-3">
            {observation.incidents.map((e) => (
              <li key={e.id} className="text-xs leading-6 wrap-anywhere">
                <span className="text-muted-foreground">
                  {date(e.timestamp)} · {e.resolved_at ? '已处理' : '未解决'}
                </span>
                <p>{e.message}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            自动排障记录可在“运行记录”的持续监控事件中查看；事件不会因重启而消失。
          </p>
        </details>
      )}
    </section>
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
  if (error)
    return (
      <p
        role="alert"
        className="rounded-lg border p-4 text-xs text-destructive"
      >
        {error}
      </p>
    );
  return data ? (
    <PersistentObservation
      value={data.snapshot}
      live
      stale={now - Date.parse(data.lastSeenAt) > 120000}
    />
  ) : (
    <p className="rounded-lg border border-border p-4 text-xs text-muted-foreground">
      尚未收到持续任务心跳。Skill
      完成监管服务初始化后，状态会在这里显示；首次初始化不代表已经完成长稳验证。
    </p>
  );
}
