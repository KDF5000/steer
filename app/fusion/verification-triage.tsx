'use client';

import { ChevronDown, FileText, LoaderCircle, Stethoscope } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '@/components/ui/button';
import type { VerificationRunRecord } from '@/lib/steer-client';

function AnalysisText({ children }: { children: string }) {
  return (
    <div className="min-w-0 text-sm leading-7 wrap-anywhere [&_p+p]:mt-3 [&_p]:whitespace-pre-line [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_h1]:mt-4 [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-medium [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_code]:text-xs [&_a]:text-primary [&_a]:underline [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
        {children}
      </ReactMarkdown>
    </div>
  );
}

export function VerificationTriage({
  run,
  busy,
  onTriage,
}: {
  run: VerificationRunRecord;
  busy: boolean;
  onTriage: () => void;
}) {
  const triage = run.triageJson;
  const evidence = triage?.evidence?.filter((item) => item.trim()) ?? [];
  const commits = triage?.suspect_commits?.filter((item) => item.trim()) ?? [];
  const conclusion = triage?.root_cause?.trim();
  const suggestions = triage?.suggestions?.trim();
  const report = run.triageReport?.trim();
  const hasStructured = !!(
    conclusion ||
    suggestions ||
    evidence.length ||
    commits.length
  );
  const hasContent = hasStructured || !!report;
  const state = run.triageStatus || 'none';
  // An inline run analysis is available even without a separate triage task.
  // Never turn a failed/running triage task into a completed one based on old content.
  const label =
    state === 'running'
      ? '分析中'
      : state === 'failed'
        ? '本次分析失败'
        : state === 'completed'
          ? '分析完成'
          : hasContent
            ? '已有运行分析'
            : '尚未分析';
  const category = (
    {
      code_regression: '代码回归',
      environment: '环境问题',
      test_issue: '用例问题',
    } as Record<string, string>
  )[triage?.category ?? ''];
  const retry = state === 'failed' || state === 'completed' || hasContent;

  return (
    <section
      id="verification-ai-triage"
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
      aria-label="AI 排障"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4 @lg:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <Stethoscope className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">AI 排障</h2>
            <output className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              {state === 'running' && (
                <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" />
              )}
              {label}
            </output>
            {category && (
              <span className="text-xs text-muted-foreground">{category}</span>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            基于本次运行证据分析，门禁结果以验证工具判定为准。
          </p>
        </div>
        {run.sessionId && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || state === 'running'}
            onClick={onTriage}
          >
            <Stethoscope />
            {state === 'running' ? '正在分析' : retry ? '重新分析' : '发起分析'}
          </Button>
        )}
      </div>
      <div className="space-y-5 p-4 @lg:p-5">
        {(state === 'running' || state === 'failed') && hasContent && (
          <p className="text-xs text-muted-foreground">
            {state === 'running'
              ? '新分析正在进行，以下保留已有分析供参考。'
              : '本次分析未完成，以下保留已有分析供参考。'}
          </p>
        )}
        {conclusion && (
          <div className="rounded-lg border border-primary/10 bg-primary/[0.03] px-4 py-3.5">
            <h3 className="mb-2 text-xs font-semibold text-primary">
              分析结论
            </h3>
            <div className="max-w-[90ch]">
              <AnalysisText>{conclusion}</AnalysisText>
            </div>
          </div>
        )}
        {suggestions && (
          <div className="max-w-[90ch] px-1">
            <h3 className="mb-2 text-xs font-semibold">后续建议</h3>
            <AnalysisText>{suggestions}</AnalysisText>
          </div>
        )}
        {commits.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">关联提交</span>
            {commits.map((commit, index) => (
              <code
                key={index}
                className="max-w-full rounded bg-muted px-2 py-1 wrap-anywhere"
              >
                {commit}
              </code>
            ))}
          </div>
        )}
        {evidence.length > 0 && (
          <details className="group/evidence rounded-lg border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-xs font-medium hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
              <FileText className="size-3.5 text-muted-foreground" />
              查看分析依据
              <span className="text-muted-foreground">
                {evidence.length} 条
              </span>
              <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-open/evidence:rotate-180" />
            </summary>
            <ol className="divide-y divide-border border-t border-border">
              {evidence.map((item, index) => {
                // Older reports use "file.json: findings". Preserve the original
                // finding and separate its source without guessing a conclusion.
                const source = /^(.+?\.json)\s*[:：]\s*([\s\S]+)$/.exec(item);
                return (
                  <li key={index} className="flex gap-3 px-4 py-3">
                    <span className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      {source && (
                        <p className="mb-1 font-mono text-[11px] leading-5 wrap-anywhere text-muted-foreground">
                          {source[1]}
                        </p>
                      )}
                      <AnalysisText>{source?.[2] ?? item}</AnalysisText>
                    </div>
                  </li>
                );
              })}
            </ol>
          </details>
        )}
        {report &&
          (hasStructured ? (
            <details className="group/report border-t border-border pt-3">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
                完整分析报告
                <ChevronDown className="size-3.5 group-open/report:rotate-180" />
              </summary>
              <div className="mt-4 max-w-[90ch]">
                <AnalysisText>{report}</AnalysisText>
              </div>
            </details>
          ) : (
            <AnalysisText>{report}</AnalysisText>
          ))}
        {!hasContent && (
          <p className="py-3 text-sm text-muted-foreground">
            {state === 'running'
              ? 'Agent 正在检查运行证据，分析完成后将在这里展示结论。'
              : state === 'failed'
                ? '本次分析未能完成，可重新发起分析或查看 Agent 会话。'
                : state === 'completed'
                  ? '分析已结束，未收到报告。可查看 Agent 会话或重新分析。'
                  : '暂无分析报告，可让 Agent 结合运行结果与日志进行分析。'}
          </p>
        )}
      </div>
    </section>
  );
}
