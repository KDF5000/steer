import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(
  new URL('../lib/verification-cases.ts', import.meta.url),
  'utf8',
);
const code = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
}).outputText;
const { caseExecution, caseStructure, caseRationale } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);
const row = (id, mode, sdk, phase) => ({
  id: `${id}@${mode}[${sdk}@host-${sdk}]:${phase}`,
  case_id: id,
  meta_mode: mode,
  status: 'passed',
});

test('unique cases and actual executions remain distinct across phases and SDKs', () => {
  const cases = [];
  for (const sdk of ['1.5', '2.0'])
    for (const mode of ['standalone', 'distributed']) {
      for (const phase of ['before', 'after'])
        cases.push(row('basic', mode, sdk, phase));
      cases.push(row('async', mode, sdk, 'after'));
    }
  for (const sdk of ['1.5', '2.0'])
    cases.push(row('shard', 'distributed', sdk, 'after'));
  const model = caseStructure({
    cases,
    verification_plan: {
      case_sets: { before: ['basic'], after: ['basic', 'async', 'shard'] },
    },
  });
  assert.equal(model.groups.size, 3);
  assert.equal(model.rows.length, 14);
  assert.equal(model.groups.get('basic').length, 8);
  assert.deepEqual(model.phases, ['before', 'after']);
  assert.deepEqual(model.sdks, ['1.5', '2.0']);
  assert.equal(model.selected.size, 3);
  assert.equal(model.rows.filter((r) => r.phase === 'before').length, 4);
  assert.deepEqual(model.missing, []);
});

test('explicit metadata wins; opaque historical IDs are not assigned invented dimensions', () => {
  const normalized = caseExecution(
    {
      ...row('case', 'distributed', 'old', 'after'),
      sdk: 'new',
      driver: 'actual',
      execution_phase: 'resident',
    },
    0,
  );
  assert.equal(normalized.sdkName, 'new');
  assert.equal(normalized.driverName, 'actual');
  assert.equal(normalized.phase, 'resident');
  const legacy = caseExecution({ id: 'opaque-id', title: 'Same title' }, 0);
  assert.equal(legacy.caseKey, 'opaque-id');
  assert.equal(legacy.phase, 'unknown');
  assert.equal(legacy.sdkName, 'SDK 未记录');
  assert.equal(
    caseStructure({
      cases: [
        { id: 'a', title: 'same' },
        { id: 'b', title: 'same' },
      ],
    }).groups.size,
    2,
  );
});

test('partial selection evidence never implies a complete catalog or successful execution', () => {
  const execution = {
    cases: [row('basic', 'standalone', '1.5', 'before')],
    verification_plan: {
      case_sets: { before: ['basic', 'missing'] },
      analysis: {
        excluded_cases: [{ id: 'fault', reason: 'faults disabled' }],
      },
    },
  };
  const model = caseStructure(execution);
  assert.equal(model.inventoryCount, undefined);
  assert.deepEqual(model.missing, ['missing']);
  assert.equal(model.excluded.length, 1);
  assert.match(caseRationale('basic', execution), /未记录单独选用理由/);
  assert.match(caseRationale('unknown', execution), /未记录选用依据/);
});

test('complete inventory carries reasons and deduplicates exclusions without losing contradictions', () => {
  const execution = {
    cases: [row('basic', 'standalone', '1.5', 'after')],
    verification_plan: {
      analysis: {
        excluded_cases: [{ id: 'fault', reason: 'old' }],
        case_inventory: {
          complete: true,
          source: 'registry.json@sha',
          cases: [
            { id: 'basic', decision: 'selected', reason: 'baseline contract' },
            { id: 'fault', decision: 'excluded', reason: 'not authorized' },
          ],
        },
      },
    },
  };
  const model = caseStructure(execution);
  assert.equal(model.inventoryCount, 2);
  assert.equal(model.excluded.length, 1);
  assert.equal(model.excluded[0].reason, 'not authorized');
  assert.equal(caseRationale('basic', execution), 'baseline contract');
});
