import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../lib/linked-files.ts', import.meta.url),
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
});
const { workspaceLinkPath, resolveDocumentFilePath, workspaceImageSource } =
  await import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
  );

test('remote file links preserve decoded names without sending browser file requests', () => {
  assert.equal(
    workspaceLinkPath('file:///home/user/report%20%23%25.md'),
    '/home/user/report #%.md',
  );
  assert.equal(workspaceLinkPath('https://example.com/a.png'), '');
  assert.equal(workspaceLinkPath('javascript:alert(1)'), '');
  assert.equal(workspaceLinkPath('//other-host/file'), '');
});

test('document images resolve relative paths and retain filename punctuation', () => {
  assert.equal(
    resolveDocumentFilePath('diagram #%.png', '/home/user/folder #/report.md'),
    '/home/user/folder #/diagram #%.png',
  );
  assert.equal(
    resolveDocumentFilePath('../diagram.png', '/home/user/docs/report.md'),
    '/home/user/diagram.png',
  );
  assert.equal(
    resolveDocumentFilePath('../diagram.png', 'docs/report.md'),
    'diagram.png',
  );
  assert.equal(
    resolveDocumentFilePath('/home/user/picture.png', 'docs/report.md'),
    '/home/user/picture.png',
  );
});

test('SVG is rendered only in an image context; HTML and arbitrary MIME types are rejected', () => {
  assert.equal(
    workspaceImageSource({
      content: 'PHN2Zy8+',
      encoding: 'base64',
      content_type: 'image/svg+xml',
    }),
    'data:image/svg+xml;base64,PHN2Zy8+',
  );
  assert.equal(
    workspaceImageSource({
      content: '<script>alert(1)</script>',
      encoding: 'utf8',
      content_type: 'text/html',
    }),
    '',
  );
  assert.equal(
    workspaceImageSource({
      content: 'anything',
      encoding: 'base64',
      content_type: 'text/html',
    }),
    '',
  );
});
