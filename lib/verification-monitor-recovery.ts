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

export type PersistentTask = {
  id?: string;
  case_id?: string;
  title?: string;
  meta_mode?: string;
  running?: boolean;
  state_ready?: boolean;
  ready?: boolean;
  failures?: number;
  ops?: number;
};

export function persistentTaskState(
  task: PersistentTask,
  instanceStatus?: string,
  stale = false,
) {
  if ((task.failures ?? 0) > 0) return 'failed';
  if (stale || instanceStatus === 'unknown') return 'unknown';
  if (task.running === false || instanceStatus === 'retired') return 'stopped';
  if (task.running !== true) return 'unknown';
  if (!(task.state_ready ?? task.ready)) return 'starting';
  return instanceStatus === 'healthy' ? 'healthy' : 'running';
}
