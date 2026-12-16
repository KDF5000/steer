import type {
  VerificationChangeRequest,
  VerificationRunRecord,
} from './steer-client';

export type RelatedVerificationChange = VerificationChangeRequest & {
  label: string;
  relationLabel: string;
  requestLabel: string;
};

const labels: Record<string, string> = {
  code_fix: '被测代码修复',
  test_case: '测试用例补充',
  verification_fix: '验证框架修复',
};

export function verificationChangeGroups(
  execution: VerificationRunRecord['executionJson'],
): {
  created: RelatedVerificationChange[];
  provenance: RelatedVerificationChange[];
} {
  const changes = verificationRelatedChanges(execution);
  return {
    created: changes.filter((change) => change.relation === 'created'),
    provenance: changes.filter((change) => change.relation !== 'created'),
  };
}

// Only structured associations create links. Prose and branch names are not
// enough evidence to invent an MR URL or attribute its creation to this run.
export function verificationRelatedChanges(
  execution: VerificationRunRecord['executionJson'],
): RelatedVerificationChange[] {
  const candidates = Array.isArray(execution.change_requests)
    ? [...execution.change_requests]
    : [];
  const assets = execution.test_assets;
  if (assets?.mr_url)
    candidates.push({
      url: assets.mr_url,
      title: '补测用例与文档',
      kind: 'test_case',
      relation: assets.status === 'submitted' ? 'created' : 'reference',
      commit: assets.commit,
      status: assets.status,
      source: 'test_assets',
    });
  const seen = new Set<string>();
  return candidates.flatMap((item) => {
    if (!item || typeof item.url !== 'string') return [];
    let url: URL;
    try {
      url = new URL(item.url);
    } catch {
      return [];
    }
    if (url.protocol !== 'https:' || url.username || url.password) return [];
    url.hash = '';
    const canonical = url.href.replace(/\/$/, '');
    if (seen.has(canonical)) return [];
    seen.add(canonical);
    const number = /\/(merge_requests|pull)\/(\d+)(?:\/|$)/.exec(url.pathname);
    const text = (value: unknown) =>
      typeof value === 'string' ? value.trim() : undefined;
    const kind =
      typeof item.kind === 'string' && Object.hasOwn(labels, item.kind)
        ? item.kind
        : 'other';
    return [
      {
        url: canonical,
        title: text(item.title),
        repository: text(item.repository),
        commit: text(item.commit),
        branch: text(item.branch),
        status: text(item.status),
        source: text(item.source),
        recorded_at: text(item.recorded_at),
        note: text(item.note),
        kind: kind as VerificationChangeRequest['kind'],
        relation:
          item.relation === 'created' || item.relation === 'validated'
            ? item.relation
            : 'reference',
        label: labels[kind] ?? '关联变更',
        relationLabel:
          item.relation === 'created'
            ? '本轮创建'
            : item.relation === 'validated'
              ? '本轮验证'
              : '关联参考',
        requestLabel: number
          ? `${number[1] === 'pull' ? 'PR' : 'MR'} #${number[2]}`
          : 'MR / PR',
      },
    ];
  });
}
