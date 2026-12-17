import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const code = ts.transpileModule(
  await readFile(
    new URL('../lib/verification-monitor-recovery.ts', import.meta.url),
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
  canRecoverPersistentCohort,
  persistentRecoveryActive,
  persistentTaskState,
} = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);
test('recover failed or stale instances while preserving healthy peers', () => {
  const cohort = { id: 'sdk-a', generation: 'old', status: 'failed' };
  assert.equal(canRecoverPersistentCohort(cohort, false, false), true);
  assert.equal(
    canRecoverPersistentCohort({ ...cohort, status: 'healthy' }, false, false),
    false,
  );
  assert.equal(
    canRecoverPersistentCohort({ ...cohort, status: 'healthy' }, true, false),
    true,
  );
  assert.equal(
    canRecoverPersistentCohort({ ...cohort, status: 'retired' }, true, false),
    false,
  );
});
test('an unresolved instance event remains actionable after healthy sampling', () => {
  const cohort = {
    id: 'a',
    generation: 'old',
    status: 'healthy',
    incidents: [{}],
  };
  assert.equal(canRecoverPersistentCohort(cohort, false, false), true);
  cohort.incidents = [{ resolved_at: 123 }];
  assert.equal(canRecoverPersistentCohort(cohort, false, false), false);
});
test('active recovery or missing generation disables another submission', () => {
  assert.equal(
    canRecoverPersistentCohort(
      { id: 'a', generation: 'old', status: 'failed' },
      false,
      true,
    ),
    false,
  );
  assert.equal(
    canRecoverPersistentCohort({ id: 'a', status: 'failed' }, false, false),
    false,
  );
  assert.equal(persistentRecoveryActive({ status: 'queued' }), true);
  assert.equal(persistentRecoveryActive({ status: 'running' }), true);
  assert.equal(persistentRecoveryActive({ status: 'failed' }), false);
  assert.equal(persistentRecoveryActive({ status: 'succeeded' }), false);
});

test('task health requires readiness and a healthy instance', () => {
  assert.equal(
    persistentTaskState(
      { running: true, state_ready: true, failures: 0 },
      'healthy',
    ),
    'healthy',
  );
  assert.equal(
    persistentTaskState({ running: true, state_ready: false }, 'healthy'),
    'starting',
  );
  assert.equal(
    persistentTaskState({ running: true, state_ready: true }, 'failed'),
    'running',
  );
  assert.equal(persistentTaskState({ running: false }, 'healthy'), 'stopped');
});
test('missing task samples and stale heartbeats cannot imply task health', () => {
  assert.equal(
    persistentTaskState({ case_id: 'expected-task' }, 'healthy'),
    'unknown',
  );
  assert.equal(
    persistentTaskState({ running: true, state_ready: true }, 'healthy', true),
    'unknown',
  );
  assert.equal(
    persistentTaskState({ running: true, state_ready: true }, 'unknown'),
    'unknown',
  );
});
test('task failures remain visible without failing unrelated peer tasks', () => {
  assert.equal(
    persistentTaskState(
      { running: true, state_ready: true, failures: 1 },
      'failed',
    ),
    'failed',
  );
  assert.equal(
    persistentTaskState(
      { running: true, state_ready: true, failures: 0 },
      'failed',
    ),
    'running',
  );
});
