import type { VerificationRunRecord } from './steer-client';

export type VerificationCase = NonNullable<
  VerificationRunRecord['executionJson']['cases']
>[number];
export type CaseExecution = VerificationCase & {
  caseKey: string;
  phase: string;
  sdkName: string;
  driverName: string;
};
export const phaseLabel = (phase: string) =>
  ({
    before: '前置检查',
    resident: '常驻流量',
    after: '最终验收',
    unknown: '阶段未记录',
  })[phase] ?? phase;
export const phaseOrder = (phase: string) =>
  ({ before: 0, resident: 1, after: 2 })[phase] ?? 3;

export function caseExecution(
  row: VerificationCase,
  index: number,
): CaseExecution {
  // Older runners encode dimensions in the ID instead of dedicated fields.
  // Parse only that documented shape; missing metadata remains unknown.
  const legacy =
    /^(.*?)@([^\x5b\x5d]+)\[([^@\]]+)@([^\]]+)\](?::([^:]+))?$/.exec(
      row.id ?? '',
    );
  return {
    ...row,
    caseKey: row.case_id || legacy?.[1] || row.id || `unidentified-${index}`,
    phase: row.execution_phase || legacy?.[5] || 'unknown',
    sdkName: row.sdk || legacy?.[3] || 'SDK 未记录',
    driverName: row.driver || legacy?.[4] || '测试机未记录',
  };
}

export function caseStructure(
  execution: VerificationRunRecord['executionJson'],
) {
  const rows = (execution.cases ?? []).map(caseExecution);
  const plan = execution.verification_plan;
  const groups = new Map<string, CaseExecution[]>();
  for (const row of rows)
    groups.set(row.caseKey, [...(groups.get(row.caseKey) ?? []), row]);
  const selected = new Set(Object.values(plan?.case_sets ?? {}).flat());
  const inventory = plan?.analysis?.case_inventory;
  const excluded = new Map<
    string,
    { id: string; reason?: string; source?: string; decision?: string }
  >();
  for (const item of plan?.analysis?.excluded_cases ?? [])
    excluded.set(item.id, item);
  for (const item of inventory?.cases ?? []) {
    if (item.decision !== 'selected')
      excluded.set(item.id, { ...item, source: inventory?.source });
  }
  const phases = [
    ...new Set([
      ...Object.keys(plan?.case_sets ?? {}),
      ...rows.map((row) => row.phase),
    ]),
  ].sort((a, b) => phaseOrder(a) - phaseOrder(b) || a.localeCompare(b));
  return {
    rows,
    groups,
    selected,
    excluded: [...excluded.values()],
    inventory,
    phases,
    sdks: [...new Set(rows.map((row) => row.sdkName))].sort(),
    missing: [...selected].filter((id) => !groups.has(id)),
    inventoryCount: inventory?.complete
      ? new Set(inventory.cases.map((item) => item.id)).size
      : undefined,
  };
}

export function caseRationale(
  id: string,
  execution: VerificationRunRecord['executionJson'],
) {
  const plan = execution.verification_plan;
  const explicit = plan?.analysis?.case_inventory?.cases.find(
    (item) => item.id === id,
  )?.reason;
  if (explicit) return explicit;
  const generated = plan?.generated_cases?.find((item) => item.id === id);
  if (generated?.purpose) return `本次新增 / 增强：${generated.purpose}`;
  const coverage = plan?.coverage
    ?.filter((item) => item.case_ids?.includes(id))
    .map((item) => item.behavior);
  if (coverage?.length) return `覆盖行为：${coverage.join('；')}`;
  const phases = Object.entries(plan?.case_sets ?? {})
    .filter(([, ids]) => ids.includes(id))
    .map(([phase]) => phaseLabel(phase));
  return phases.length
    ? `实验计划指定用于${phases.join('、')}；未记录单独选用理由，可参考本次整体选用依据。`
    : '此历史报告未记录选用依据。';
}
