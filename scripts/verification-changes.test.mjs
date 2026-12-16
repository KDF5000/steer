import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(
  new URL('../lib/verification-changes.ts', import.meta.url),
  'utf8',
);
const code = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
}).outputText;
const { verificationRelatedChanges, verificationChangeGroups } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);
const url = 'https://code.byted.org/example/server/merge_requests/634';

test('existing open and merged MRs stay in provenance, while this run created MRs stay prominent', () => {
  const execution = {
    change_requests: [
      { url, relation: 'validated', status: 'open', kind: 'code_fix' },
      {
        url: 'https://code.byted.org/example/tests/merge_requests/21',
        relation: 'validated',
        status: 'merged',
        kind: 'verification_fix',
      },
      {
        url: 'https://github.com/example/tests/pull/12',
        relation: 'created',
        status: 'open',
        kind: 'test_case',
      },
    ],
  };
  const before = structuredClone(execution);
  const { created, provenance } = verificationChangeGroups(execution);
  assert.equal(created.length, 1);
  assert.equal(created[0].requestLabel, 'PR #12');
  assert.equal(provenance.length, 2);
  assert.deepEqual(execution, before);
  assert.equal(
    verificationChangeGroups({
      change_requests: execution.change_requests.slice(0, 2),
    }).created.length,
    0,
  );
  const legacy = verificationChangeGroups({
    test_assets: { status: 'submitted', mr_url: url, commit: 'tested' },
  });
  assert.equal(legacy.created.length, 1);
});

test('existing tested code fixes are shown independently of generated test assets', () => {
  const entries = verificationRelatedChanges({
    test_assets: {},
    change_requests: [
      {
        url,
        title: 'ListAttach validation',
        repository: 'example/server',
        kind: 'code_fix',
        relation: 'validated',
        commit: 'abc',
        source: 'verified_backfill',
      },
    ],
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].label, '被测代码修复');
  assert.equal(entries[0].relationLabel, '本轮验证');
  assert.equal(entries[0].requestLabel, 'MR #634');
  assert.equal(entries[0].source, 'verified_backfill');
});

test('legacy generated tests still display their own request without conflating code fixes', () => {
  const entries = verificationRelatedChanges({
    test_assets: {
      status: 'submitted',
      mr_url: 'https://github.com/example/tests/pull/12',
      commit: 'tested',
    },
    change_requests: [{ url, kind: 'code_fix', relation: 'validated' }],
  });
  assert.equal(entries.length, 2);
  assert.equal(entries[1].requestLabel, 'PR #12');
  assert.equal(entries[1].label, '测试用例补充');
  assert.equal(entries[1].relationLabel, '本轮创建');
  const duplicate = verificationRelatedChanges({
    change_requests: [{ url, kind: 'test_case' }],
    test_assets: { status: 'submitted', mr_url: url + '#details' },
  });
  assert.equal(duplicate.length, 1);
});

test('unsafe and malformed links are excluded, while opaque references are not invented', () => {
  assert.deepEqual(
    verificationRelatedChanges({
      change_requests: [
        { url: 'javascript:alert(1)' },
        { url: 'https://user:password@example.com/a' },
        { url: 'file:///tmp/report' },
        { url: 'feature/fix' },
        { url: 5 },
        null,
      ],
    }),
    [],
  );
  assert.deepEqual(verificationRelatedChanges({}), []);
  const [entry] = verificationRelatedChanges({
    change_requests: [
      { url, title: { bad: true }, kind: '__proto__', relation: 'invented' },
    ],
  });
  assert.equal(entry.title, undefined);
  assert.equal(entry.label, '关联变更');
  assert.equal(entry.relationLabel, '关联参考');
});
