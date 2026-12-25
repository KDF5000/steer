import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const { outputText } = ts.transpileModule(await readFile(new URL('../lib/coordination-navigation.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { coordinationNavigation } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const review = { id: 'review', assignments: [{ sessionId: 'created', new: false }, { sessionId: 'existing', new: false }] };

test('ownership survives repeat delegation; reuse does not move a top-level conversation', () => {
  const created = { id: 'created', parentConversationId: 'review', coordinationOwned: true };
  const existing = { id: 'existing' };
  const nav = coordinationNavigation([review, existing, created]);
  assert.deepEqual(nav.roots, [review, existing]);
  assert.deepEqual(nav.children.get('review'), [created]);
});

test('a reuse-only coordinator has no disclosure; historical orphans and manual delegations remain unchanged', () => {
  const sessions = [review, { id: 'created', parentConversationId: null }, { id: 'existing', parentConversationId: 'review' }];
  const nav = coordinationNavigation(sessions);
  assert.deepEqual(nav.roots, sessions);
  assert.equal(nav.children.size, 0);
});
