// Declarative Skill capability and run contracts. No executable UI definitions.
export type VerificationDefinition = {
  id: string;
  label: string;
  description?: string;
};
export type VerificationManifest = {
  schema_version: 'steer.verification.skill.v1';
  id: string;
  name: string;
  version: string;
  description: string;
  capabilities: VerificationDefinition[];
  stages: (VerificationDefinition & { kind?: 'gate' | 'workload' })[];
  dimensions: VerificationDefinition[];
  metrics: (VerificationDefinition & {
    unit?: string;
    scope?: 'summary' | 'result' | 'both';
  })[];
  matrix_dimension?: string;
};
export type VerificationCoordinate = {
  case_id: string;
  stage_id: string;
  dimensions: Record<string, string>;
};
export type VerificationEvidenceStatus =
  | 'passed'
  | 'failed'
  | 'incomplete'
  | 'observed';
export type VerificationWindow = {
  id: string;
  label: string;
  kind: 'observation' | 'action';
  status: VerificationEvidenceStatus;
  elapsed_sec?: number;
  minimum_sec?: number;
};
export type VerificationWindowEvidence = {
  window_id: string;
  groups: {
    label: string;
    kind: 'role' | 'check' | 'window';
    status: VerificationEvidenceStatus;
    detail?: string;
    final_status?: Exclude<VerificationEvidenceStatus, 'observed'>;
    checks: { label: string; actual: number | null; minimum?: number }[];
  }[];
};
export type VerificationTimingSegment = {
  id: string;
  label: string;
  stage_id?: string;
  started_at?: number;
  finished_at?: number;
  duration_sec?: number;
  clock_host?: string;
};
export type VerificationEvidenceReference = {
  id: string;
  label?: string;
  host?: string;
  locator?: string;
  artifact_name?: string;
};
export type VerificationResult = VerificationCoordinate & {
  id: string;
  title: string;
  status: 'passed' | 'failed' | 'error' | 'skipped' | 'cancelled' | 'running';
  metrics: Record<string, number | null>;
  evidence?: VerificationWindowEvidence[];
  error?: string;
  started_at?: number;
  finished_at?: number;
  duration_sec?: number;
  source?: string;
  operations?: string[];
  evidence_ref_ids?: string[];
};
export type VerificationProtocol = {
  schema_version: 'steer.verification.run.v1';
  manifest: VerificationManifest;
  asset_revision: string;
  plan: {
    summary: string;
    stages: {
      id: string;
      reason: string;
      case_ids: string[];
      capability_ids: string[];
    }[];
    selection: {
      case_id: string;
      title?: string;
      decision: 'selected' | 'excluded' | 'unavailable';
      reason: string;
    }[];
    inventory: { source: string; complete: boolean };
    coverage: {
      status: 'pass' | 'fail' | 'incomplete';
      errors: string[];
      scope_complete?: boolean;
      skipped?: Array<{
        id: string;
        behavior: string;
        changed_files?: string[];
        skip_reason: string;
        test_suggestion: string;
        alternatives_considered: string[];
      }>;
    };
    expected_results?: VerificationCoordinate[];
  };
  results: VerificationResult[];
  metrics: Record<string, number | null>;
  windows?: VerificationWindow[];
  metric_sources?: Record<string, string>;
  timing?: { segments: VerificationTimingSegment[] };
  evidence_refs?: VerificationEvidenceReference[];
};
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0;
const list = (v: unknown): v is unknown[] => Array.isArray(v);
const strings = (v: unknown): v is string[] => list(v) && v.every(text);
const identifiers = (items: unknown, name: string): Set<string> => {
  if (!list(items) || items.length > 128)
    throw new Error(`${name} 必须是最多 128 项的列表`);
  const ids = new Set<string>();
  for (const item of items) {
    if (
      !object(item) ||
      !text(item.id) ||
      !/^[a-z][a-z0-9_.-]{0,63}$/.test(item.id) ||
      !text(item.label) ||
      ids.has(item.id) ||
      (item.description !== undefined && typeof item.description !== 'string')
    )
      throw new Error(`${name} 存在无效或重复定义`);
    ids.add(item.id);
  }
  return ids;
};
function validateManifest(
  value: unknown,
): asserts value is VerificationManifest {
  if (!object(value) || value.schema_version !== 'steer.verification.skill.v1')
    throw new Error('不支持的能力声明版本');
  if (![value.id, value.name, value.version, value.description].every(text))
    throw new Error('能力声明缺少名称、版本或说明');
  identifiers(value.capabilities, 'capabilities');
  const stages = identifiers(value.stages, 'stages');
  if (!stages.size) throw new Error('能力声明需要至少一个阶段');
  for (const stage of value.stages as Record<string, unknown>[])
    if (
      stage.kind !== undefined &&
      stage.kind !== 'gate' &&
      stage.kind !== 'workload'
    )
      throw new Error('阶段用途无效');
  const dimensions = identifiers(value.dimensions, 'dimensions');
  identifiers(value.metrics, 'metrics');
  for (const metric of value.metrics as Record<string, unknown>[])
    if (
      (metric.unit !== undefined && typeof metric.unit !== 'string') ||
      (metric.scope !== undefined &&
        (typeof metric.scope !== 'string' ||
          !['summary', 'result', 'both'].includes(metric.scope)))
    )
      throw new Error('指标单位必须是文本');
  if (
    value.matrix_dimension !== undefined &&
    (!text(value.matrix_dimension) || !dimensions.has(value.matrix_dimension))
  )
    throw new Error('矩阵维度未声明');
}
export function parseVerificationManifest(value: unknown): {
  value?: VerificationManifest;
  error?: string;
} {
  try {
    validateManifest(value);
    return { value };
  } catch (e) {
    return { error: e instanceof Error ? e.message : '能力声明无效' };
  }
}
export function parseVerificationProtocol(value: unknown): {
  value?: VerificationProtocol;
  error?: string;
} {
  try {
    if (!object(value) || value.schema_version !== 'steer.verification.run.v1')
      throw new Error('不支持的运行报告版本');
    validateManifest(value.manifest);
    if (!text(value.asset_revision) || !object(value.plan))
      throw new Error('缺少验证资产版本或运行计划');
    const { manifest, plan } = value;
    if (
      typeof plan.summary !== 'string' ||
      !list(plan.stages) ||
      !list(plan.selection) ||
      !object(plan.inventory) ||
      !text(plan.inventory.source) ||
      typeof plan.inventory.complete !== 'boolean' ||
      !object(plan.coverage) ||
      !['pass', 'fail', 'incomplete'].includes(String(plan.coverage.status)) ||
      !list(plan.coverage.errors) ||
      !plan.coverage.errors.every((e) => typeof e === 'string')
    )
      throw new Error('运行计划或覆盖证据无效');
    if (
      plan.coverage.scope_complete !== undefined &&
      typeof plan.coverage.scope_complete !== 'boolean'
    )
      throw new Error('验证范围标记无效');
    if (plan.coverage.skipped !== undefined) {
      if (
        !list(plan.coverage.skipped) ||
        (plan.coverage.skipped.length > 0 &&
          plan.coverage.scope_complete === true)
      )
        throw new Error('跳过的风险不能算作完整覆盖');
      for (const risk of plan.coverage.skipped) {
        if (
          !object(risk) ||
          !text(risk.id) ||
          !text(risk.behavior) ||
          !text(risk.skip_reason) ||
          !text(risk.test_suggestion) ||
          !list(risk.alternatives_considered) ||
          risk.alternatives_considered.length === 0 ||
          !risk.alternatives_considered.every(text) ||
          (risk.changed_files !== undefined &&
            (!list(risk.changed_files) || !risk.changed_files.every(text)))
        )
          throw new Error('跳过风险须说明原因、替代方式和测试建议');
      }
    }
    const stages = new Set(manifest.stages.map((s) => s.id));
    const capabilities = new Set(manifest.capabilities.map((c) => c.id));
    const dimensions = new Set(manifest.dimensions.map((d) => d.id));
    const metrics = new Set(manifest.metrics.map((m) => m.id));
    const selections = new Set<string>();
    const selected = new Set<string>();
    for (const row of plan.selection) {
      if (
        !object(row) ||
        !text(row.case_id) ||
        selections.has(row.case_id) ||
        !['selected', 'excluded', 'unavailable'].includes(
          String(row.decision),
        ) ||
        !text(row.reason) ||
        (row.title !== undefined && typeof row.title !== 'string')
      )
        throw new Error('用例选择缺少理由或存在重复');
      selections.add(row.case_id);
      if (row.decision === 'selected') selected.add(row.case_id);
    }
    const planned = new Map<string, Set<string>>();
    for (const stage of plan.stages) {
      if (
        !object(stage) ||
        !text(stage.id) ||
        !stages.has(stage.id) ||
        planned.has(stage.id) ||
        !text(stage.reason) ||
        !strings(stage.case_ids) ||
        !strings(stage.capability_ids) ||
        stage.capability_ids.some((c) => !capabilities.has(c)) ||
        stage.case_ids.some((c) => !selected.has(c)) ||
        new Set(stage.case_ids).size !== stage.case_ids.length ||
        new Set(stage.capability_ids).size !== stage.capability_ids.length
      )
        throw new Error('计划引用了未知阶段、能力或未选用例');
      planned.set(stage.id, new Set(stage.case_ids));
    }
    const validMetrics = (v: unknown) =>
      object(v) &&
      Object.entries(v).every(
        ([k, n]) =>
          metrics.has(k) &&
          (n === null || (typeof n === 'number' && Number.isFinite(n))),
      );
    if (!list(value.results) || !validMetrics(value.metrics))
      throw new Error('结果或汇总指标无效');
    const validDimensions = (v: unknown): v is Record<string, string> =>
      object(v) &&
      Object.entries(v).every(
        ([id, entry]) => dimensions.has(id) && typeof entry === 'string',
      );
    if (plan.expected_results !== undefined) {
      if (!list(plan.expected_results)) throw new Error('应验组合必须是列表');
      const keys = new Set<string>();
      for (const row of plan.expected_results) {
        if (
          !object(row) ||
          !text(row.case_id) ||
          !text(row.stage_id) ||
          !planned.get(row.stage_id)?.has(row.case_id) ||
          !validDimensions(row.dimensions)
        )
          throw new Error('应验组合引用了未知维度或计划用例');
        const key = verificationCoordinateKey({
          case_id: row.case_id,
          stage_id: row.stage_id,
          dimensions: row.dimensions,
        });
        if (keys.has(key)) throw new Error('应验组合重复');
        keys.add(key);
      }
    }
    const windows = validateWindows(value.windows);
    const ids = new Set<string>();
    for (const row of value.results) {
      if (
        !object(row) ||
        !text(row.id) ||
        ids.has(row.id) ||
        !text(row.case_id) ||
        !text(row.title) ||
        !text(row.stage_id) ||
        !planned.get(row.stage_id)?.has(row.case_id) ||
        ![
          'passed',
          'failed',
          'error',
          'skipped',
          'cancelled',
          'running',
        ].includes(String(row.status)) ||
        !validDimensions(row.dimensions) ||
        !validMetrics(row.metrics) ||
        (row.error !== undefined && typeof row.error !== 'string')
      )
        throw new Error('执行记录有重复 ID、非法值或未声明的维度 / 阶段');
      ids.add(row.id);
      validateWindowEvidence(row.evidence, windows);
    }
    const summary = value.metrics as Record<string, unknown>;
    if (
      value.metric_sources !== undefined &&
      (!object(value.metric_sources) ||
        !Object.entries(value.metric_sources).every(
          ([id, row]) =>
            metrics.has(id) &&
            text(row) &&
            ids.has(row) &&
            typeof summary[id] === 'number',
        ))
    )
      throw new Error('汇总指标的来源记录无效');
    return { value: value as unknown as VerificationProtocol };
  } catch (e) {
    return { error: e instanceof Error ? e.message : '运行报告无效' };
  }
}

const nonnegative = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;
const evidenceStatuses = ['passed', 'failed', 'incomplete', 'observed'];
function validateWindows(value: unknown) {
  const ids = new Set<string>();
  if (value === undefined) return ids;
  if (!list(value)) throw new Error('观察窗口必须是列表');
  for (const row of value) {
    if (
      !object(row) ||
      !text(row.id) ||
      ids.has(row.id) ||
      !text(row.label) ||
      (row.kind !== 'action' && row.kind !== 'observation') ||
      !evidenceStatuses.includes(String(row.status)) ||
      (row.elapsed_sec !== undefined && !nonnegative(row.elapsed_sec)) ||
      (row.minimum_sec !== undefined && !nonnegative(row.minimum_sec))
    )
      throw new Error('观察窗口数据无效');
    ids.add(row.id);
  }
  return ids;
}

function validateWindowEvidence(value: unknown, windows: Set<string>) {
  if (value === undefined) return;
  if (!list(value)) throw new Error('覆盖证据必须是列表');
  const used = new Set<string>();
  for (const entry of value) {
    if (
      !object(entry) ||
      !text(entry.window_id) ||
      !windows.has(entry.window_id) ||
      used.has(entry.window_id) ||
      !list(entry.groups) ||
      !entry.groups.length
    )
      throw new Error('覆盖证据引用了未知或重复的窗口');
    used.add(entry.window_id);
    for (const group of entry.groups) {
      if (
        !object(group) ||
        !text(group.label) ||
        (group.detail !== undefined && typeof group.detail !== 'string') ||
        !list(group.checks)
      )
        throw new Error('覆盖证据缺少有效的行为或实测值');
      if (group.kind === 'window') {
        if (
          group.status !== 'failed' ||
          !text(group.detail) ||
          group.checks.length > 0 ||
          group.final_status !== undefined
        )
          throw new Error('窗口采集失败须提供错误说明');
        continue;
      }
      if (
        (group.kind !== 'role' && group.kind !== 'check') ||
        !evidenceStatuses.includes(String(group.status)) ||
        (group.final_status !== undefined &&
          (typeof group.final_status !== 'string' ||
            !['passed', 'failed', 'incomplete'].includes(
              group.final_status,
            ))) ||
        !group.checks.length ||
        !group.checks.every(
          (check) =>
            object(check) &&
            text(check.label) &&
            (check.actual === null || nonnegative(check.actual)) &&
            (check.minimum === undefined || nonnegative(check.minimum)),
        )
      )
        throw new Error('覆盖证据缺少有效的行为或实测值');
    }
  }
}

export function verificationCoordinateKey(row: VerificationCoordinate) {
  return JSON.stringify([
    row.stage_id,
    row.case_id,
    Object.entries(row.dimensions).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

export type VerificationExecutionStatus =
  | VerificationResult['status']
  | 'missing'
  | 'conflict'
  | 'unexpected'
  | 'incomplete';
export type VerificationExecution = VerificationCoordinate & {
  id: string;
  title: string;
  status: VerificationExecutionStatus;
  required: boolean;
  results: VerificationResult[];
};

// Dimensions belong to the stages that actually declare coordinates using
// them. A missing value within such a stage remains missing evidence.
export function verificationStageDimensions(
  p: VerificationProtocol,
  stageId: string,
) {
  const coordinates = [...(p.plan.expected_results ?? []), ...p.results].filter(
    (row) => row.stage_id === stageId,
  );
  return p.manifest.dimensions.filter((dimension) =>
    coordinates.some((row) => dimension.id in row.dimensions),
  );
}

export function verificationDimensionValue(
  p: VerificationProtocol,
  row: VerificationCoordinate,
  dimensionId: string,
) {
  if (row.dimensions[dimensionId] !== undefined)
    return row.dimensions[dimensionId];
  return verificationStageDimensions(p, row.stage_id).some(
    (dimension) => dimension.id === dimensionId,
  )
    ? '未记录'
    : '—';
}

export function verificationStageAxis(
  p: VerificationProtocol,
  stageId: string,
) {
  const dimensions = verificationStageDimensions(p, stageId);
  return (
    dimensions.find(
      (dimension) => dimension.id === p.manifest.matrix_dimension,
    ) ??
    dimensions.find((dimension) => {
      const values = new Set(
        [...(p.plan.expected_results ?? []), ...p.results]
          .filter((row) => row.stage_id === stageId)
          .map((row) => row.dimensions[dimension.id])
          .filter(Boolean),
      );
      return values.size > 1;
    }) ??
    dimensions[0]
  );
}

export function verificationExecutions(
  p: VerificationProtocol,
): VerificationExecution[] {
  const results = new Map<string, VerificationResult[]>();
  const observationIds = new Set(
    p.windows
      ?.filter((window) => window.kind === 'observation')
      .map((window) => window.id),
  );
  const resultStatus = (r: VerificationResult): VerificationExecutionStatus => {
    if (r.status !== 'passed') return r.status;
    const group =
      r.evidence
        ?.filter((entry) => observationIds.has(entry.window_id))
        .flatMap((entry) => entry.groups) ?? [];
    if (group.some((g) => g.status === 'failed' || g.final_status === 'failed'))
      return 'failed';
    if (
      group.some(
        (g) => g.status === 'incomplete' || g.final_status === 'incomplete',
      )
    )
      return 'incomplete';
    return 'passed';
  };
  for (const r of p.results) {
    const key = verificationCoordinateKey(r);
    const group = results.get(key) ?? [];
    group.push(r);
    results.set(key, group);
  }
  const planned = new Map(
    p.plan.selection.map((entry) => [entry.case_id, entry.title]),
  );
  const required: VerificationExecution[] = (p.plan.expected_results ?? []).map(
    (row) => {
      const key = verificationCoordinateKey(row);
      const matched = results.get(key) ?? [];
      results.delete(key);
      return {
        ...row,
        id: key,
        title: matched[0]?.title ?? planned.get(row.case_id) ?? row.case_id,
        status:
          matched.length === 0
            ? 'missing'
            : matched.length > 1
              ? 'conflict'
              : resultStatus(matched[0]),
        required: true,
        results: matched,
      };
    },
  );
  return [
    ...required,
    ...[...results.values()].flat().map((r) => ({
      ...r,
      id: `reported:${r.id}`,
      status: p.plan.expected_results
        ? ('unexpected' as const)
        : resultStatus(r),
      required: false,
      results: [r],
    })),
  ];
}

export function verificationExecutionCounts(rows: VerificationExecution[]) {
  const count = (status: VerificationExecutionStatus) =>
    rows.filter((row) => row.status === status).length;
  return {
    expected: rows.filter((row) => row.required).length,
    received: rows.reduce((sum, row) => sum + row.results.length, 0),
    passed: count('passed'),
    failed: count('failed') + count('error'),
    skipped: count('skipped'),
    missing: count('missing'),
    incomplete: count('incomplete') + count('cancelled') + count('running'),
    conflicting: count('conflict') + count('unexpected'),
  };
}
