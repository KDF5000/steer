import type { ExtraProps } from 'react-markdown';

const maxSourceLength = 20_000;

export function messageFlowchartSource(node: ExtraProps['node']) {
  const code = node?.children[0];
  if (code?.type !== 'element' || code.tagName !== 'code') return;
  const classes = code.properties.className;
  if (
    !Array.isArray(classes) ||
    !classes.some(
      (name) => name === 'language-mermaid' || name === 'language-flowchart',
    )
  )
    return;

  const source = code.children
    .map((child) => (child.type === 'text' ? child.value : ''))
    .join('')
    .trim();
  // Do not let messages change renderer configuration via front matter or directives.
  if (source.length > maxSourceLength || /%%\s*\{/.test(source)) return;
  const diagram = source.replace(/^(?:\s*%%[^\n]*\n)*/, '');
  if (/^\s*(?:flowchart|graph)[ \t]+(?:TB|TD|BT|RL|LR)\b/.test(diagram))
    return source;
}
