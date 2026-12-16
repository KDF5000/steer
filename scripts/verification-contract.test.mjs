import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const code = ts.transpileModule(
  await readFile(
    new URL('../lib/verification-contract.ts', import.meta.url),
    'utf8',
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  },
).outputText;
const {
  parseVerificationProtocol: parse,
  parseVerificationManifest,
  verificationExecutions,
  verificationExecutionCounts,
  verificationStageDimensions,
  verificationDimensionValue,
  verificationStageAxis,
} = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);
const sample = JSON.parse(
  await readFile(
    new URL('../docs/verification/examples/browser-run.json', import.meta.url),
    'utf8',
  ),
);
test('non-storage report uses arbitrary dimensions and metrics', () => {
  assert.equal(parse(sample).error, undefined);
  assert.deepEqual(
    parse(sample).value.results.map((r) => r.dimensions.browser),
    ['Chromium', 'Firefox', 'WebKit'],
  );
});
test('documented unverified risks remain outside passed execution counts', () => {
  const p = structuredClone(sample);
  p.plan.coverage.scope_complete = false;
  p.plan.coverage.skipped = [
    {
      id: 'risk_lease',
      behavior: '内部时序',
      skip_reason: '本轮端到端无法观察',
      alternatives_considered: ['隔离集成环境未就绪'],
      test_suggestion: '补充隔离切主测试',
    },
  ];
  const parsed = parse(p);
  assert.equal(parsed.error, undefined);
  assert.equal(
    parsed.value.plan.coverage.skipped[0].test_suggestion,
    '补充隔离切主测试',
  );
  assert.equal(parsed.value.results.length, sample.results.length);
  p.plan.coverage.scope_complete = true;
  assert.ok(parse(p).error);
  p.plan.coverage.scope_complete = false;
  p.plan.coverage.skipped[0].test_suggestion = '';
  assert.ok(parse(p).error);
});
test('third SDK needs only a declared dimension and another result value', () => {
  const p = structuredClone(sample);
  p.manifest.dimensions = [{ id: 'sdk', label: 'SDK' }];
  p.manifest.matrix_dimension = 'sdk';
  p.results.forEach(
    (r, i) => (r.dimensions = { sdk: ['1.5', '2.0', '3.0'][i] }),
  );
  assert.equal(parse(p).error, undefined);
});
test('malformed and unsupported reports fail explicitly', () => {
  for (const mutate of [
    (p) => (p.schema_version = 'v999'),
    (p) => p.results.push(p.results[0]),
    (p) => (p.results[0].dimensions.unknown = 'value'),
    (p) => (p.results[0].metrics.requests = '30'),
    (p) => (p.results[0].stage_id = 'unknown'),
    (p) => (p.plan.selection[0].reason = ''),
    (p) => (p.plan.selection[0].decision = 'excluded'),
    (p) => (p.metrics.undeclared = 1),
    (p) => p.manifest.dimensions.push(p.manifest.dimensions[0]),
  ]) {
    const p = structuredClone(sample);
    mutate(p);
    assert.ok(parse(p).error);
  }
  assert.ok(parse(null).error);
  assert.ok(parseVerificationManifest({}).error);
});
const plannedSample = () => {
  const p = structuredClone(sample);
  p.plan.expected_results = p.results.map(
    ({ case_id, stage_id, dimensions }) => ({
      case_id,
      stage_id,
      dimensions: structuredClone(dimensions),
    }),
  );
  return p;
};

test('missing and skipped combinations remain in the expected denominator', () => {
  const p = plannedSample();
  p.results[1].status = 'skipped';
  p.results.pop();
  p.results[0].dimensions = { os: 'Linux', browser: 'Chromium' };
  const rows = verificationExecutions(parse(p).value);
  assert.deepEqual(
    rows.map(({ status }) => status),
    ['passed', 'skipped', 'missing'],
  );
  assert.equal(rows[2].dimensions.browser, 'WebKit');
  assert.deepEqual(verificationExecutionCounts(rows), {
    expected: 3,
    received: 2,
    passed: 1,
    missing: 1,
    skipped: 1,
    failed: 0,
    incomplete: 0,
    conflicting: 0,
  });
});

test('duplicate and unexpected rows never satisfy planned coverage', () => {
  const p = plannedSample();
  p.results[2].dimensions = { browser: 'Unknown', os: 'Linux' };
  p.results.push({ ...p.results[0], id: 'duplicated-Chromium' });
  const counts = verificationExecutionCounts(
    verificationExecutions(parse(p).value),
  );
  assert.equal(counts.passed, 1);
  assert.equal(counts.missing, 1);
  assert.equal(counts.conflicting, 2);
});

test('historical result rows do not imply an expected matrix', () => {
  const p = parse(sample).value;
  assert.equal(p.plan.expected_results, undefined);
  assert.deepEqual(verificationExecutionCounts(verificationExecutions(p)), {
    expected: 0,
    received: 3,
    passed: 3,
    missing: 0,
    skipped: 0,
    failed: 0,
    incomplete: 0,
    conflicting: 0,
  });
});

test('observation and terminal evidence remain distinct from in-action telemetry', () => {
  const p = plannedSample();
  p.windows = [
    {
      id: 'upgrade',
      label: '升级期间',
      kind: 'action',
      status: 'passed',
      elapsed_sec: 25,
    },
    {
      id: 'observe',
      label: '恢复观察',
      kind: 'observation',
      status: 'incomplete',
      elapsed_sec: 15,
      minimum_sec: 30,
    },
  ];
  p.metric_sources = { requests: p.results[0].id };
  p.results[0].evidence = [
    {
      window_id: 'observe',
      groups: [
        {
          label: 'Reader',
          kind: 'role',
          status: 'passed',
          final_status: 'incomplete',
          checks: [{ label: '读回', actual: 1, minimum: 1 }],
        },
      ],
    },
  ];
  p.results[1].evidence = [
    {
      window_id: 'upgrade',
      groups: [
        {
          label: 'Reader',
          kind: 'role',
          status: 'observed',
          checks: [{ label: '读回', actual: 0 }],
        },
      ],
    },
  ];
  const parsed = parse(p);
  assert.equal(parsed.error, undefined);
  assert.deepEqual(
    verificationExecutions(parsed.value).map(({ status }) => status),
    ['incomplete', 'passed', 'passed'],
  );
  p.results[0].evidence[0].window_id = 'unknown';
  assert.ok(parse(p).error);
});

test('an action-window collection failure does not invalidate the run report', () => {
  const p = plannedSample();
  p.windows = [
    { id: 'upgrade', label: '升级期间', kind: 'action', status: 'passed' },
  ];
  const result = p.results[0];
  result.status = 'failed';
  const group = {
    label: '动作窗口',
    kind: 'window',
    status: 'failed',
    detail: '采集前用例已经退出',
    checks: [],
  };
  result.evidence = [{ window_id: 'upgrade', groups: [group] }];
  p.timing = {
    segments: [
      { id: 'upgrade', label: '升级期间', started_at: 1, finished_at: 2 },
    ],
  };
  const parsed = parse(p);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.value.timing.segments[0].finished_at, 2);
  assert.equal(verificationExecutions(parsed.value)[0].status, 'failed');
  group.detail = '';
  assert.ok(parse(p).error);
  group.detail = '采集前用例已经退出';
  group.status = 'passed';
  assert.ok(parse(p).error);
});

test('invalid and duplicate expectations cannot be shown as evidence', () => {
  const p = plannedSample();
  p.plan.expected_results.push(p.plan.expected_results[1]);
  assert.ok(parse(p).error);
  p.plan.expected_results.pop();
  p.plan.expected_results[0].dimensions.unknown = 'invalid';
  assert.ok(parse(p).error);
});

test('missing metrics remain unknown, excluded cases are not results', () => {
  const p = structuredClone(sample);
  p.metrics.requests = null;
  assert.equal(parse(p).value.metrics.requests, null);
  assert.equal(
    parse(p).value.results.some((r) => r.case_id === 'device_login'),
    false,
  );
});

test('stage-specific dimensions keep direct API tests outside the SDK axis', () => {
  const p = structuredClone(sample);
  p.manifest.dimensions = [
    { id: 'sdk', label: 'SDK' },
    { id: 'pool', label: '测试池' },
  ];
  p.manifest.matrix_dimension = 'sdk';
  p.results = [
    { stage_id: 'sdk-flow', case_id: 'a', dimensions: { sdk: '1.5' } },
    { stage_id: 'sdk-flow', case_id: 'b', dimensions: {} },
    { stage_id: 'direct-api', case_id: 'c', dimensions: { pool: 'public' } },
    { stage_id: 'direct-api', case_id: 'c', dimensions: { pool: 'public1' } },
  ];
  assert.deepEqual(
    verificationStageDimensions(p, 'direct-api').map((d) => d.id),
    ['pool'],
  );
  assert.equal(verificationStageAxis(p, 'direct-api').id, 'pool');
  assert.equal(verificationStageAxis(p, 'sdk-flow').id, 'sdk');
  assert.equal(verificationDimensionValue(p, p.results[2], 'sdk'), '—');
  assert.equal(verificationDimensionValue(p, p.results[1], 'sdk'), '未记录');
  p.plan.expected_results = [
    { stage_id: 'planned-only', case_id: 'd', dimensions: { sdk: '2.0' } },
  ];
  assert.equal(verificationStageAxis(p, 'planned-only').id, 'sdk');
  assert.deepEqual(verificationStageDimensions(p, 'empty'), []);
});
