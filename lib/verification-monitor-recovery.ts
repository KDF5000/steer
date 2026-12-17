export type VerificationMonitorRecoveryRecord = {
  id: string;
  suiteId: string;
  cohortId: string;
  previousGeneration: string;
  reason: string;
  triggeredBy: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  taskId: string;
  sessionId: string;
  relayRunId: string;
  reportJson?: {
    new_generation?: string;
    checks?: { name: string; status: string }[];
  };
  summary: string;
  errorMessage: string;
  createdAt: string;
  finishedAt?: string;
};

export const persistentRecoveryLabels = {
  queued: '等待 Agent',
  running: '恢复中',
  succeeded: '已恢复',
  failed: '恢复未完成',
} as const;

export function persistentRecoveryActive(
  record?: VerificationMonitorRecoveryRecord,
) {
  return record?.status === 'queued' || record?.status === 'running';
}

export function canRecoverPersistentCohort(
  cohort: {
    id: string;
    generation?: string;
    status?: string;
    incidents?: { resolved_at?: number }[];
  },
  stale: boolean,
  busy: boolean,
) {
  if (busy || !cohort.id || !cohort.generation || cohort.status === 'retired')
    return false;
  return (
    stale ||
    cohort.status === 'failed' ||
    cohort.status === 'unknown' ||
    cohort.incidents?.some((event) => !event.resolved_at) === true
  );
}
