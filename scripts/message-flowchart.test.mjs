import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { outputText } = ts.transpileModule(
  await readFile(
    new URL('../lib/message-flowchart.ts', import.meta.url),
    'utf8',
  ),
  { compilerOptions: { module: ts.ModuleKind.ESNext } },
);
const { messageFlowchartSource } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

function inspectMarkdown(markdown) {
  const diagrams = [];
  const html = renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        components: {
          pre: ({ node, ...props }) => {
            const source = messageFlowchartSource(node);
            if (source) diagrams.push(source);
            return createElement('pre', props);
          },
        },
      },
      markdown,
    ),
  );
  return { diagrams, html };
}

const block = (language, source) => `\`\`\`${language}\n${source}\n\`\`\``;

test('identifies Mermaid flowcharts and graph aliases without affecting surrounding Markdown', () => {
  const flow = 'flowchart TD\nA[开始] --> B[完成]';
  const graph = '%% Comment\ngraph LR\nA --> B';
  const { diagrams, html } = inspectMarkdown(
    [
      'Intro `mermaid`',
      block('mermaid', flow),
      '- List\n\n  ' + block('flowchart', graph).replaceAll('\n', '\n  '),
    ].join('\n\n'),
  );
  assert.deepEqual(diagrams, [flow, graph]);
  assert.match(html, /<p>Intro <code>mermaid<\/code><\/p>/);
  assert.match(html, /<ul>/);
});

test('preserves unrelated languages, oversized diagrams and diagram configuration as text', () => {
  const { diagrams, html } = inspectMarkdown(
    [
      block('bash', 'flowchart TD'),
      block('mermaid', 'sequenceDiagram\nA->>B: Hi'),
      block(
        'mermaid',
        '---\nconfig:\n  securityLevel: loose\n---\nflowchart TD\nA --> B',
      ),
      block(
        'mermaid',
        'flowchart TD\n%% {init: {securityLevel: loose}}%%\nA --> B',
      ),
      block('mermaid', 'flowchart TD\nA[' + 'a'.repeat(20_000) + ']'),
    ].join('\n\n'),
  );
  assert.deepEqual(diagrams, []);
  assert.match(html, /class="language-bash"/);
  assert.match(html, /sequenceDiagram/);
  assert.match(html, /securityLevel: loose/);
});
