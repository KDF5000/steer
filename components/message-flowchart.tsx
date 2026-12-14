'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import type { ExtraProps } from 'react-markdown';
import { useI18n } from '@/lib/i18n';
import { messageFlowchartSource } from '@/lib/message-flowchart';
import styles from './message-flowchart.module.css';

let renderer: Promise<typeof import('mermaid').default> | undefined;
let nextDiagramId = 0;

function loadRenderer() {
  renderer ??= import('mermaid')
    .then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        suppressErrorRendering: true,
        maxEdges: 300,
        flowchart: { useMaxWidth: false },
      });
      return mermaid;
    })
    .catch((error: unknown) => {
      renderer = undefined;
      throw error;
    });
  return renderer;
}

function Flowchart({
  source,
  fallback,
}: {
  source: string;
  fallback: React.ReactNode;
}) {
  const { t } = useI18n();
  const [result, setResult] = useState<{ source: string; image: string }>();
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = await loadRenderer();
        if (cancelled) return;
        const container = document.createElement('div');
        container.className = styles.renderBuffer;
        container.setAttribute('aria-hidden', 'true');
        document.body.append(container);
        try {
          const { svg } = await mermaid.render(
            `steer-flowchart-${++nextDiagramId}`,
            source,
            container,
          );
          // Display SVG as an image, never as executable markup in the chat page.
          if (!cancelled) {
            setResult({
              source,
              image: `data:image/svg+xml,${encodeURIComponent(svg)}`,
            });
          }
        } finally {
          container.remove();
        }
      } catch {
        if (!cancelled) setResult({ source, image: '' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [source]);

  if (result?.source !== source) return fallback;
  if (!result.image) {
    return (
      <div className={styles.diagram}>
        <small>{t('Flowchart could not be rendered')}</small>
        {fallback}
      </div>
    );
  }

  return (
    <figure className={styles.diagram}>
      <div className={styles.viewport}>
        {/* oxlint-disable-next-line next/no-img-element -- Mermaid generates the SVG locally. */}
        <img
          src={result.image}
          alt={t('Flowchart')}
          onError={() => setResult({ source, image: '' })}
        />
      </div>
      <details>
        <summary>{t('View diagram source')}</summary>
        {fallback}
      </details>
    </figure>
  );
}

export function MessageFlowchartPre({
  node,
  ...props
}: ComponentProps<'pre'> & ExtraProps) {
  const fallback = <pre {...props} />;
  const source = messageFlowchartSource(node);
  return source ? <Flowchart source={source} fallback={fallback} /> : fallback;
}
