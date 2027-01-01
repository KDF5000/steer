'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  Clock3,
  GitBranch,
  LoaderCircle,
  Settings2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type {
  AgentRecord,
  ProjectRecord,
  SkillRecord,
  VerificationSuiteInput,
  VerificationSuiteRecord,
} from '@/lib/steer-client';
import { cn } from '@/lib/utils';
import type { RelayRuntime } from '@/lib/domain';
import { verificationSectionPadding } from './verification-ui';
import { VerificationCapabilities } from './verification-protocol';
import {
  parseVerificationProfile,
  VerificationProfileEditor,
} from './verification-profile-editor';

export type VerificationResources = {
  agents: AgentRecord[];
  projects: ProjectRecord[];
  skills: SkillRecord[];
  runtimes: RelayRuntime[];
};

export const verificationSelect =
  'h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:opacity-50';

export function VerificationField({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && (
        <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

export function VerificationSettings({
  suite,
  resources,
  resourcesError,
  onRetryResources,
  onSave,
  onCancel,
  onDelete,
}: {
  suite?: VerificationSuiteRecord;
  resources: VerificationResources | null;
  resourcesError: string;
  onRetryResources: () => void;
  onSave: (input: VerificationSuiteInput) => Promise<void>;
  onCancel?: () => void;
  onDelete?: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => ({
    name: suite?.name ?? '',
    description: suite?.description ?? '',
    agentId: suite?.agentId ?? '',
    model: suite?.model ?? '',
    projectId: suite?.projectId ?? '',
    targetRepoUrl: suite?.targetRepoUrl ?? '',
    targetBranch: suite?.targetBranch || 'main',
    verificationRepoUrl: suite?.verificationRepoUrl ?? '',
    skillIds: suite?.skillIds ?? [],
    scheduleCron: suite?.scheduleCron ?? '',
    enabled: !!(suite?.enabled && suite.scheduleCron),
    autoTriageOnFail: suite?.autoTriageOnFail ?? true,
    profile: JSON.stringify(suite?.profileJson ?? {}, null, 2),
  }));
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const scrollBody = useRef<HTMLDivElement>(null);

  function onAdvancedToggle(section: HTMLDetailsElement) {
    setAdvancedOpen(section.open);
    const body = scrollBody.current;
    if (suite || !section.open || !body) return;

    const viewport = body.getBoundingClientRect();
    const bounds = section.getBoundingClientRect();
    // Reveal the fields without scrolling the section title out of view.
    body.scrollTop += Math.max(
      0,
      Math.min(bounds.bottom - viewport.bottom, bounds.top - viewport.top),
    );
  }
  const agents = resources?.agents ?? [];
  const selectedAgent = agents.find((agent) => agent.id === draft.agentId);
  const modelSelectionDisabled = !selectedAgent || !!selectedAgent.shared;
  const agentRuntimes = (resources?.runtimes ?? []).filter(
    (runtime) =>
      runtime.provider === selectedAgent?.runtimeProvider &&
      (!selectedAgent.runtimeId || runtime.id === selectedAgent.runtimeId),
  );
  const models = [
    ...new Set(
      agentRuntimes
        .flatMap((runtime) => [
          ...(runtime.models ?? []),
          ...(runtime.model_catalog ?? []).map((model) => model.id),
          ...(runtime.default_model ? [runtime.default_model] : []),
        ])
        .concat(selectedAgent?.model ? [selectedAgent.model] : []),
    ),
  ];
  const projects = resources?.projects ?? [];
  const skills = resources?.skills ?? [];
  const existingAgentMissing =
    draft.agentId && !agents.some((agent) => agent.id === draft.agentId);
  const existingProjectMissing =
    draft.projectId &&
    !projects.some((project) => project.id === draft.projectId);
  const unavailableSkills = draft.skillIds.filter(
    (skillId) => !skills.some((skill) => skill.id === skillId),
  );
  const fieldId = (field: string) => `${id}-${field}`;
  const update = <K extends keyof typeof draft>(
    field: K,
    value: (typeof draft)[K],
  ) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setFeedback(null);
  };
  const textField = (
    key:
      | 'name'
      | 'description'
      | 'targetRepoUrl'
      | 'targetBranch'
      | 'verificationRepoUrl'
      | 'scheduleCron',
    label: string,
    placeholder: string,
    hint?: string,
  ) => (
    <VerificationField label={label} htmlFor={fieldId(key)} hint={hint}>
      <Input
        className={cn('h-9', key === 'scheduleCron' && 'font-mono')}
        id={fieldId(key)}
        required={key === 'name'}
        autoComplete="off"
        value={draft[key]}
        onChange={(event) => update(key, event.target.value)}
        placeholder={placeholder}
      />
    </VerificationField>
  );

  async function save() {
    const parsed = parseVerificationProfile(draft.profile);
    if (!parsed.ok) {
      setFeedback({
        error: true,
        text: parsed.error,
      });
      document.getElementById(fieldId('profile'))?.focus();
      return;
    }
    const profileJson = parsed.value;
    if (!draft.name.trim() || !draft.agentId) {
      setFeedback({ error: true, text: '请填写套件名称并选择执行 Agent。' });
      return;
    }
    if (draft.enabled && !draft.scheduleCron.trim()) {
      setFeedback({
        error: true,
        text: '启用定时运行时，请填写 Cron 表达式。',
      });
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await onSave({
        name: draft.name.trim(),
        description: draft.description.trim(),
        agentId: draft.agentId,
        model: selectedAgent?.shared ? '' : draft.model,
        projectId: draft.projectId,
        targetRepoUrl: draft.targetRepoUrl.trim(),
        targetBranch: draft.targetBranch.trim() || 'main',
        verificationRepoUrl: draft.verificationRepoUrl.trim(),
        skillIds: draft.skillIds,
        scheduleCron: draft.scheduleCron.trim(),
        enabled: draft.enabled,
        autoTriageOnFail: draft.autoTriageOnFail,
        profileJson,
      });
      if (suite)
        setFeedback({ error: false, text: '配置已保存，下次运行时生效。' });
    } catch (error) {
      setFeedback({
        error: true,
        text: error instanceof Error ? error.message : '无法保存套件。',
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className={
        suite
          ? 'overflow-hidden rounded-xl border border-border bg-card'
          : 'flex min-h-0 flex-auto flex-col'
      }
    >
      <div
        ref={scrollBody}
        className={cn(
          !suite && 'min-h-0 flex-auto overflow-y-auto overscroll-contain',
        )}
      >
        <fieldset disabled={pending} className="min-w-0 divide-y divide-border">
          <SettingsSection
            icon={Bot}
            title="基本信息与执行位置"
            description="Steer 派发任务，由所选 Agent 在执行节点运行 Skill。"
          >
            <div className="grid gap-4 @lg:grid-cols-2">
              {textField('name', '套件名称 *', '例如：Meta 每日回归')}
              <VerificationField
                label="执行 Agent *"
                htmlFor={fieldId('agent')}
              >
                <select
                  id={fieldId('agent')}
                  className={verificationSelect}
                  required
                  value={draft.agentId}
                  onChange={(event) => {
                    setDraft((previous) => ({
                      ...previous,
                      agentId: event.target.value,
                      model: '',
                    }));
                    setFeedback(null);
                  }}
                >
                  <option value="" disabled>
                    {!resources && !resourcesError
                      ? '正在加载 Agent…'
                      : agents.length
                        ? '选择 Guardian Agent'
                        : '暂无可用 Agent'}
                  </option>
                  {existingAgentMissing && (
                    <option value={draft.agentId}>
                      {resources ? '原 Agent 不可用' : '当前绑定的 Agent'}
                    </option>
                  )}
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                      {agent.runtimeProvider
                        ? ` · ${agent.runtimeProvider}`
                        : ''}
                    </option>
                  ))}
                </select>
              </VerificationField>
              <VerificationField
                label="执行模型"
                htmlFor={fieldId('model')}
                hint={
                  selectedAgent?.shared
                    ? '共享智能体使用其默认模型。'
                    : '用于验证、失败排障和长稳恢复。切换 Agent 后重置为默认模型。'
                }
              >
                <select
                  id={fieldId('model')}
                  className={verificationSelect}
                  value={modelSelectionDisabled ? '' : draft.model}
                  disabled={modelSelectionDisabled}
                  onChange={(event) => update('model', event.target.value)}
                >
                  <option value="">
                    跟随 Agent 默认模型
                    {selectedAgent?.model ? ` · ${selectedAgent.model}` : ''}
                  </option>
                  {draft.model && !models.includes(draft.model) && (
                    <option value={draft.model}>
                      {draft.model} · 当前节点未上报
                    </option>
                  )}
                  {models.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
                {selectedAgent &&
                  !selectedAgent.shared &&
                  agentRuntimes.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      暂未获取执行节点的模型列表，可刷新工作区资源后重试。
                    </p>
                  )}
              </VerificationField>
            </div>
            {resourcesError && (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-2 text-xs text-destructive"
              >
                工作区资源加载失败。
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={onRetryResources}
                >
                  重试
                </Button>
              </div>
            )}
            {textField(
              'description',
              '描述',
              '例如：验证主线合入后的兼容性与稳定性',
            )}
          </SettingsSection>

          <SettingsSection
            icon={GitBranch}
            title="验证对象与资产"
            description="被测仓提供代码变更；验证仓或 Skill 提供测试流程与用例。"
          >
            <div className="grid gap-4 @lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              {textField(
                'targetRepoUrl',
                '被测仓 Git 地址',
                'git@example.com:team/service.git',
              )}
              {textField(
                'targetBranch',
                '目标分支',
                'main',
                '日常验证填写跟踪分支；每轮开始时解析并记录实际提交。',
              )}
            </div>
            {textField(
              'verificationRepoUrl',
              '验证仓 Git 地址',
              'git@example.com:team/service-verify.git',
              '如果验证流程已包含在 Agent 自带或附加的 Skill 中，可以留空。',
            )}
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-2 text-sm font-medium">
                附加验证 Skill
              </legend>
              {skills.length || unavailableSkills.length ? (
                <div className="flex flex-wrap gap-2">
                  {[
                    ...skills.map((skill) => ({
                      id: skill.id,
                      label: skill.name,
                    })),
                    ...unavailableSkills.map((skillId) => ({
                      id: skillId,
                      label: `不可用 · ${skillId}`,
                    })),
                  ].map((skill) => {
                    const selected = draft.skillIds.includes(skill.id);
                    return (
                      <Button
                        key={skill.id}
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-pressed={selected}
                        className="aria-pressed:border-primary/30 aria-pressed:bg-primary/8 aria-pressed:text-primary"
                        onClick={() =>
                          update(
                            'skillIds',
                            selected
                              ? draft.skillIds.filter(
                                  (skillId) => skillId !== skill.id,
                                )
                              : [...draft.skillIds, skill.id],
                          )
                        }
                      >
                        {selected && <Check />}
                        {skill.label}
                      </Button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  暂无可选 Skill。仍可使用验证仓或 Agent 自带的 Skill。
                </p>
              )}
            </fieldset>
            <VerificationCapabilities
              skillIds={draft.skillIds}
              repoUrl={draft.verificationRepoUrl}
            />
          </SettingsSection>

          <section
            className={cn(verificationSectionPadding, 'min-w-0 space-y-4')}
          >
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Settings2 className="size-4 text-primary" /> 环境与授权
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                编辑 Profile JSON，配置测试环境、SDK
                矩阵与操作授权。具体字段由所选 Skill 校验。
              </p>
            </div>
            <VerificationProfileEditor
              id={fieldId('profile')}
              value={draft.profile}
              onChange={(value) => update('profile', value)}
              disabled={pending}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Case 和运行流程由 Skill
              管理。日常运行使用验证仓最新版本；仅在复现指定版本时设置资产引用。凭证使用引用，不填写密钥或令牌。
            </p>
          </section>

          <details
            open={advancedOpen}
            onToggle={(event) => onAdvancedToggle(event.currentTarget)}
            className="group"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2.5 px-5 py-4 text-sm font-medium outline-offset-[-4px] hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
              <Settings2 className="size-4 text-muted-foreground" /> 高级适配
              <span className="ml-auto hidden text-xs font-normal text-muted-foreground @lg:inline">
                关联项目
              </span>
              <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180 @lg:ml-0" />
            </summary>
            <div className="space-y-4 px-5 pb-5">
              <VerificationField
                label="关联项目"
                htmlFor={fieldId('project')}
                hint="可选。用于选择本次验证会话的工作区。"
              >
                <select
                  id={fieldId('project')}
                  className={verificationSelect}
                  value={draft.projectId}
                  onChange={(event) => update('projectId', event.target.value)}
                >
                  <option value="">不关联项目</option>
                  {existingProjectMissing && (
                    <option value={draft.projectId}>
                      {resources ? '原项目不可用' : '当前关联的项目'}
                    </option>
                  )}
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </VerificationField>
            </div>
          </details>

          {suite && (
            <SettingsSection
              icon={Clock3}
              title="调度与排障"
              description="先手动验证，再启用定时任务。定时任务按北京时间触发，由 Skill 自动规划验证。"
            >
              <SettingSwitch
                label="定时运行"
                id={fieldId('schedule')}
                checked={draft.enabled}
                onChange={(enabled) => update('enabled', enabled)}
              />
              {(draft.enabled || !!draft.scheduleCron) &&
                textField(
                  'scheduleCron',
                  'Cron 表达式（北京时间）',
                  '0 2 * * *',
                  '使用 5 段表达式，例如 0 2 * * * 表示北京时间每天凌晨 02:00。',
                )}
              <SettingSwitch
                label="失败后自动发起 AI 排障"
                id={fieldId('triage')}
                checked={draft.autoTriageOnFail}
                onChange={(enabled) => update('autoTriageOnFail', enabled)}
              />
            </SettingsSection>
          )}
        </fieldset>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-muted/40 px-4 py-3 @lg:px-5">
        {feedback && (
          <p
            role={feedback.error ? 'alert' : 'status'}
            className={cn(
              'w-full break-words text-xs sm:mr-auto sm:w-auto sm:flex-1',
              feedback.error ? 'text-destructive' : 'text-emerald-700',
            )}
          >
            {feedback.text}
          </p>
        )}
        {suite && onDelete && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-muted-foreground hover:text-destructive"
            disabled={pending || suite.status === 'running'}
            onClick={onDelete}
          >
            删除套件
          </Button>
        )}
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={pending}
          >
            取消
          </Button>
        )}
        <Button
          type="submit"
          disabled={pending || (!suite && agents.length === 0)}
        >
          {pending && <LoaderCircle className="animate-spin" />}
          {suite ? '保存配置' : '创建套件'}
        </Button>
      </div>
    </form>
  );
}

function SettingsSection({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof Bot;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        verificationSectionPadding,
        'grid gap-4 @3xl:grid-cols-[minmax(0,0.85fr)_minmax(0,2fr)] @3xl:gap-8',
      )}
    >
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="size-4 text-primary" />
          {title}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

function SettingSwitch({
  label,
  id,
  checked,
  onChange,
}: {
  label: string;
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <label className="text-sm" htmlFor={id}>
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
