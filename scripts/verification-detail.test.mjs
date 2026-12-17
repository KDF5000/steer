import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const compile = async (file) =>
  ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
const contractURL = `data:text/javascript;base64,${Buffer.from(await compile('../lib/verification-contract.ts')).toString('base64')}`;
const code = (await compile('../lib/verification-detail.ts')).replace(
  "'./verification-contract'",
  JSON.stringify(contractURL),
);
const {
  detailCases,
  detailCategories,
  detailPage,
  detailResultGroup,
  detailTimeline,
  detailDuration,
  measuredInterval,
  evidenceURL,
} = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);
const sample = JSON.parse(
  await readFile(
    new URL('../docs/verification/examples/browser-run.json', import.meta.url),
    'utf8',
  ),
);
const run = { executionJson: {}, triageJson: {}, status: 'passed' };
test('missing clocks are not inferred from cumulative duration', () => {
  assert.deepEqual(measuredInterval(undefined, undefined), {
    startedAt: undefined,
    finishedAt: undefined,
  });
  assert.equal(measuredInterval(10, 9).finishedAt, undefined);
  assert.equal(measuredInterval(NaN, 10).startedAt, undefined);
  const p = structuredClone(sample);
  p.results[0].duration_sec = 20;
  const rows = detailCases(run, p);
  assert.equal(rows[0].seconds, 20);
  assert.equal(rows[0].startedAt, undefined);
  assert.equal(detailDuration(undefined), '未记录');
  assert.equal(detailDuration(0), '0 ms');
});
test('timeline preserves overlapping groups and never sums case times', () => {
  const p = structuredClone(sample);
  p.results.forEach((r, i) => {
    r.started_at = 100 + i;
    r.finished_at = 120 + i;
    r.duration_sec = 10;
  });
  const entries = detailTimeline(detailCases(run, p), p);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].seconds, 20);
  assert(entries[1].startedAt < entries[0].finishedAt);
});
test('SDK duration fallback and runtime version are matched to the same driver', () => {
  const p = structuredClone(sample);
  p.results[0].dimensions.sdk = 'sdk-a';
  p.results[0].dimensions.driver = 'driver-a';
  const r = {
    executionJson: {
      cases: [{ id: p.results[0].id, duration_sec: 5 }],
      driver_runtimes: [
        { sdk: 'sdk-a', driver: 'driver-a', scm_version: '1.2' },
        { sdk: 'sdk-a', driver: 'driver-b', scm_version: '9.9' },
      ],
    },
  };
  const row = detailCases(r, p)[0];
  assert.equal(row.seconds, 5);
  assert.equal(row.sdkVersion, '1.2');
});
test('case references stay scoped; unsafe URL schemes are not opened', () => {
  const p = structuredClone(sample);
  p.evidence_refs = [
    { id: 'shared', host: 'driver', locator: '/run/process.log' },
  ];
  p.results[0].evidence_ref_ids = ['shared'];
  const rows = detailCases(run, p);
  assert.equal(rows[0].references.length, 1);
  assert.equal(rows[1].references.length, 0);
  assert.equal(evidenceURL('javascript:alert(1)'), undefined);
  assert.equal(evidenceURL('file:///etc/passwd'), undefined);
  assert.equal(
    evidenceURL('https://logs.example/run'),
    'https://logs.example/run',
  );
});
test('unknown optional telemetry cannot replace deterministic result status', () => {
  const p = structuredClone(sample);
  p.results[0].status = 'failed';
  p.results[0].evidence_ref_ids = null;
  p.evidence_refs = {};
  p.timing = { segments: [null] };
  const rows = detailCases(run, p);
  assert.equal(rows[0].status, 'failed');
  assert.doesNotThrow(() => detailTimeline(rows, p));
});

test('category counts preserve manifest order and distinguish non-passing states', () => {
  const rows = [
    { stage: 'legacy', status: 'passed' },
    { stage: 'rolling', status: 'passed' },
    { stage: 'rolling', status: 'failed' },
    { stage: 'rolling', status: 'error' },
    { stage: 'rolling', status: 'conflict' },
    ...['skipped', 'missing', 'cancelled', 'running', 'unexpected'].map(
      (status) => ({ stage: 'rolling', status }),
    ),
  ];
  assert.deepEqual(detailCategories(rows, sample), [
    {
      id: 'rolling',
      label: '升级期间',
      total: 9,
      passed: 1,
      failed: 3,
      other: 5,
    },
    { id: 'legacy', label: 'legacy', total: 1, passed: 1, failed: 0, other: 0 },
  ]);
  assert.equal(detailResultGroup('unknown'), 'other');
  assert.deepEqual(detailCategories([], sample), []);
});
test('pagination covers all records once and clamps pages when filters narrow results', () => {
  const rows = Array.from({ length: 25 }, (_, i) => i);
  assert.deepEqual(
    [1, 2, 3].flatMap((page) => detailPage(rows, page, 10).rows),
    rows,
  );
  assert.deepEqual(detailPage(rows, 99, 10), {
    current: 3,
    pages: 3,
    start: 21,
    end: 25,
    rows: [20, 21, 22, 23, 24],
  });
  assert.deepEqual(detailPage(rows.slice(0, 2), 3, 10), {
    current: 1,
    pages: 1,
    start: 1,
    end: 2,
    rows: [0, 1],
  });
  assert.deepEqual(detailPage([], 3, 10), {
    current: 1,
    pages: 1,
    start: 0,
    end: 0,
    rows: [],
  });
  assert.equal(detailPage(rows, 1, 20).rows.length, 20);
});
