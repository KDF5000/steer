'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  Download,
  FileText,
  LoaderCircle,
  Stethoscope,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  steer,
  type ArtifactRecord,
  type VerificationRunRecord,
} from '@/lib/steer-client';

function AnalysisText({ children }: { children: string }) {
  return (
    <div className="min-w-0 text-sm leading-7 wrap-anywhere [&_p+p]:mt-3 [&_p]:whitespace-pre-line [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_h1]:mt-4 [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-medium [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_code]:text-xs [&_a]:text-primary [&_a]:underline [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
        {children}
      </ReactMarkdown>
    </div>
  );
}

function artifactName(value: string) {
  return value.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
}

function artifactSize(value: number | null) {
  if (!value || value < 1) return '';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

const emptyArtifacts: ArtifactRecord[] = [];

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
  const ruledOut = triage?.ruled_out?.filter((item) => item.trim()) ?? [];
  const logReferences = useMemo(
    () =>
      triage?.log_references?.filter(
        (item) => item.label || item.locator || item.artifact_name,
      ) ?? [],
    [triage?.log_references],
  );
  const conclusion = triage?.root_cause?.trim();
  const mechanism = triage?.failure_mechanism?.trim();
  const suggestions = triage?.suggestions?.trim();
  const verificationMethod = triage?.verification_method?.trim();
  const report = run.triageReport?.trim();
  const artifactTaskIds = useMemo(
    () => Array.from(new Set([run.taskId, run.triageTaskId].filter(Boolean))),
    [run.taskId, run.triageTaskId],
  );
  const artifactRequestKey = artifactTaskIds.join(':');
  const [artifactState, setArtifactState] = useState<{
    key: string;
    artifacts: ArtifactRecord[];
    error: string;
  }>({ key: '', artifacts: [], error: '' });
  const artifacts =
    artifactState.key === artifactRequestKey
      ? artifactState.artifacts
      : emptyArtifacts;
  const artifactsLoading =
    !!artifactRequestKey && artifactState.key !== artifactRequestKey;
  const artifactsError =
    artifactState.key === artifactRequestKey ? artifactState.error : '';

  useEffect(() => {
    if (!artifactTaskIds.length) return;
    const controller = new AbortController();
    Promise.all(
      artifactTaskIds.map((id) => steer.taskArtifacts(id, controller.signal)),
    )
      .then((groups) => {
        const seen = new Set<string>();
        const next = groups.flat().filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
        setArtifactState({
          key: artifactRequestKey,
          artifacts: next,
          error: '',
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setArtifactState({
          key: artifactRequestKey,
          artifacts: [],
          error: error instanceof Error ? error.message : '日志产物读取失败',
        });
      });
    return () => controller.abort();
  }, [artifactRequestKey, artifactTaskIds]);

  const evidenceArtifacts = useMemo(() => {
    const referenced = new Set(
      logReferences
        .map((item) => artifactName(item.artifact_name ?? ''))
        .filter(Boolean),
    );
    return artifacts.filter((item) => {
      const name = artifactName(item.name);
      return (
        referenced.has(name) ||
        /(log|diag|trace|evidence|journal|triage|debug|core|dump)/i.test(name)
      );
    });
  }, [artifacts, logReferences]);

  const artifactByName = useMemo(
    () =>
      new Map(
        artifacts.map((item) => [artifactName(item.name), item] as const),
      ),
    [artifacts],
  );
  const hasStructured = !!(
    conclusion ||
    mechanism ||
    suggestions ||
    verificationMethod ||
    evidence.length ||
    commits.length ||
    ruledOut.length ||
    logReferences.length
  );
  const hasContent = hasStructured || !!report;
  const state = run.triageStatus || 'none';
  const review = triage?.diagnostic_review;
  const investigations = triage?.investigations ?? [];
  // An inline run analysis is available even without a separate triage task.
  // Never turn a failed/running triage task into a completed one based on old content.
  const label =
    state === 'running'
      ? review?.followup_count
        ? '补充排查中'
        : '分析中'
      : state === 'failed'
        ? '本次分析失败'
        : state === 'completed'
          ? review?.complete === false
            ? '排查流程待完善'
            : '分析完成'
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
  const diagnosis = (
    {
      confirmed: '根因已确认',
      probable: '高概率原因',
      inconclusive: '证据不足',
    } as Record<string, string>
  )[
    review?.complete === false && triage?.diagnosis_status === 'confirmed'
      ? ''
      : (triage?.diagnosis_status ?? '')
  ];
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
            {diagnosis && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {diagnosis}
              </span>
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
        {investigations.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium">
              排查步骤 · {investigations.length} 组调查
            </p>
            <div className="grid grid-cols-2 gap-2 @lg:grid-cols-5">
              {[
                ['locate_failure', '定位首次失败'],
                ['collect_evidence', '定向采集证据'],
                ['trace_mechanism', '追踪源码机制'],
                ['verify_timing', '复核实际耗时'],
                ['assess_conclusion', '复核原因结论'],
              ].map(([id, title]) => {
                const states = investigations.map(
                  (item) => item.steps?.find((step) => step.id === id)?.status,
                );
                const completed = states.filter(
                  (status) => status === 'completed',
                ).length;
                const unavailable = states.filter(
                  (status) => status === 'unavailable',
                ).length;
                const skipped = states.filter(
                  (status) => status === 'not_applicable',
                ).length;
                const missing =
                  states.length - completed - unavailable - skipped;
                return (
                  <div
                    key={id}
                    className="rounded-lg border border-border bg-muted/30 px-3 py-2.5"
                  >
                    <p className="text-xs font-medium">{title}</p>
                    <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                      {completed} 完成
                      {unavailable > 0 && ` · ${unavailable} 证据不足`}
                      {skipped > 0 && ` · ${skipped} 不适用`}
                      {missing > 0 && ` · ${missing} 未记录`}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {review && !review.complete && (
          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3">
            <p className="text-sm font-medium">
              {state === 'running'
                ? '正在补充证据与分析步骤'
                : '当前诊断还有未完成的检查'}
            </p>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">
              这是排障流程的检查结果，测试门禁保持原判定。检查覆盖步骤与证据引用，不能替代对根因的人工核实。
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-6 text-muted-foreground">
              {review.issues.map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
            </ul>
          </div>
        )}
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
        {mechanism && (
          <div className="max-w-[90ch] px-1">
            <h3 className="mb-2 text-xs font-semibold">故障机制</h3>
            <AnalysisText>{mechanism}</AnalysisText>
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
        {ruledOut.length > 0 && (
          <details className="group/ruled-out rounded-lg border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-xs font-medium hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
              已排除方向
              <span className="text-muted-foreground">
                {ruledOut.length} 项
              </span>
              <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-open/ruled-out:rotate-180" />
            </summary>
            <ul className="list-disc space-y-2 border-t border-border px-8 py-3 text-sm leading-6">
              {ruledOut.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </details>
        )}
        {(logReferences.length > 0 ||
          evidenceArtifacts.length > 0 ||
          artifactsLoading ||
          artifactsError) && (
          <div className="rounded-lg border border-border">
            <div className="border-b border-border px-4 py-3">
              <h3 className="text-xs font-semibold">日志与诊断证据</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                可直接打开原始日志地址，或下载本轮保留的 Relay
                证据产物自助排查。
              </p>
            </div>
            <div className="divide-y divide-border">
              {logReferences.map((item, index) => {
                const artifact = artifactByName.get(
                  artifactName(item.artifact_name ?? ''),
                );
                const external = /^https:\/\//i.test(item.locator ?? '');
                return (
                  <div
                    key={`${item.label ?? 'log'}-${index}`}
                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium wrap-anywhere">
                        {item.label || item.artifact_name || '运行日志'}
                      </p>
                      <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">
                        {[item.source, item.host, item.time_range]
                          .filter(Boolean)
                          .join(' · ') || '本轮诊断证据'}
                      </p>
                      {item.locator && !external && (
                        <code className="mt-1 block text-[11px] wrap-anywhere text-muted-foreground">
                          {item.locator}
                        </code>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {external && (
                        <a
                          href={item.locator}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={buttonVariants({
                            size: 'sm',
                            variant: 'outline',
                          })}
                        >
                          打开日志 <ArrowUpRight />
                        </a>
                      )}
                      {artifact && (
                        <a
                          href={steer.artifactDownloadURL(artifact.id)}
                          className={buttonVariants({
                            size: 'sm',
                            variant: 'outline',
                          })}
                        >
                          下载证据 <Download />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
              {evidenceArtifacts
                .filter(
                  (item) =>
                    !logReferences.some(
                      (reference) =>
                        artifactName(reference.artifact_name ?? '') ===
                        artifactName(item.name),
                    ),
                )
                .map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium wrap-anywhere">
                        {item.name}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {[item.type, artifactSize(item.size)]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <a
                      href={steer.artifactDownloadURL(item.id)}
                      className={buttonVariants({
                        size: 'sm',
                        variant: 'outline',
                      })}
                    >
                      下载 <Download />
                    </a>
                  </div>
                ))}
              {artifactsLoading && (
                <p className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
                  <LoaderCircle className="size-3.5 animate-spin" />
                  正在读取日志产物…
                </p>
              )}
              {artifactsError && (
                <p className="px-4 py-3 text-xs text-destructive">
                  日志产物读取失败：{artifactsError}
                </p>
              )}
            </div>
          </div>
        )}
        {verificationMethod && (
          <div className="max-w-[90ch] px-1">
            <h3 className="mb-2 text-xs font-semibold">修复验收方法</h3>
            <AnalysisText>{verificationMethod}</AnalysisText>
          </div>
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
