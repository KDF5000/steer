import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const { outputText } = ts.transpileModule(await readFile(new URL('../lib/coordination-replies.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { coordinationReplies } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const question = { id: 'q', role: 'user', text: 'goal' };
const root = { id: 'decision', runId: 'r1', role: 'agent', text: 'draft', status: 'succeeded', runStartedAt: 'start' };
const internal = { ...question, context: { coordinationReport: true }, text: 'internal report' };
const follow = { ...root, id: 'answer', runId: 'r2', text: 'verified', runStartedAt: 'later', context: { coordinationReport: true } };
const batch = { coordinationWatch: true, assignments: [{ id: 'a' }] };
const show = (...messages) => coordinationReplies([question, ...messages], true);

test('a streaming or completed decision cannot publish until dispatch has been checked', () => {
  for (const status of ['running', 'succeeded']) {
    const [, pending] = show({ ...root, status, context: { coordinationWatch: true } });
    assert.equal(pending.text, '');
    assert.equal(pending.status, 'running');
  }
  assert.equal(show(root)[1], root);
  assert.equal(coordinationReplies([{ ...root, context: { coordinationWatch: true } }], false)[0].text, 'draft');
});

test('wait for all batches and publish only the verified answer using its real message and run IDs', () => {
  const first = { ...root, context: batch };
  const next = { ...follow, context: { ...batch, coordinationReport: true, assignments: [{ id: 'b' }] } };
  for (const messages of [[first], [first, internal, next], [first, internal, next, internal, { ...follow, context: { coordinationReport: true, coordinationWatch: true } }]]) {
    const visible = show(...messages);
    assert.equal(visible.length, 2);
    assert.equal(visible[1].text, '');
    assert.equal(visible[1].turnKey, root.id);
    assert.equal(visible[1].status, 'running');
  }
  const [q, reply] = show(first, internal, next, internal, follow);
  assert.equal(q, question);
  assert.deepEqual([reply.id, reply.runId, reply.text, reply.runStartedAt, reply.turnKey], ['answer', 'r2', 'verified', 'start', 'decision']);
  assert.deepEqual(reply.context.assignments.map(row => row.id), ['a', 'b']);
});

test('superseding a batch never exposes its discarded draft; new questions are distinct', () => {
  const rows = show({ ...root, context: { assignments: batch.assignments } }, question, root);
  assert.deepEqual(rows.map(row => row.text), ['goal', '', 'goal', 'draft']);
  assert.equal(rows[1].status, 'cancelled');
});

test('preserve a failed synthesis, not the earlier successful dispatch', () => {
  const rows = show({ ...root, context: batch }, internal, { ...follow, status: 'failed', text: '', error: 'failed to resume' });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].status, 'failed');
  assert.equal(rows[1].error, 'failed to resume');
  assert.equal(rows[1].text, '');
});
