'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, Check, ChevronDown, CircleAlert } from 'lucide-react';
import { steer } from '@/lib/steer-client';
import {
  parseVerificationManifest,
  parseVerificationProtocol,
  verificationExecutionCounts,
  verificationExecutions,
  verificationStageDimensions,
  verificationStageAxis,
  verificationDimensionValue,
  type VerificationExecution,
  type VerificationManifest,
  type VerificationProtocol,
  type VerificationWindow,
} from '@/lib/verification-contract';
import { Button } from '@/components/ui/button';
import { VerificationFilters } from './verification-filters';

export function ManifestView({ manifest }: { manifest: VerificationManifest }) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h4 className="text-sm font-semibold">
          {manifest.name}{' '}
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            v{manifest.version}
          </span>
        </h4>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">
          {manifest.description}
        </p>
      </div>
      <ul className="grid gap-3 @xl:grid-cols-2">
        {manifest.capabilities.map((c) => (
          <li key={c.id} className="rounded-lg bg-muted/40 p-3">
            <p className="text-xs font-medium">{c.label}</p>
            {c.description && (
              <p className="mt-1 text-xs leading-6 text-muted-foreground">
                {c.description}
              </p>
            )}
          </li>
        ))}
      </ul>
      <dl className="flex flex-col gap-2 text-xs leading-6">
        <div>
          <dt className="inline text-muted-foreground">可用阶段：</dt>
          <dd className="inline">
            {manifest.stages.map((s) => s.label).join(' / ')}
          </dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">测试维度：</dt>
          <dd className="inline">
            {manifest.dimensions.map((d) => d.label).join(' / ') || '无'}
          </dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">报告指标：</dt>
          <dd className="inline">
            {manifest.metrics
              .map((m) => m.label + (m.unit ? `（${m.unit}）` : ''))
              .join(' / ') || '无'}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function VerificationCapabilities({
  skillIds,
  repoUrl,
}: {
  skillIds: string[];
  repoUrl: string;
}) {
  const [items, setItems] = useState<
    {
      id: string;
      name: string;
      manifest?: VerificationManifest;
      error?: string;
    }[]
  >([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify(skillIds);
  const requestKey = `${key}:${retry}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    let active = true;
    const ids = JSON.parse(key) as string[];
    void Promise.all(
      ids.map(async (id) => {
        try {
          const skill = await steer.skill(id);
          const file = skill.files?.find(
            (f) => f.path === 'verification.manifest.json',
          );
          if (!file)
            return {
              id,
              name: skill.name,
              error: '未提供能力声明，无法确认其验证能力。',
            };
          if (file.encoding === 'base64')
            return { id, name: skill.name, error: '能力声明须使用文本 JSON。' };
          const parsed = parseVerificationManifest(JSON.parse(file.content));
          return {
            id,
            name: skill.name,
            manifest: parsed.value,
            error: parsed.error,
          };
        } catch {
          return {
            id,
            name: id,
            error: '无法读取 Skill 或能力声明格式错误，请检查后重试。',
          };
        }
      }),
    ).then((value) => {
      if (active) {
        setItems(value);
        setLoadedKey(requestKey);
      }
    });
    return () => {
      active = false;
    };
  }, [key, requestKey]);
  return (
    <div
      className="flex flex-col gap-4 rounded-lg border border-border p-4"
      aria-label="Skill 能力声明"
    >
      <div>
        <h3 className="text-sm font-semibold">Skill 能力声明</h3>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">
          声明说明“可以做什么”，不代表本轮已执行或自检通过。本轮计划与实际结果以运行记录为准。
        </p>
      </div>
      {loading && (
        <p className="text-xs text-muted-foreground">正在读取所选 Skill…</p>
      )}
      {!loading &&
        items.map((item) => (
          <div key={item.id} className="border-t border-border pt-4">
            {item.manifest ? (
              <ManifestView manifest={item.manifest} />
            ) : (
              <p className="text-xs leading-6">
                <strong>{item.name}</strong> · {item.error}
              </p>
            )}
          </div>
        ))}
      {!loading && items.some((i) => i.error) && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => setRetry((n) => n + 1)}
        >
          重新读取声明
        </Button>
      )}
      {!loading && !items.length && (
        <p className="text-xs text-muted-foreground">
          尚未选择验证 Skill；不会从名称或描述猜测能力。
        </p>
      )}
      {repoUrl && (
        <p className="border-t border-border pt-3 text-xs leading-6 text-muted-foreground">
          已配置验证仓：执行节点将读取仓内声明并回传版本快照。平台不直接 clone
          仓库；附加 Skill
          的声明可能与仓内版本不同，运行详情展示本次实际使用的版本。
        </p>
      )}
    </div>
  );
}

const statusLabel = (v: string) =>
  ({
    passed: '通过',
    failed: '失败',
    error: '异常',
    running: '运行中',
    skipped: '跳过',
    cancelled: '已停止',
    missing: '未回传',
    conflict: '重复回传',
    unexpected: '计划外记录',
    incomplete: '证据未完成',
    observed: '仅观测',
  })[v] ?? v;

const seconds = (value?: number) =>
  value == null
    ? '未采集'
    : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} s`;
const measured = (value?: number | null, unit?: string) =>
  value == null
    ? '未采集'
    : `${value.toLocaleString(undefined, { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ''}`;

function CountValue({
  rows,
  known,
}: {
  rows: VerificationExecution[];
  known: boolean;
}) {
  const { expected, passed, received } = verificationExecutionCounts(rows);
  if (!known) return `已回传 ${received} 项`;
  if (!expected && !received) return '不适用';
  return expected ? `${passed} / ${expected}` : `计划外 ${received} 项`;
}

function CountNotes({ rows }: { rows: VerificationExecution[] }) {
  const c = verificationExecutionCounts(rows);
  const parts = [
    c.failed && `失败 ${c.failed}`,
    c.skipped && `跳过 ${c.skipped}`,
    c.missing && `未回传 ${c.missing}`,
    c.incomplete && `未完成 ${c.incomplete}`,
    c.conflicting && `计划不一致 ${c.conflicting}`,
  ].filter(Boolean);
  return parts.length > 0 ? (
    <span className="block text-xs text-amber-700 dark:text-amber-400">
      {parts.join(' · ')}
    </span>
  ) : null;
}

export function ProtocolSummary({
  protocol: p,
  embedded = false,
}: {
  protocol: VerificationProtocol;
  embedded?: boolean;
}) {
  const rows = verificationExecutions(p);
  const known = p.plan.expected_results !== undefined;
  const counts = verificationExecutionCounts(rows);
  const observation = p.windows?.find(
    (window) => window.kind === 'observation',
  );
  const skipped = p.plan.coverage.skipped?.length ?? 0;
  const cards = [
    {
      label: '执行结果',
      value: <CountValue rows={rows} known={known} />,
      note: known ? <CountNotes rows={rows} /> : '已回传记录，未提供应验矩阵',
    },
    {
      label: '独立用例',
      value: new Set(rows.map((row) => row.case_id)).size,
      note: `${counts.received} 条执行记录 · 跨阶段和环境展开`,
    },
    {
      label: '有效观察窗口',
      value: observation ? seconds(observation.elapsed_sec) : '未采集',
      note: observation
        ? `${observation.label} · ${statusLabel(observation.status)}`
        : '以实际回传的观察证据为准',
    },
    {
      label: '未覆盖风险',
      value: skipped,
      note: skipped
        ? '未计为通过 · 查看覆盖与建议'
        : p.plan.coverage.scope_complete === false
          ? '报告未声明完整覆盖'
          : '本轮没有登记未覆盖风险',
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className={
            embedded
              ? 'min-w-0 rounded-lg border border-border bg-background/70 p-3.5'
              : 'min-w-0 rounded-xl border border-border bg-card p-4'
          }
        >
          <dt className="text-xs text-muted-foreground">{card.label}</dt>
          <dd className="mt-2 text-lg font-semibold tabular-nums">
            {card.value}
          </dd>
          {card.note && (
            <dd className="mt-1 text-xs leading-5 text-muted-foreground">
              {card.note}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

export function ProtocolMetrics({
  protocol: p,
}: {
  protocol: VerificationProtocol;
}) {
  const stages = new Map(
    p.manifest.stages.map((stage) => [stage.id, stage.label]),
  );
  const results = new Map(p.results.map((row) => [row.id, row]));
  const metrics = p.manifest.metrics.filter(
    (metric) => metric.scope !== 'result',
  );
  return (
    <dl className="grid gap-4 @xl:grid-cols-3">
      {metrics.map((metric) => {
        const sourceID = p.metric_sources?.[metric.id];
        const row = sourceID === undefined ? undefined : results.get(sourceID);
        return (
          <div
            key={metric.id}
            className="min-w-0 rounded-lg border border-border p-3"
          >
            <dt className="text-xs text-muted-foreground">{metric.label}</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {measured(p.metrics[metric.id], metric.unit)}
            </dd>
            {metric.description && (
              <dd className="mt-1 text-xs text-muted-foreground">
                {metric.description}
              </dd>
            )}
            {row && (
              <dd className="mt-1 text-xs wrap-anywhere">
                来源：{row.title} · {stages.get(row.stage_id)}
                {p.manifest.dimensions
                  .map((dim) => row.dimensions[dim.id])
                  .filter(Boolean)
                  .map((value) => ` · ${value}`)
                  .join('')}
              </dd>
            )}
          </div>
        );
      })}
      {!metrics.length && (
        <p className="text-xs text-muted-foreground">
          本次未提供汇总诊断指标。
        </p>
      )}
    </dl>
  );
}

export function VerificationProtocolResults({
  value,
  onShowCoverage,
}: {
  value: unknown;
  onShowCoverage?: () => void;
}) {
  const parsed = parseVerificationProtocol(value);
  if (!parsed.value)
    return (
      <section
        role="alert"
        className="rounded-xl border border-destructive/20 bg-card p-5 text-sm"
      >
        验证协议无法解析：{parsed.error}
        。已保留原始报告，不将其展示为完整测试覆盖。
      </section>
    );
  return (
    <ProtocolResults protocol={parsed.value} onShowCoverage={onShowCoverage} />
  );
}

export function ProtocolWindows({
  protocol,
}: {
  protocol: VerificationProtocol;
}) {
  return <Windows windows={protocol.windows ?? []} />;
}

function Windows({ windows }: { windows: VerificationWindow[] }) {
  if (!windows.length) return null;
  return (
    <ul className="w-full divide-y divide-border rounded-lg border border-border text-xs">
      {windows.map((window) => (
        <li
          key={window.id}
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
        >
          <span>{window.label}</span>
          <span className="tabular-nums text-muted-foreground">
            {seconds(window.elapsed_sec)}
            {window.minimum_sec != null &&
              ` / 要求 ${seconds(window.minimum_sec)}`}{' '}
            · {statusLabel(window.status)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function RowEvidence({
  row,
  protocol: p,
}: {
  row: VerificationExecution;
  protocol: VerificationProtocol;
}) {
  const windows = new Map(p.windows?.map((window) => [window.id, window]));
  const metrics = p.manifest.metrics.filter(
    (metric) => metric.scope !== 'summary',
  );
  if (!row.results.length)
    return <p className="text-muted-foreground">应验组合没有执行结果。</p>;
  return (
    <div className="space-y-2">
      {row.results.map((result) => (
        <div key={result.id} className="space-y-2">
          {row.results.length > 1 && (
            <p className="text-muted-foreground wrap-anywhere">
              {result.id} · {statusLabel(result.status)}
            </p>
          )}
          {result.error && (
            <p className="text-destructive wrap-anywhere">{result.error}</p>
          )}
          {result.evidence?.map((entry) => {
            const label = windows.get(entry.window_id)?.label;
            const roles = entry.groups.filter((group) => group.kind === 'role');
            const observation =
              windows.get(entry.window_id)?.kind === 'observation';
            const met = roles.filter(
              (group) =>
                group.status === 'passed' &&
                (group.final_status == null || group.final_status === 'passed'),
            ).length;
            return (
              <details
                key={entry.window_id}
                className="rounded-md border border-border px-2 py-1.5"
                open={
                  entry.groups.some(
                    (g) =>
                      g.status === 'failed' ||
                      g.status === 'incomplete' ||
                      (g.final_status != null && g.final_status !== 'passed'),
                  ) || undefined
                }
              >
                <summary className="cursor-pointer font-medium">
                  {label}
                  {observation && roles.length > 0
                    ? ` · 角色达标 ${met} / ${roles.length}`
                    : ' · 实测证据'}
                </summary>
                <ul className="mt-1 divide-y divide-border">
                  {entry.groups.map((g, i) => (
                    <li
                      key={`${g.label}-${i}`}
                      className="py-1.5 wrap-anywhere"
                    >
                      <p className="font-medium">
                        {g.label} · {statusLabel(g.status)}
                        {g.final_status &&
                          ` · 终态${statusLabel(g.final_status)}`}
                      </p>
                      {g.checks.map((check, j) => (
                        <p
                          key={`${check.label}-${j}`}
                          className="text-muted-foreground tabular-nums"
                        >
                          {check.label}：{measured(check.actual)}
                          {check.minimum != null &&
                            ` / 至少 ${measured(check.minimum)}`}
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
          {metrics.some((metric) => metric.id in result.metrics) && (
            <details className="text-muted-foreground">
              <summary className="cursor-pointer">执行指标</summary>
              <dl className="mt-1 space-y-1 tabular-nums">
                {metrics
                  .filter((m) => m.id in result.metrics)
                  .map((m) => (
                    <div key={m.id} className="wrap-anywhere">
                      <dt className="inline">{m.label}：</dt>
                      <dd className="inline">
                        {measured(result.metrics[m.id], m.unit)}
                      </dd>
                    </div>
                  ))}
              </dl>
            </details>
          )}
          {!result.evidence?.length &&
            !result.error &&
            !metrics.some((metric) => metric.id in result.metrics) && (
              <span className="text-muted-foreground">未回传附加证据</span>
            )}
        </div>
      ))}
    </div>
  );
}

export function VerificationProtocolCoverage({ value }: { value: unknown }) {
  const { value: p, error } = parseVerificationProtocol(value);
  if (!p)
    return (
      <p role="alert" className="text-sm text-destructive">
        覆盖报告无法解析：{error}
      </p>
    );
  const risks = p.plan.coverage.skipped ?? [];
  const selected = p.plan.selection.filter(
    (item) => item.decision === 'selected',
  );
  const excluded = p.plan.selection.filter(
    (item) => item.decision !== 'selected',
  );
  const stages = new Map(
    p.manifest.stages.map((item) => [item.id, item.label]),
  );
  return (
    <div className="space-y-4">
      <section
        className="overflow-hidden rounded-xl border border-amber-500/25 bg-card"
        aria-label="未覆盖风险与建议"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-5">
          <div>
            <h2 className="text-sm font-semibold">未覆盖风险与测试建议</h2>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">
              这些范围未被本轮验证，未计入通过；展开条目查看原因与后续建议。
            </p>
          </div>
          <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300">
            {risks.length} 项未覆盖
          </span>
        </div>
        <div className="divide-y divide-border">
          {risks.map((risk, index) => (
            <details key={risk.id} className="group/risk">
              <summary className="flex cursor-pointer list-none items-start gap-3 px-5 py-4 hover:bg-muted/30 [&::-webkit-details-marker]:hidden">
                <span className="mt-0.5 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="min-w-0 flex-1 text-sm font-medium leading-6 line-clamp-2 group-open/risk:line-clamp-none">
                  {risk.behavior}
                </span>
                <ChevronDown className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-open/risk:rotate-180" />
              </summary>
              <div className="space-y-4 border-t border-border bg-muted/15 p-5">
                <div className="grid gap-4 @2xl:grid-cols-2">
                  <div className="rounded-lg border border-border bg-card p-4">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      本轮未测原因
                    </h3>
                    <p className="mt-2 text-sm leading-7 wrap-anywhere">
                      {risk.skip_reason}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-card p-4">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      后续测试建议
                    </h3>
                    <p className="mt-2 text-sm leading-7 wrap-anywhere">
                      {risk.test_suggestion}
                    </p>
                  </div>
                </div>
                <details className="rounded-lg border border-border bg-card px-4 py-3">
                  <summary className="cursor-pointer text-xs font-medium">
                    已评估的替代方式 · {risk.alternatives_considered.length} 项
                  </summary>
                  <ul className="mt-3 list-disc space-y-2 pl-4 text-xs leading-6 text-muted-foreground">
                    {risk.alternatives_considered.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </details>
                {!!risk.changed_files?.length && (
                  <details className="rounded-lg border border-border bg-card px-4 py-3">
                    <summary className="cursor-pointer text-xs font-medium">
                      相关文件 · {risk.changed_files.length} 个
                    </summary>
                    <ul className="mt-3 max-h-48 space-y-1 overflow-auto font-mono text-[11px] leading-6 text-muted-foreground">
                      {risk.changed_files.map((file) => (
                        <li key={file} className="wrap-anywhere">
                          {file}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </details>
          ))}
          {!risks.length && (
            <p className="p-5 text-sm text-muted-foreground">
              {p.plan.coverage.scope_complete === false
                ? '报告未声明完整覆盖，请结合计划中的范围评估。'
                : '报告未登记未覆盖风险。'}
            </p>
          )}
        </div>
      </section>
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border p-5">
          <h2 className="text-sm font-semibold">测试范围与选用依据</h2>
          <details className="mt-3 text-xs text-muted-foreground">
            <summary className="cursor-pointer">查看整体规划依据</summary>
            <p className="mt-2 leading-6">{p.plan.summary}</p>
          </details>
          <p className="mt-2 text-xs text-muted-foreground">
            {selected.length} 个选中用例 · {excluded.length} 个未选用例 ·{' '}
            {risks.length} 项未覆盖风险
          </p>
        </div>
        <div className="space-y-3 p-5">
          {p.plan.stages.map((item) => (
            <div key={item.id} className="rounded-lg bg-muted/40 p-3">
              <p className="text-xs font-medium">
                {stages.get(item.id)} · {item.case_ids.length} 个用例
              </p>
              <details className="mt-1 text-xs text-muted-foreground">
                <summary className="cursor-pointer">查看原始选用依据</summary>
                <p className="mt-2 leading-6">{item.reason}</p>
              </details>
            </div>
          ))}
          {p.plan.coverage.errors.map((message, index) => (
            <p key={index} role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ))}
        </div>
      </section>
      {[
        ['选中用例及依据', selected],
        ['未选用例及原因', excluded],
      ].map(([label, items]) => {
        const entries = items as typeof selected;
        return (
          <details
            key={label as string}
            className="rounded-xl border border-border bg-card p-5"
          >
            <summary className="cursor-pointer text-sm font-medium">
              {label as string} · {entries.length}
            </summary>
            <ul className="mt-4 max-h-96 divide-y divide-border overflow-auto">
              {entries.map((item) => (
                <li key={item.case_id} className="py-3">
                  <p className="text-xs font-medium wrap-anywhere">
                    {item.title || item.case_id}
                  </p>
                  <p className="mt-1 text-xs leading-6 text-muted-foreground wrap-anywhere">
                    {item.reason}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      <details className="rounded-xl border border-border bg-card p-5">
        <summary className="cursor-pointer text-sm font-medium">
          Skill 声明与资产版本
        </summary>
        <div className="mt-4 space-y-3">
          <ManifestView manifest={p.manifest} />
          <p className="text-xs text-muted-foreground wrap-anywhere">
            实际验证资产：<code>{p.asset_revision}</code>
          </p>
          <p className="text-xs text-muted-foreground wrap-anywhere">
            目录来源：{p.plan.inventory.source} ·{' '}
            {p.plan.inventory.complete
              ? '该来源目录完整'
              : '目录不完整，不计算全库覆盖率'}
          </p>
        </div>
      </details>
    </div>
  );
}

function ProtocolResults({
  protocol: p,
  onShowCoverage,
}: {
  protocol: VerificationProtocol;
  onShowCoverage?: () => void;
}) {
  const m = p.manifest;
  const known = p.plan.expected_results !== undefined;
  const rows = verificationExecutions(p);
  const issues = rows.filter((row) => row.status !== 'passed');
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [issuesOnly, setIssuesOnly] = useState(issues.length > 0);
  const stagedRows = rows.filter((row) => !stage || row.stage_id === stage);
  const dimensions = stage
    ? verificationStageDimensions(p, stage)
    : m.dimensions;
  const values = (id: string) =>
    [
      ...new Set(
        stagedRows
          .filter((row) =>
            verificationStageDimensions(p, row.stage_id).some(
              (d) => d.id === id,
            ),
          )
          .map((row) => verificationDimensionValue(p, row, id)),
      ),
    ].sort();
  const changeStage = (id: string) => {
    setStage(id);
    setFilters({});
  };
  const groups = new Map<string, VerificationExecution[]>();
  const filtered = rows.filter(
    (row) =>
      (!stage || row.stage_id === stage) &&
      (!issuesOnly || row.status !== 'passed') &&
      Object.entries(filters).every(
        ([id, value]) =>
          !value || value === verificationDimensionValue(p, row, id),
      ) &&
      `${row.case_id} ${row.title}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  for (const row of filtered)
    groups.set(row.case_id, [...(groups.get(row.case_id) ?? []), row]);
  const selected = p.plan.selection.filter((s) => s.decision === 'selected');
  const stages = new Map(m.stages.map((s) => [s.id, s.label]));
  const counts = verificationExecutionCounts(rows);
  const skippedRisks = p.plan.coverage.skipped ?? [];
  const recorded = new Set(p.results.map((row) => row.case_id));
  const plannedWithoutRows =
    !known && selected.filter((row) => !recorded.has(row.case_id)).length;
  const stageRows = new Map(
    p.plan.stages.map(({ id }) => [
      id,
      rows.filter((row) => row.stage_id === id),
    ]),
  );
  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
      aria-label="通用测试报告"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
        <div>
          <h2 className="text-sm font-semibold">阶段验收与用例</h2>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            {known
              ? `${counts.passed} / ${counts.expected} 项通过`
              : `${counts.received} 条回传`}
            {' · '}各阶段按实际测试维度展示
          </p>
        </div>
        {skippedRisks.length > 0 &&
          (onShowCoverage ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onShowCoverage}
              className="border-amber-500/25 text-amber-800 dark:text-amber-300"
            >
              {skippedRisks.length} 项风险未覆盖{' '}
              <ArrowRight className="size-3.5" />
            </Button>
          ) : (
            <span className="text-xs text-amber-800">
              {skippedRisks.length} 项风险未覆盖
            </span>
          ))}
        <CountNotes rows={rows} />
        {!!plannedWithoutRows && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {plannedWithoutRows} 个计划用例完全没有回传。
          </p>
        )}
        {p.plan.coverage.errors.length > 0 && (
          <ul className="space-y-1 text-xs text-destructive">
            {p.plan.coverage.errors.map((error, i) => (
              <li key={i} className="wrap-anywhere">
                {error}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-4 p-5">
        <div
          className="grid gap-3 @[320px]:grid-cols-2 @4xl:grid-cols-4"
          aria-label="阶段覆盖"
        >
          {p.plan.stages.map((item) => {
            const all = stageRows.get(item.id) ?? [];
            const axis = verificationStageAxis(p, item.id);
            const axisValues = axis
              ? [
                  ...new Set(
                    all.map((row) =>
                      verificationDimensionValue(p, row, axis.id),
                    ),
                  ),
                ].sort()
              : [];
            const issue = all.some((row) => row.status !== 'passed');
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={stage === item.id}
                onClick={() => changeStage(stage === item.id ? '' : item.id)}
                className={`min-w-0 rounded-xl border p-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${stage === item.id ? 'border-primary/40 bg-primary/5' : 'border-border'}`}
              >
                <p className="flex items-start gap-2 text-xs font-medium leading-5">
                  {!all.length ? (
                    <span className="size-3.5 shrink-0 text-muted-foreground">
                      —
                    </span>
                  ) : issue ? (
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
                  ) : (
                    <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-700" />
                  )}
                  {stages.get(item.id)}
                </p>
                <p className="mt-2 text-xl font-semibold tabular-nums">
                  <CountValue rows={all} known={known} />
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {new Set(all.map((row) => row.case_id)).size} 个用例 ·{' '}
                  {known ? '通过 / 应验' : '已回传'}
                </p>
                <CountNotes rows={all} />
                {axis && (
                  <div className="mt-3 space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
                    <p className="text-[11px]">{axis.label}</p>
                    {axisValues.map((value) => (
                      <p
                        key={value}
                        className="flex justify-between gap-2 tabular-nums"
                      >
                        <span className="min-w-0 truncate" title={value}>
                          {value}
                        </span>
                        <CountValue
                          rows={all.filter(
                            (row) =>
                              verificationDimensionValue(p, row, axis.id) ===
                              value,
                          )}
                          known={known}
                        />
                      </p>
                    ))}
                  </div>
                )}
              </button>
            );
          })}
        </div>
        <VerificationFilters
          search={search}
          onSearch={setSearch}
          stage={stage}
          stages={p.plan.stages.map(({ id }) => ({
            value: id,
            label: stages.get(id) ?? id,
          }))}
          onStage={changeStage}
          facets={dimensions.map((dimension) => ({
            ...dimension,
            value: Object.hasOwn(filters, dimension.id)
              ? filters[dimension.id]
              : '',
            options: values(dimension.id).map((value) => ({
              value,
              label: value,
            })),
          }))}
          onFacet={(id, value) =>
            setFilters((current) => ({ ...current, [id]: value }))
          }
          onResetFacets={() => setFilters({})}
          issuesOnly={issuesOnly}
          issues={issues.length}
          onIssuesOnly={setIssuesOnly}
        >
          当前显示 {groups.size} 个用例 · {filtered.length} 个执行组合
        </VerificationFilters>
      </div>
      <div className="max-h-[44rem] overflow-y-auto">
        {[...groups].map(([id, entries]) => {
          const entryDimensions = m.dimensions.filter((dimension) =>
            entries.some((row) =>
              verificationStageDimensions(p, row.stage_id).some(
                (d) => d.id === dimension.id,
              ),
            ),
          );
          return (
            <details key={id} className="group/case border-t border-border">
              <summary className="flex cursor-pointer list-none items-center gap-3 p-4 text-sm [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0 text-muted-foreground group-open/case:rotate-180" />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  {entries[0].title}
                  <span className="mt-1 block text-[11px] text-muted-foreground">
                    {id}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  <CountValue rows={entries} known={known} />
                  <CountNotes rows={entries} />
                </span>
              </summary>
              <p className="bg-muted/30 px-4 py-3 text-xs wrap-anywhere">
                选用依据：
                {p.plan.selection.find((s) => s.case_id === id)?.reason}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr>
                      {[
                        '阶段',
                        ...entryDimensions.map((d) => d.label),
                        '状态',
                        '验证证据',
                      ].map((label, i) => (
                        <th
                          key={i}
                          scope="col"
                          className="p-3 font-medium whitespace-nowrap"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((row) => (
                      <tr
                        key={row.id}
                        className="border-t border-border align-top"
                      >
                        <td className="p-3 whitespace-nowrap">
                          {stages.get(row.stage_id)}
                        </td>
                        {entryDimensions.map((d) => (
                          <td key={d.id} className="p-3 whitespace-nowrap">
                            {verificationDimensionValue(p, row, d.id)}
                          </td>
                        ))}
                        <td className="p-3 whitespace-nowrap">
                          {statusLabel(row.status)}
                        </td>
                        <td className="min-w-48 p-3">
                          <RowEvidence row={row} protocol={p} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
        {!groups.size && (
          <div className="border-t border-border p-8 text-center text-sm text-muted-foreground">
            <p>
              {issuesOnly
                ? '当前条件下没有异常执行项。'
                : '没有符合当前条件的执行组合。'}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => {
                setSearch('');
                setFilters({});
                setIssuesOnly(false);
              }}
            >
              查看该阶段全部用例
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
