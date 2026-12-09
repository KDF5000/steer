'use client';

import { useState } from 'react';
import { ChevronDown, ListTree } from 'lucide-react';
import type { VerificationRunRecord } from '@/lib/steer-client';
import {
  caseStructure,
  caseRationale,
  phaseLabel,
  phaseOrder,
  type CaseExecution,
} from '@/lib/verification-cases';
import { VerificationFilters } from './verification-filters';

const tierLabel = (tier: string) =>
  ({ baseline: '固定基座', targeted: '专项验证', workload: '负载用例' })[
    tier
  ] ?? tier;
const statusLabel = (status: string) =>
  ({
    passed: '通过',
    pass: '通过',
    failed: '失败',
    error: '异常',
    running: '运行中',
    skipped: '跳过',
    skip: '跳过',
    cancelled: '已停止',
  })[status] ??
  (status || '未记录');
const hasIssue = (row: CaseExecution) =>
  !(row.status === 'passed' || row.status === 'pass') ||
  (row.failed_iterations ?? 0) > 0;

export function VerificationCases({ run }: { run: VerificationRunRecord }) {
  const [search, setSearch] = useState('');
  const [phase, setPhase] = useState('');
  const [sdk, setSdk] = useState('');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const execution = run.executionJson ?? {};
  const model = caseStructure(execution);
  const plan = execution.verification_plan;
  const analysis = plan?.analysis;
  const scope = analysis?.scope || analysis?.selection_evidence;
  const groups = [...model.groups.entries()]
    .map(([key, rows]) => ({
      key,
      rows,
      visible: rows.filter(
        (row) =>
          (!phase || row.phase === phase) &&
          (!sdk || row.sdkName === sdk) &&
          (!issuesOnly || hasIssue(row)),
      ),
    }))
    .filter(
      (group) =>
        group.visible.length &&
        `${group.key} ${group.rows[0].title}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    );
  const tiers = [...new Set(model.rows.map((row) => row.tier).filter(Boolean))];
  const unknownSdk = model.sdks.includes('SDK 未记录');
  if (!model.rows.length && !plan) return null;

  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
      aria-label="测试构成与用例明细"
    >
      <div className="border-b border-border px-4 py-4 @lg:px-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <ListTree className="size-4 text-muted-foreground" />
          本次测试构成
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          独立用例按 SDK、Meta
          模式和执行阶段展开；同一用例可能对应多项执行记录。
        </p>
      </div>
      <div className="flex flex-col gap-5 p-4 @lg:p-5">
        <dl className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
          {[
            ['已执行用例', model.groups.size, '按 Case ID 去重'],
            ['执行记录', model.rows.length, '包含不同环境与阶段'],
            [
              '计划选中',
              plan?.case_sets ? model.selected.size : '—',
              '实验计划中的独立用例',
            ],
            [
              '记录的未选用例',
              model.excluded.length,
              model.inventoryCount == null
                ? '完整候选目录未回传'
                : `完整候选目录 ${model.inventoryCount} 个`,
            ],
          ].map(([label, value, note]) => (
            <div key={label} className="rounded-lg bg-muted/50 px-3 py-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">
                {value}
              </dd>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                {note}
              </p>
            </div>
          ))}
        </dl>
        {run.totalCases !== model.rows.length && (
          <p className="text-xs text-amber-700">
            汇总报告为 {run.totalCases} 项，已收到 {model.rows.length}{' '}
            条明细。以下构成仅统计已收到的记录。
          </p>
        )}
        {!!model.missing.length && (
          <p className="text-xs text-amber-700 wrap-anywhere">
            计划中的 {model.missing.length} 个用例尚无执行记录：
            {model.missing.join('、')}。
          </p>
        )}
        <div className="min-w-0 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">
              按执行阶段与 SDK 统计实际执行记录
            </caption>
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                {['执行阶段', '独立用例', ...model.sdks, '执行项合计'].map(
                  (label) => (
                    <th
                      key={label}
                      scope="col"
                      className="px-4 py-2.5 font-medium whitespace-nowrap"
                    >
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {model.phases.map((p) => {
                const rows = model.rows.filter((row) => row.phase === p);
                return (
                  <tr key={p}>
                    <th
                      scope="row"
                      className="px-4 py-3 font-medium whitespace-nowrap"
                    >
                      {phaseLabel(p)}
                    </th>
                    <td className="px-4 py-3 tabular-nums">
                      {new Set(rows.map((row) => row.caseKey)).size}
                    </td>
                    {model.sdks.map((s) => (
                      <td key={s} className="px-4 py-3 tabular-nums">
                        {rows.filter((row) => row.sdkName === s).length}
                      </td>
                    ))}
                    <td className="px-4 py-3 font-medium tabular-nums">
                      {rows.length}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          各阶段的独立用例可能重叠，不能直接相加。常驻流量可与运维、故障及最终验收同时进行。
          {unknownSdk && ' 部分历史记录未提供 SDK，已单独标为未记录。'}
        </p>
        {!!tiers.length && (
          <div className="flex flex-wrap gap-2 text-xs">
            {tiers.map((t) => (
              <span
                key={t}
                className="rounded-md bg-muted px-2.5 py-1 text-muted-foreground"
              >
                {tierLabel(t)} ·{' '}
                {
                  new Set(
                    model.rows
                      .filter((row) => row.tier === t)
                      .map((row) => row.caseKey),
                  ).size
                }{' '}
                个
              </span>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-5 border-t border-border pt-5">
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">为什么选择这些用例</h3>
            <p className="text-sm leading-6 text-muted-foreground">
              {plan?.case_sets ? (
                <>
                  本轮计划选中{' '}
                  <strong className="font-semibold text-foreground">
                    {model.selected.size}
                  </strong>{' '}
                  个用例，记录未选{' '}
                  <strong className="font-semibold text-foreground">
                    {model.excluded.length}
                  </strong>{' '}
                  个。
                </>
              ) : (
                '此记录未提供完整的用例选择计划。'
              )}
            </p>
            <p className="text-xs leading-6 text-muted-foreground">
              这是本轮执行范围，不代表上游场景已全部移植。
            </p>
          </div>
          <dl className="grid gap-3 @xl:grid-cols-3">
            {[
              [
                '版本变化',
                plan?.base_sha && plan?.head_sha
                  ? plan.base_sha === plan.head_sha
                    ? '基点与目标相同'
                    : '基点与目标不同'
                  : '未记录比较范围',
              ],
              ['故障注入', run.withChaos ? '本轮已启用' : '本轮未启用'],
              [
                '新增 / 增强用例',
                plan?.generated_cases
                  ? `${plan.generated_cases.length} 个`
                  : '未记录',
              ],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex flex-col gap-2 rounded-lg bg-muted/40 px-4 py-3"
              >
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-sm font-medium leading-6">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-3">
            {!!model.excluded.length && (
              <details className="group/excluded rounded-lg border border-border">
                <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3.5 text-xs font-medium hover:bg-muted/30 [&::-webkit-details-marker]:hidden">
                  未选用例与原因
                  <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                    {model.excluded.length}
                  </span>
                  <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-open/excluded:rotate-180" />
                </summary>
                <ul className="divide-y divide-border border-t border-border">
                  {model.excluded.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col gap-3 px-4 py-4 text-xs wrap-anywhere"
                    >
                      <p className="font-mono font-medium leading-5">
                        {item.id}
                      </p>
                      <p className="max-w-[90ch] text-sm leading-7">
                        {item.reason || '报告未提供排除理由。'}
                      </p>
                      {item.source && (
                        <p className="text-[11px] leading-5 text-muted-foreground">
                          来源：{item.source}
                        </p>
                      )}
                      {model.groups.has(item.id) && (
                        <p className="text-amber-700">
                          该用例同时存在执行记录，计划与报告不一致。
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details className="group/reason rounded-lg border border-border">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3.5 text-xs font-medium hover:bg-muted/30 [&::-webkit-details-marker]:hidden">
                原始选用依据
                <span className="text-[11px] font-normal text-muted-foreground">
                  Agent 说明与版本来源
                </span>
                <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-open/reason:rotate-180" />
              </summary>
              <dl className="flex flex-col gap-5 border-t border-border px-4 py-4">
                {[
                  ['测试范围', scope || '该报告未记录整体选用理由。'],
                  ...(analysis?.action_decision
                    ? [['运维 / 故障安排', analysis.action_decision]]
                    : []),
                  ...(model.inventory?.source
                    ? [['候选目录来源', model.inventory.source]]
                    : []),
                  ...(plan?.verification_base_commit
                    ? [['验证资产基点', plan.verification_base_commit]]
                    : []),
                  [
                    '目录完整性',
                    model.inventory?.complete
                      ? '已回传该来源的完整候选目录。'
                      : '此记录未回传完整候选目录，不能据此计算上游场景覆盖率。',
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col gap-2">
                    <dt className="text-xs font-medium text-muted-foreground">
                      {label}
                    </dt>
                    <dd className="max-w-[90ch] text-sm leading-7 whitespace-pre-line wrap-anywhere">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>
        </div>
      </div>
      <div className="border-t border-border px-4 py-4 @lg:px-5">
        <h3 className="text-sm font-semibold">
          {model.groups.size} 个用例 · {model.rows.length} 项执行
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          展开用例，查看选用依据及各阶段、SDK、测试机的实际结果。
        </p>
        <div className="mt-4">
          <VerificationFilters
            search={search}
            onSearch={setSearch}
            stage={phase}
            stages={model.phases.map((value) => ({
              value,
              label: phaseLabel(value),
            }))}
            onStage={setPhase}
            facets={[
              {
                id: 'sdk',
                label: 'SDK 版本',
                value: sdk,
                options: model.sdks.map((value) => ({ value, label: value })),
              },
            ]}
            onFacet={(_, value) => setSdk(value)}
            onResetFacets={() => setSdk('')}
            issuesOnly={issuesOnly}
            issues={model.rows.filter(hasIssue).length}
            onIssuesOnly={setIssuesOnly}
          >
            当前显示 {groups.length} 个用例 ·{' '}
            {groups.reduce((n, g) => n + g.visible.length, 0)} 项执行
          </VerificationFilters>
        </div>
      </div>
      <div className="max-h-[40rem] overflow-y-auto border-t border-border">
        {groups.map((group) => {
          const ordered = [...group.visible].sort(
            (a, b) =>
              phaseOrder(a.phase) - phaseOrder(b.phase) ||
              a.sdkName.localeCompare(b.sdkName) ||
              (a.meta_mode ?? '').localeCompare(b.meta_mode ?? ''),
          );
          const failures = group.visible.filter(
            (r) =>
              r.status === 'failed' ||
              r.status === 'error' ||
              (r.failed_iterations ?? 0) > 0,
          ).length;
          const passed = group.visible.every(
            (r) => r.status === 'passed' || r.status === 'pass',
          );
          return (
            <details
              key={group.key}
              className="group/case border-b border-border last:border-b-0"
            >
              <summary className="flex cursor-pointer list-none items-start gap-3 px-4 py-3.5 hover:bg-muted/30 @lg:px-5 [&::-webkit-details-marker]:hidden">
                <ChevronDown className="mt-1 size-4 shrink-0 text-muted-foreground group-open/case:rotate-180" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium leading-6 wrap-anywhere">
                    {group.rows[0].title || group.key}
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground wrap-anywhere">
                    {group.key}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {[...new Set(ordered.map((r) => phaseLabel(r.phase)))].join(
                      ' / ',
                    )}{' '}
                    · {group.visible.length} 项执行
                    {group.visible.length !== group.rows.length &&
                      `（共 ${group.rows.length} 项）`}
                  </p>
                </div>
                <span
                  className={`mt-1 shrink-0 rounded-full px-2 py-1 text-[11px] ${failures ? 'bg-destructive/10 text-destructive' : passed ? 'bg-emerald-50 text-emerald-800' : 'bg-muted text-muted-foreground'}`}
                >
                  {failures
                    ? `${failures} 项失败`
                    : passed
                      ? '筛选内已回传记录均通过'
                      : '查看状态'}
                </span>
              </summary>
              <div className="border-t border-border bg-muted/20 px-4 py-3 @lg:px-5">
                <p className="text-xs leading-6 wrap-anywhere">
                  <span className="font-medium">选用依据：</span>
                  {caseRationale(group.key, execution)}
                </p>
              </div>
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/30 text-muted-foreground">
                    <tr>
                      {[
                        '阶段',
                        'SDK / 测试机',
                        'Pool / Meta 模式',
                        '状态',
                        '执行指标',
                      ].map((label) => (
                        <th
                          key={label}
                          scope="col"
                          className="px-4 py-2 font-medium whitespace-nowrap"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {ordered.map((row, index) => (
                      <tr key={`${row.id}-${index}`}>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {phaseLabel(row.phase)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p>{row.sdkName}</p>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {row.driverName}
                          </p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p>{row.pool || '未记录'}</p>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {row.meta_mode || '未记录'}
                          </p>
                        </td>
                        <td className="min-w-24 max-w-80 px-4 py-3">
                          <span
                            className={
                              row.status === 'failed' || row.status === 'error'
                                ? 'text-destructive'
                                : ''
                            }
                          >
                            {statusLabel(row.status)}
                          </span>
                          {row.error_message && (
                            <p className="mt-1 leading-5 wrap-anywhere text-destructive">
                              {row.error_message}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                          {row.ops_count == null &&
                          row.p99_latency_ms == null ? (
                            '未采集'
                          ) : (
                            <details>
                              <summary className="cursor-pointer">查看</summary>
                              <p>
                                框架累计：
                                {row.ops_count?.toLocaleString() ?? '未采集'}
                              </p>
                              <p>
                                用例 P99：
                                {row.p99_latency_ms == null
                                  ? '未采集'
                                  : `${row.p99_latency_ms.toFixed(1)} ms`}
                              </p>
                            </details>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
        {!groups.length && (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">
            没有符合当前筛选条件的执行记录。
          </p>
        )}
      </div>
    </section>
  );
}
