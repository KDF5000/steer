import type { Root } from 'mdast';
import type { Options } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';

// remark-math treats $$…$$ on one line as inline math. Render it as display
// math when it occupies its own paragraph, as in many agent replies.
const remarkStandaloneDisplayMath: Plugin<[], Root> = () => (tree, file) => {
  const source = file.toString();
  visit(tree, 'paragraph', (paragraph) => {
    if (paragraph.children.length !== 1) return;
    const formula = paragraph.children[0];
    if (formula.type !== 'inlineMath') return;
    const start = formula.position?.start.offset;
    const end = formula.position?.end.offset;
    if (start === undefined || end === undefined) return;
    if (!/^\$\$(?!\$)[\s\S]+\$\$$/.test(source.slice(start, end))) return;
    formula.data = {
      ...formula.data,
      hProperties: { ...formula.data?.hProperties, className: ['math-display'] },
    };
  });
};

export const messageRemarkPlugins: Options['remarkPlugins'] = [
  remarkGfm,
  remarkMath,
  remarkStandaloneDisplayMath,
];

export const messageRehypePlugins: Options['rehypePlugins'] = [
  [rehypeKatex, { trust: false, strict: 'ignore' }],
];
