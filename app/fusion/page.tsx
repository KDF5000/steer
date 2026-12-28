'use client';

import {
  Fragment,
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import {
  AlertCircle,
  CircleCheck,
  Split,
  ArrowDown,
  ArrowUpRight,
  FileCode,
  FileJson,
  FileImage,
  FlaskConical,
  ShieldCheck,
  Bot,
  Check,
  ChevronRight,
  Copy,
  Quote,
  Download,
  ExternalLink,
  FileText,
  Folder,
  GitBranch,
  MoreHorizontal,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  ChevronDown,
  ChevronLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Reply,
  LoaderCircle,
  Search,
  Send,
  Server,
  Settings,
  Share2,
  Users,
  LogOut,
  Library,
  KeyRound,
  MessageSquare,
  NotebookPen,
  Square,
  SquarePen,
  SquareTerminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  InlineComposer,
  ComposerDraft,
  quotationSummary,
  focusInlineComposer,
} from './inline-composer';
import { SessionSearchDialog } from './session-search';
import type { TaskMessageOptions } from '@/lib/domain';
import { RunApprovals, SessionApprovalPolicy } from './run-approvals';
import { AgentModelPicker } from './agent-model-picker';
import { LabsView, useWorkspaceLabs } from './labs';
import { AutomationView } from './automation';
import { VerificationView } from './verification';
import hljs from 'highlight.js/lib/common';
import {
  agentMatchesRuntime,
  agentsForRuntimes,
  executionMachineName,
  runExecutionLocation,
} from '@/lib/execution-machine';
import {
  currentTurnEvents,
  runActivity,
  pendingRunApprovals,
  withRuntimeToolEvents,
} from '@/lib/runtime-events';
import 'highlight.js/styles/github.css';
import {
  workspaceLinkPath,
  resolveDocumentFilePath,
  workspaceImageSource,
} from '@/lib/linked-files';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import { messageRehypePlugins, messageRemarkPlugins } from '@/lib/message-markdown';
import { MessageFlowchartPre } from '@/components/message-flowchart';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { AgentSkillPicker } from './agent-skill-picker';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { coordinationNavigation } from '@/lib/coordination-navigation';
import { coordinationReplies } from '@/lib/coordination-replies';
import { runFileChanges, splitWorkspaceDiff } from '@/lib/review';
import { GettingStarted } from './getting-started';
import { setInterfaceLanguage, useI18n } from '@/lib/i18n';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  AgentProfile as AgentItem,
  ChatMessage,
  RelayEvent,
  RelayNode,
  RuntimeSummary,
} from '@/lib/domain';
import { runtimeProviderName } from '@/lib/domain';
import {
  steer,
  steerAPIBaseURL,
  SteerHTTPError,
  type AuthUser,
  type AgentRecord,
  type ChatSessionRecord,
  type DocumentRecord,
  type ProjectRecord,
  type SkillRecord,
  type WorkspaceGitStatus,
  type WorkspaceAPIKeyRecord,
  type FeishuAuthMethod,
  type WorkspaceIntegrationRecord,
  type WorkspaceSettingsRecord,
  type WorkspaceRecord,
} from '@/lib/steer-client';
import {
  collaborationIdlePollInterval,
  shouldPollCollaborativeSession,
} from '@/lib/polling';
import { useChatViewport } from './use-chat-viewport';
import { AssetsView, WorkLogView } from './workspace-library';
import { SkillDetailView } from './skill-detail';
import {
  AgentTable,
  CollaborationTree,
  CollaborationAvatars,
  SharedSessionAccessDialog,
  ResourceSharingDialog,
  SharedAgentsList,
  type SharingTarget,
} from './resource-sharing';
import type { ResourceShare } from '@/lib/steer-client';
import './fusion.css';

type View =
  | 'chat'
  | 'agents'
  | 'assets'
  | 'notes'
  | 'settings'
  | 'labs'
  | 'automation'
  | 'verification';
const noProjectSessionGroup = '__no-project__';
const recentSessionLimit = 5;

function recentSessionSubset(
  sessions: ChatSessionRecord[],
  activeSessionID: string,
) {
  if (sessions.length <= recentSessionLimit) return sessions;
  const recent = sessions.slice(0, recentSessionLimit);
  const active = sessions.find((session) => session.id === activeSessionID);
  if (!active || recent.some((session) => session.id === active.id)) {
    return recent;
  }
  return [...recent.slice(0, recentSessionLimit - 1), active];
}

function gitRefLabel(ref: string | null | undefined) {
  const value = ref?.trim() || 'HEAD';
  const normalized = ['refs/heads/', 'refs/remotes/origin/', 'origin/'].reduce(
    (current, prefix) =>
      current.startsWith(prefix) ? current.slice(prefix.length) : current,
    value,
  );
  return /^[0-9a-f]{7,40}$/i.test(normalized)
    ? normalized.slice(0, 7)
    : normalized;
}

function configuredProjectBranch(project: ProjectRecord) {
  return project.workspaceKind === 'git'
    ? gitRefLabel(project.workspaceRef)
    : '';
}

function gitStatusBranch(status: WorkspaceGitStatus | undefined) {
  if (!status?.repository) return '';
  const ref = status.detached ? status.commit : status.branch || status.commit;
  return ref ? gitRefLabel(ref) : '';
}

function GitBranchLabel({ branch }: { branch: string }) {
  if (!branch) return null;
  const detached = /^[0-9a-f]{7}$/i.test(branch);
  return (
    <span
      className="ws-git-branch"
      title={detached ? `${branch} (detached HEAD)` : branch}
    >
      <GitBranch aria-hidden="true" />
      <span>{branch}</span>
      {detached && <span className="ws-git-detached">detached</span>}
    </span>
  );
}

type PendingImage = { id: string; file: File; url: string };
type RuntimeChoice = {
  value: string;
  label: string;
  provider: string;
  runtimeId: string;
  models: string[];
  defaultModel: string;
  modelCatalog?: import('@/lib/domain').RuntimeModel[];
  checkedAt?: string;
  supportsReasoningEffort?: boolean;
  unavailable?: boolean;
  nodeLabels?: Record<string, string>;
  nodeVersion?: string;
};

function renderPoolStatusBadge(
  labels: Record<string, string> | undefined,
  t: (text: string) => string,
) {
  const ready = labels?.pool_ready === 'true';
  const mode = labels?.sandbox_mode || '';
  const reason = labels?.sandbox_reason || '';
  if (ready) {
    return (
      <span
        title={t('Docker sandbox and steer-proxy are ready')}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '1px 7px',
          borderRadius: '999px',
          fontSize: '11px',
          fontWeight: 500,
          background: 'rgba(16, 185, 129, 0.14)',
          color: '#059669',
          whiteSpace: 'nowrap',
        }}
      >
        {t('Pool Ready')}
      </span>
    );
  }
  if (mode === 'docker') {
    return (
      <span
        title={reason || t('Sandbox configured but not healthy')}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '1px 7px',
          borderRadius: '999px',
          fontSize: '11px',
          fontWeight: 500,
          background: 'rgba(239, 68, 68, 0.14)',
          color: '#dc2626',
          whiteSpace: 'nowrap',
        }}
      >
        {reason ? `${t('Pool Issue')}: ${reason}` : t('Pool Issue')}
      </span>
    );
  }
  return (
    <span
      title={t('Run the pool node setup command on this machine to enable Docker sandbox')}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '1px 7px',
        borderRadius: '999px',
        fontSize: '11px',
        fontWeight: 500,
        background: 'rgba(245, 158, 11, 0.14)',
        color: '#b45309',
        whiteSpace: 'nowrap',
      }}
    >
      {t('No Sandbox')}
    </span>
  );
}

function projectRunError(
  error: string | undefined,
  project: ProjectRecord | undefined,
  runtimeId: string | null,
) {
  if (!error?.startsWith('relay workspace: local source is not a directory:'))
    return error;
  const path = error.slice(error.lastIndexOf(':') + 1).trim();
  return `The directory ${path} does not exist on Runtime ${runtimeId || project?.runtimeId || 'selected for this conversation'}. Connect the Relay Node where this path exists, then edit the Project and select that machine.`;
}

function agentFromRecord(agent: AgentRecord): AgentItem {
  return {
    ...agent,
    runtime:
      agent.runtimeId ||
      `Automatic / ${runtimeProviderName(agent.runtimeProvider)}`,
    model: agent.model || 'Runtime default',
    state: 'Idle',
  };
}

function markdownLinkText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number')
    return String(children);
  if (Array.isArray(children)) return children.map(markdownLinkText).join('');
  return '';
}

function readableLinkLabel(href: string, title: string | undefined) {
  if (title?.trim()) return title.trim();
  try {
    const url = new URL(href);
    const hostname = url.hostname.replace(/^www\./, '');
    const site =
      {
        'github.com': 'GitHub',
        'gitlab.com': 'GitLab',
        'youtube.com': 'YouTube',
        'youtu.be': 'YouTube',
      }[hostname] || hostname;
    const lastSegment = url.pathname.split('/').filter(Boolean).at(-1);
    if (!lastSegment) return site;
    const page = decodeURIComponent(lastSegment)
      .replace(/\.[a-z0-9]{1,8}$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    return page && page.toLowerCase() !== site.toLowerCase()
      ? `${page} · ${site}`
      : site;
  } catch {
    return href.split('/').filter(Boolean).at(-1) || href;
  }
}

type MarkdownWorkspace = {
  runId?: string;
  filePath?: string;
  readImage: ((path: string) => Promise<string>) | null;
  onOpenFile?: (path: string) => void;
};
const MarkdownWorkspaceContext = createContext<MarkdownWorkspace | null>(null);

function createWorkspaceImageReader(runId: string, sourcePath = '') {
  return async (path: string) => {
    const image = workspaceImageSource(
      await steer.readRunFile(runId, path, undefined, sourcePath),
    );
    if (!image) throw new Error('Image preview unavailable');
    return image;
  };
}

function MarkdownImage({ src, alt = '', title }: ComponentProps<'img'>) {
  const { t } = useI18n();
  const workspace = useContext(MarkdownWorkspaceContext);
  const source = typeof src === 'string' ? src : '';
  const path = resolveDocumentFilePath(
    workspaceLinkPath(source),
    workspace?.filePath,
  );
  const readImage = workspace?.readImage;
  const key = `${workspace?.runId || ''}:${path}`;
  const [result, setResult] = useState({ key: '', source: '', error: '' });
  useEffect(() => {
    if (!path || !readImage) return;
    let cancelled = false;
    void readImage(path)
      .then((image) => {
        if (!cancelled) setResult({ key, source: image, error: '' });
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setResult({
            key,
            source: '',
            error:
              error instanceof Error
                ? error.message
                : 'Image preview unavailable',
          });
      });
    return () => {
      cancelled = true;
    };
  }, [key, path, readImage]);

  if (!path) {
    if (!source) return <span>{alt}</span>;
    // oxlint-disable-next-line next/no-img-element -- Markdown may contain arbitrary external image URLs.
    return <img src={source} alt={alt} title={title} loading="lazy" />;
  }
  const image = result.key === key ? result.source : '';
  const error = result.key === key ? result.error : '';
  const label = alt || path.split('/').at(-1) || t('Image');
  return (
    <button
      type="button"
      className="ws-message-image"
      aria-label={t('Open image preview: {name}', { name: label })}
      title={error || title || path}
      disabled={!workspace?.onOpenFile}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        workspace?.onOpenFile?.(path);
      }}
    >
      {image ? (
        // oxlint-disable-next-line next/no-img-element -- Authenticated image data read through the run's Relay workspace.
        <img
          src={image}
          alt={alt}
          onError={() =>
            setResult({ key, source: '', error: 'Image preview unavailable' })
          }
        />
      ) : (
        <span className="ws-message-image-placeholder">
          {error || !readImage ? (
            <FileImage aria-hidden="true" />
          ) : (
            <LoaderCircle
              className="ws-message-image-loading"
              aria-hidden="true"
            />
          )}
          <span>{label}</span>
          <small>
            {t(
              error || !readImage
                ? 'Image preview unavailable'
                : 'Loading image…',
            )}
          </small>
        </span>
      )}
    </button>
  );
}

const Markdown = memo(function Markdown({
  children,
  onOpenWorkspaceFile,
  workspaceRunId,
  workspaceFilePath,
  renderFlowcharts = false,
  answerProse = false,
}: {
  children: string;
  renderFlowcharts?: boolean;
  answerProse?: boolean;
  onOpenWorkspaceFile?: (
    path: string,
    runId?: string,
    sourcePath?: string,
  ) => void;
  workspaceRunId?: string;
  workspaceFilePath?: string;
}) {
  const readImage = useMemo(
    () =>
      workspaceRunId
        ? createWorkspaceImageReader(workspaceRunId, workspaceFilePath)
        : null,
    [workspaceRunId, workspaceFilePath],
  );
  const workspace = useMemo(
    () => ({
      runId: workspaceRunId,
      filePath: workspaceFilePath,
      readImage,
      onOpenFile: onOpenWorkspaceFile
        ? (path: string) =>
            onOpenWorkspaceFile(path, workspaceRunId, workspaceFilePath)
        : undefined,
    }),
    [workspaceRunId, workspaceFilePath, readImage, onOpenWorkspaceFile],
  );
  return (
    <MarkdownWorkspaceContext.Provider value={workspace}>
      <div
        className={answerProse ? 'ws-markdown steer-answer-prose' : 'ws-markdown'}
      >
        <ReactMarkdown
          remarkPlugins={messageRemarkPlugins}
          rehypePlugins={messageRehypePlugins}
          urlTransform={(url, key, node) =>
            ((onOpenWorkspaceFile && key === 'href' && node.tagName === 'a') ||
              (workspaceRunId && key === 'src' && node.tagName === 'img')) &&
            url.startsWith('file://')
              ? url
              : defaultUrlTransform(url)
          }
          components={{
            pre: renderFlowcharts ? MessageFlowchartPre : 'pre',
            img: MarkdownImage,
            a: ({ children: linkChildren, href = '', title }) => {
              const text = markdownLinkText(linkChildren).trim();
              const rawLink =
                !text ||
                text === href ||
                /^https?:\/\//i.test(text) ||
                text.startsWith('file://');
              const filePath = resolveDocumentFilePath(
                workspaceLinkPath(href),
                workspaceFilePath,
              );
              const external = /^https?:\/\//i.test(href);
              return (
                <a
                  href={
                    filePath && workspaceRunId
                      ? steer.runFileDownloadURL(
                          workspaceRunId,
                          filePath,
                          workspaceFilePath,
                        )
                      : href
                  }
                  title={filePath || title || href}
                  target={external ? '_blank' : undefined}
                  rel={external ? 'noreferrer noopener' : undefined}
                  onClick={
                    filePath && onOpenWorkspaceFile
                      ? (event) => {
                          event.preventDefault();
                          onOpenWorkspaceFile(
                            filePath,
                            workspaceRunId,
                            workspaceFilePath,
                          );
                        }
                      : undefined
                  }
                >
                  <span>
                    {rawLink ? readableLinkLabel(href, title) : linkChildren}
                  </span>
                  {external && <ExternalLink aria-hidden="true" />}
                </a>
              );
            },
          }}
        >
          {children}
        </ReactMarkdown>
      </div>
    </MarkdownWorkspaceContext.Provider>
  );
});

// Keep the elapsed clock local: ticking must not re-render the transcript,
// composer, file tree, or syntax-highlighted diff.
const ResponseStatus = memo(function ResponseStatus({
  message,
  autoApprove = false,
}: {
  message: ChatMessage;
  autoApprove?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const terminal = isTerminalStatus(message.status);
  const { t } = useI18n();
  useEffect(() => {
    if (terminal) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [terminal]);
  const assignments = message.context?.assignments;
  if (assignments?.length && !message.approvals?.length) {
    const active = assignments.filter(row => !row.completedAt).length;
    const duration = formatElapsed(message.runStartedAt || message.createdAt, terminal ? message.runCompletedAt : undefined, now);
    const label = terminal
      ? message.status === 'succeeded' ? '已完成' : message.status === 'cancelled' ? '已停止' : '未完成'
      : active ? `${active} 个子会话处理中` : '正在汇总子会话结果';
    return (
      <span className="ws-coordination-status" aria-live="polite">
        {!terminal && <LoaderCircle className="ws-delegation-spinner" size={14} aria-hidden="true" />}
        {label}
        {duration && <small>· {terminal ? '总用时' : '已运行'} {duration}</small>}
      </span>
    );
  }
  return (
    <span aria-live={terminal ? undefined : 'polite'}>
      {!terminal && message.approvals?.length
        ? `${t(autoApprove ? 'Approving automatically' : 'Waiting for approval')} · ${formatElapsed(message.runStartedAt || message.createdAt, undefined, now) || 'a moment'}`
        : responseStatusLabel(message, now)}
    </span>
  );
});

function CoordinationRows({rows, open}: {rows: NonNullable<ChatSessionRecord['assignments']>; open: (id: string) => void}) {
  const active = rows.filter(row => !row.completedAt).length;
  const [now,setNow] = useState(Date.now);
  useEffect(() => {if (!active) return; const timer = window.setInterval(() => setNow(Date.now()),1000); return () => window.clearInterval(timer)},[active]);
  return <section className="ws-coordination"><header><Split size={14}/>{rows.length} 个子会话 · {active ? `${active} 个处理中` : '全部结束'}</header>{rows.map(row => {
    const Icon = !row.completedAt ? LoaderCircle : row.status === 'succeeded' ? CircleCheck : AlertCircle;
    const label = ({queued:'等待执行',running:'执行中',succeeded:'已完成',cancelled:'已停止',failed:'未完成'} as Record<string,string>)[row.status] || row.status;
    return <button type="button" key={row.id} disabled={row.status==='queued'} onClick={() => open(row.sessionId)}><Icon size={15} className={!row.completedAt?'ws-delegation-spinner':''}/><strong>{row.title}</strong><span>{!row.new && '· 复用已有会话 '}· {label} · {row.completedAt?'用时':'已运行'} {formatElapsed(row.startedAt,row.completedAt,now)}</span><ChevronRight size={12}/></button>
  })}</section>;
}

const DelegationProgress = memo(function DelegationProgress({
  message,
  onOpen,
}: {
  message: ChatMessage;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const status = message.approvals?.length
    ? 'Waiting for approval'
    : message.status === 'queued'
      ? 'Waiting to start'
      : message.status === 'cancelling'
        ? 'Stopping'
        : 'Processing';
  return (
    <button
      type="button"
      className="ws-delegation-progress"
      title={t('Open delegated conversation')}
      aria-label={t('Open delegated conversation')}
      onClick={onOpen}
    >
      <LoaderCircle className="ws-delegation-spinner" aria-hidden="true" />
      <span className="ws-delegation-progress-agent">
        {message.context?.agentName}
      </span>
      <span aria-live="polite">{t(status)}</span>
      <span className="ws-delegation-elapsed">
        ·{' '}
        {formatElapsed(message.runStartedAt || message.createdAt, undefined, now) ||
          'a moment'}
      </span>
      <ArrowUpRight className="ws-delegation-view" aria-hidden="true" />
    </button>
  );
});

type ProcessActivity = NonNullable<ChatMessage['activityLog']>[number];

function ProcessActionIcon({ label }: { label: string }) {
  return actionFamily(label) === 'command' ? (
    <SquareTerminal aria-hidden="true" />
  ) : (
    <Wrench aria-hidden="true" />
  );
}

const ProcessTranscript = memo(function ProcessTranscript({
  items,
  live = false,
}: {
  items: ProcessActivity[];
  live?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className={`ws-chat-process-transcript${live ? ' is-live' : ''}`}
      aria-label={live ? 'Agent work in progress' : 'Agent execution details'}
      aria-live={live ? 'polite' : undefined}
    >
      {items.map((item) =>
        item.children?.length ? (
          <details className="ws-chat-process-group" key={item.id}>
            <summary>
              <ProcessActionIcon label={item.children[0].label} />
              <strong>{t(item.label)}</strong>
              <ChevronRight
                className="ws-chat-process-group-chevron"
                aria-hidden="true"
              />
            </summary>
            <div className="ws-chat-process-group-content">
              {item.children.map((child) => (
                <div className="ws-chat-process-command" key={child.id}>
                  <ProcessActionIcon label={t(child.label)} />
                  <strong>{t(child.label)}</strong>
                  {child.detail && (
                    <small title={child.detail}>{child.detail}</small>
                  )}
                </div>
              ))}
            </div>
          </details>
        ) : item.kind === 'update' && item.detail ? (
          <Markdown key={item.id}>{item.detail}</Markdown>
        ) : (
          <div
            className={`ws-chat-process-action${item.kind === 'action-active' ? ' is-active' : ''}`}
            key={item.id}
          >
            {item.kind === 'action-active' ? (
              <SquareTerminal aria-hidden="true" />
            ) : (
              <Wrench aria-hidden="true" />
            )}
            <strong>{t(item.label)}</strong>
            {item.detail && <small>{item.detail}</small>}
          </div>
        ),
      )}
    </div>
  );
});

function sessionDisplayTitle(
  session: Pick<ChatSessionRecord, 'title' | 'parentConversationId'>,
) {
  // Older delegated sessions store Agent identity before the task title.
  // Keep the stored name intact and separate that metadata only for display.
  return session.parentConversationId
    ? session.title.replace(/^@[^·]+\s·\s/, '') || session.title
    : session.title;
}

function SidebarDisclosure({ className, label, expanded, onToggle }: {
  className: string;
  label: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <Button type="button" variant="ghost" size="icon" className={`ws-sidebar-disclosure ${className}`}
      aria-label={label} aria-expanded={expanded} onClick={onToggle}>
      <ChevronRight aria-hidden="true" />
    </Button>
  );
}

function SessionNavigationItem({
  session,
  active,
  onOpen,
  onDelete,
  onUpdate,
  onRename,
  shared = false,
  expander,
  activeChildren,
  leading,
}: {
  expander?: ReactNode;
  activeChildren?: number;
  leading?: ReactNode;
  shared?: boolean;
  session: ChatSessionRecord;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
  onUpdate: (update: { pinned?: boolean }) => void;
  onRename: () => void;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const { t } = useI18n();
  return (
    <SidebarMenuItem className="ws-session-nav-item">
      {expander}
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? 'page' : undefined}
        onClick={() => {
          onOpen();
          if (isMobile) setOpenMobile(false);
        }}
        title={session.title}
      >
        {leading}
        <span>{sessionDisplayTitle(session)}</span>
        {!!activeChildren && <small title={`${activeChildren} 个子会话处理中`}>{activeChildren}</small>}
        {session.pinned && (
          <Pin className="ws-session-pin" aria-label={t('Pinned')} />
        )}
        {shared && (
          <Users
            className="ws-session-shared-marker"
            aria-label="Collaborative conversation"
          />
        )}
        {!leading && session.parentConversationId && (
          <span className="ws-session-delegation-marker" title={session.title}>
            <ArrowUpRight aria-label="Delegated conversation" />
          </span>
        )}
      </SidebarMenuButton>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <SidebarMenuAction
              className="ws-session-actions"
              aria-label={t('Conversation actions')}
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start">
          <DropdownMenuItem
            onClick={() => onUpdate({ pinned: !session.pinned })}
          >
            {session.pinned ? <PinOff /> : <Pin />}
            {t(session.pinned ? 'Unpin conversation' : 'Pin conversation')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onRename}>
            <Pencil />
            {t('Rename conversation')}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 />
            {t('Delete conversation')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

function SessionNavigationList({
  shares = [],
  sessions,
  activeSessionID,
  expanded,
  onToggleExpanded,
  onOpen,
  onDelete,
  onUpdate,
  onRename,
}: {
  shares?: ResourceShare[];
  sessions: ChatSessionRecord[];
  activeSessionID: string;
  expanded: boolean;
  onToggleExpanded: () => void;
  onOpen: (session: ChatSessionRecord) => void;
  onDelete: (session: ChatSessionRecord) => void;
  onUpdate: (session: ChatSessionRecord, update: { pinned?: boolean }) => void;
  onRename: (session: ChatSessionRecord) => void;
}) {
  const [openParent, setOpenParent] = useState<Record<string, boolean>>({});
  const { children, roots } = useMemo(() => coordinationNavigation(sessions), [sessions]);
  const current = sessions.find(session => session.id === activeSessionID);
  const parent = current?.coordinationOwned ? current.parentConversationId : undefined;
  const activeBranch = parent || (children.has(activeSessionID) ? activeSessionID : undefined);
  useEffect(() => {
    if (activeBranch) setOpenParent(prev => ({ ...prev, [activeBranch]: true }));
  }, [activeBranch, activeSessionID]);
  const visibleSessions = expanded ? roots : recentSessionSubset(roots, parent || activeSessionID);
  const hiddenCount = roots.length - visibleSessions.length;
  const hasMore = roots.length > recentSessionLimit;
  const label = expanded ? 'Show less' : `Show ${hiddenCount} more`;

  const item = (session: ChatSessionRecord, leading?: ReactNode, expander?: ReactNode, activeChildren?: number) => (
    <SessionNavigationItem
      key={session.id}
      session={session}
      leading={leading}
      expander={expander}
      activeChildren={activeChildren}
      shared={shares.some(share => share.owned && share.kind === 'session' && share.resourceId === session.id)}
      active={activeSessionID === session.id}
      onOpen={() => onOpen(session)}
      onDelete={() => onDelete(session)}
      onUpdate={update => onUpdate(session, update)}
      onRename={() => onRename(session)}
    />
  );
  return (
    <SidebarMenuSub className="ws-session-list">
      {visibleSessions.map(session => {
        const rows = children.get(session.id);
        if (!rows) return item(session);
        const open = !!openParent[session.id];
        const states = new Map(session.assignments?.map(row => [row.sessionId, row]));
        const active = rows.filter(child => {
          const state = states.get(child.id);
          return state && !state.completedAt;
        }).length;
        const expander = (
          <SidebarDisclosure className="ws-coord-expander" label={`关联会话 (${rows.length})`} expanded={open}
            onToggle={() => setOpenParent(prev => ({ ...prev, [session.id]: !prev[session.id] }))} />
        );
        return (
          <Fragment key={session.id}>
            {item(session, undefined, expander, active)}
            {open && <li><ul className="ws-coord-nav" aria-label={sessionDisplayTitle(session)}>
              {rows.map(child => {
                const state = states.get(child.id);
                const running = state && !state.completedAt;
                const Icon = !state ? Split : running ? LoaderCircle : state.status === 'succeeded' ? CircleCheck : AlertCircle;
                return item(child, <Icon aria-hidden="true" className={running ? 'ws-delegation-spinner' : undefined} />);
              })}
            </ul></li>}
          </Fragment>
        );
      })}
      {hasMore && (
        <li>
          <button
            type="button"
            className={`ws-session-list-more${expanded ? ' is-expanded' : ''}`}
            aria-expanded={expanded}
            onClick={onToggleExpanded}
          >
            <ChevronDown aria-hidden="true" />
            <span>{label}</span>
          </button>
        </li>
      )}
    </SidebarMenuSub>
  );
}

export default function Fusion() {
  const { t } = useI18n();
  const [authReady, setAuthReady] = useState(false);
  const [gettingStarted, setGettingStarted] = useState(false);
  const gettingStartedWorkspace = useRef('');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [workspaceList, setWorkspaceList] = useState<WorkspaceRecord[]>([]);
  const [workspaceID, setWorkspaceID] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 264;
    const saved = window.localStorage.getItem('steer.sidebarWidth');
    const parsed = saved ? parseInt(saved, 10) : NaN;
    return Number.isFinite(parsed) && parsed >= 200 && parsed <= 420
      ? parsed
      : 264;
  });
  const startSidebarResize = useCallback(
    (event: ReactPointerEvent<HTMLHRElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = sidebarWidth;
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      const listeners = new AbortController();
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onPointerMove = (moveEvent: PointerEvent) => {
        const next = Math.max(
          200,
          Math.min(420, startWidth + moveEvent.clientX - startX),
        );
        setSidebarWidth(next);
      };
      const onPointerUp = (upEvent: PointerEvent) => {
        const next = Math.max(
          200,
          Math.min(420, startWidth + upEvent.clientX - startX),
        );
        window.localStorage.setItem('steer.sidebarWidth', String(next));
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        listeners.abort();
      };

      window.addEventListener('pointermove', onPointerMove, {
        signal: listeners.signal,
      });
      window.addEventListener('pointerup', onPointerUp, {
        signal: listeners.signal,
      });
      window.addEventListener('pointercancel', onPointerUp, {
        signal: listeners.signal,
      });
    },
    [sidebarWidth],
  );
  const [workspaceDialog, setWorkspaceDialog] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [expandedSessionGroups, setExpandedSessionGroups] = useState<
    Set<string>
  >(new Set());
  const [expandedSessionLists, setExpandedSessionLists] = useState<Set<string>>(
    new Set(),
  );
  const [view, setView] = useState<View>('chat');
  const [skillDetailId, setSkillDetailId] = useState<string | null>(null);
  const {
    enabled: automatedReviewEnabled,
    setEnabled: setAutomatedReviewEnabled,
  } = useWorkspaceLabs('codebase-review', authUser?.id, workspaceID);
  const {
    enabled: verificationEnabled,
    setEnabled: setVerificationEnabled,
  } = useWorkspaceLabs('verification', authUser?.id, workspaceID);
  const showLabs =
    view === 'labs' ||
    (view === 'automation' && !automatedReviewEnabled) ||
    (view === 'verification' && !verificationEnabled);
  const [agentTab, setAgentTab] = useState('agents');
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [renamingSession, setRenamingSession] =
    useState<ChatSessionRecord | null>(null);
  const [sessionName, setSessionName] = useState('');
  const [sessionUpdateBusy, setSessionUpdateBusy] = useState(false);
  const [sessionUpdateError, setSessionUpdateError] = useState('');
  const [messageFocus, setMessageFocus] = useState<{
    id: string;
    revision: number;
  } | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setMessageFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [authUser?.id, workspaceID]);
  const [agentList, setAgentList] = useState<AgentItem[]>([]);
  const [projectList, setProjectList] = useState<ProjectRecord[]>([]);
  const [projectGitStatuses, setProjectGitStatuses] = useState<
    Record<string, WorkspaceGitStatus>
  >({});
  const [skillList, setSkillList] = useState<SkillRecord[]>([]);
  const [documentList, setDocumentList] = useState<DocumentRecord[]>([]);
  const [agentSkillAssignments, setAgentSkillAssignments] = useState<
    Record<string, string[]>
  >({});
  const [workspaceSettings, setWorkspaceSettings] =
    useState<WorkspaceSettingsRecord | null>(null);
  const [runtimeNodes, setRuntimeNodes] = useState<RelayNode[]>([]);
  const runtimeCapacityPolls = useRef(new Map<string, number>());
  const [relayConnected, setRelayConnected] = useState(false);
  const [relayError, setRelayError] = useState('');
  const [relayPublicURL, setRelayPublicURL] = useState('http://localhost:8787');
  const [chatAgent, setChatAgent] = useState('');
  const [chatReasoningEffort, setChatReasoningEffort] = useState<string | null>(
    null,
  );
  const [chatModelOverride, setChatModelOverride] = useState<string | null>(
    null,
  );
  const [chatProject, setChatProject] = useState('none');
  const [chatInput, setChatInputState] = useState('');
  const [chatInputRevision, setChatInputRevision] = useState(0);
  const chatInputRef = useRef('');
  const readChatInput = useCallback(() => chatInputRef.current, []);
  const updateChatInput = useCallback((text: string) => {
    chatInputRef.current = text;
  }, []);
  const setChatInput = useCallback((text: string) => {
    chatInputRef.current = text;
    setChatInputState(text);
    setChatInputRevision((revision) => revision + 1);
  }, []);
  const [chatImages, setChatImages] = useState<PendingImage[]>([]);
  const [chatWorking, setChatWorking] = useState(false);
  const [chatSessionLoading, setChatSessionLoading] = useState(false);
  const [activeRunID, setActiveRunID] = useState('');
  const [chatSession, setChatSession] = useState('');
  const [chatSessions, setChatSessions] = useState<ChatSessionRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [resourceShares, setResourceShares] = useState<ResourceShare[]>([]);
  const [sharingTarget, setSharingTarget] = useState<SharingTarget | null>(
    null,
  );
  const [sharingLoading, setSharingLoading] = useState(false);
  const [sharingError, setSharingError] = useState('');
  const [accessShare, setAccessShare] = useState<ResourceShare | null>(null);
  const [collaborationShare, setCollaborationShare] =
    useState<ResourceShare | null>(null);
  const [collaborationSession, setCollaborationSession] =
    useState<ChatSessionRecord>();
  const [collaborationAgent, setCollaborationAgent] = useState<AgentItem>();
  const [collaborationProject, setCollaborationProject] =
    useState<ProjectRecord>();
  const sharedAgentResourcesPresent = useRef(false);
  const sharingRefreshInFlight = useRef(new Set<string>());
  useEffect(() => {
    sharedAgentResourcesPresent.current = projectList.some(
      (project) => project.sharedAgentGrantId,
    );
  }, [projectList]);
  const refreshSharing = useCallback(async () => {
    const wid = steer.workspace();
    if (sharingRefreshInFlight.current.has(wid)) return;
    sharingRefreshInFlight.current.add(wid);
    setSharingLoading(true);
    try {
      const shares = await steer.resourceShares();
      if (wid === steer.workspace()) {
        setResourceShares(shares);
        setSharingError('');
        if (
          sharedAgentResourcesPresent.current ||
          shares.some(
            (share) =>
              share.kind === 'agent' &&
              !share.owned &&
              share.status === 'accepted',
          )
        ) {
          const data = await steer.bootstrap();
          if (wid === steer.workspace()) {
            setAgentList(data.agents.map(agentFromRecord));
            setProjectList(data.projects);
            setChatSessions(data.sessions);
          }
        }
      }
    } catch (error) {
      if (wid === steer.workspace())
        setSharingError(error instanceof Error ? error.message : String(error));
    } finally {
      sharingRefreshInFlight.current.delete(wid);
      if (wid === steer.workspace()) setSharingLoading(false);
    }
  }, []);
  useEffect(() => {
    if (authUser && workspaceID) void Promise.resolve().then(refreshSharing);
  }, [authUser, workspaceID, refreshSharing]);
  useEffect(() => {
    if (!authUser || !workspaceID) return;
    const refresh = () => {
      if (
        document.visibilityState === 'visible' &&
        sharedAgentResourcesPresent.current
      )
        void refreshSharing();
    };
    const timer = window.setInterval(refresh, 10000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [authUser, workspaceID, refreshSharing]);
  const [agentDialog, setAgentDialog] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentItem | null>(null);
  const [deletingAgent, setDeletingAgent] = useState<AgentItem | null>(null);
  const [deletingAgentBusy, setDeletingAgentBusy] = useState(false);
  const [projectDialog, setProjectDialog] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(
    null,
  );
  const [deletingProject, setDeletingProject] = useState<ProjectRecord | null>(
    null,
  );
  const [deletingSession, setDeletingSession] =
    useState<ChatSessionRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletingConversation, setDeletingConversation] = useState(false);
  const [runtimeDialog, setRuntimeDialog] = useState(false);
  const [availableRuntimeNodes, setAvailableRuntimeNodes] = useState<
    RelayNode[]
  >([]);
  const [selectedRuntimeIDs, setSelectedRuntimeIDs] = useState<string[]>([]);
  const [runtimeDiscoveryLoading, setRuntimeDiscoveryLoading] = useState(false);
  const [runtimeClaiming, setRuntimeClaiming] = useState(false);
  const [runtimeDiscoveryError, setRuntimeDiscoveryError] = useState('');
  const [relayEnrollmentToken, setRelayEnrollmentToken] = useState('');
  const relayEnrollmentRequest = useRef(0);
  const [relayEnrollmentInstallURL, setRelayEnrollmentInstallURL] =
    useState('');
  const [relayEnrollmentNodeID, setRelayEnrollmentNodeID] = useState('');
  const [deletingRelayNode, setDeletingRelayNode] = useState<RelayNode | null>(
    null,
  );
  const [deletingRelayNodeBusy, setDeletingRelayNodeBusy] = useState(false);
  const [creatingAgent, setCreatingAgent] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [formError, setFormError] = useState('');
  const [agentRuntime, setAgentRuntime] = useState('');
  const [agentModel, setAgentModel] = useState('Runtime default');
  const activeRun = useRef('');
  const activeTask = useRef('');
  const pendingChatSubmission = useRef(false);
  const activeRunContext = useRef<{
    project?: ProjectRecord;
    executionRuntimeID: string | null;
  }>({ executionRuntimeID: null });
  const pollingRun = useRef('');
  const mounted = useRef(true);
  const gitStatusWorkspace = useRef('');
  const requestedProjectGitStatuses = useRef(new Set<string>());
  const projectGitStatusController = useRef<AbortController | null>(null);
  const workspaceHydrationSequence = useRef(0);
  const sessionLoadSequence = useRef(0);
  const runtimeDiscoverySequence = useRef(0);
  const routeReady = useRef(false);
  const skipRouteWrite = useRef(false);
  const createAgentLock = useRef(false);

  useEffect(() => {
    if (view === 'chat' || !steer.collaboration()) return;
    steer.setCollaboration('');
    activeRun.current = '';
    activeTask.current = '';
    const frame = requestAnimationFrame(() => {
      setActiveRunID('');
      setChatWorking(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);

  useEffect(() => {
    if (!chatSession || collaborationShare) return;
    const last = messages.reduce(
      (latest, message) =>
        message.createdAt && message.createdAt > latest
          ? message.createdAt
          : latest,
      '',
    );
    if (!last) return;
    const frame = requestAnimationFrame(() =>
      setChatSessions((current) =>
        current.map((session) =>
          session.id === chatSession &&
          last > (session.lastMessageAt || session.createdAt)
            ? { ...session, lastMessageAt: last }
            : session,
        ),
      ),
    );
    return () => cancelAnimationFrame(frame);
  }, [chatSession, collaborationShare, messages]);

  const navigationSessions = [...chatSessions].sort(
    (a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
      (b.lastMessageAt || b.createdAt).localeCompare(
        a.lastMessageAt || a.createdAt,
      ) ||
      a.id.localeCompare(b.id),
  );
  const unassignedSessions = navigationSessions.filter(
    (session) =>
      !session.projectId ||
      !projectList.some(
        (project) => !project.deletedAt && project.id === session.projectId,
      ),
  );
  const activeChatSession = collaborationShare
    ? collaborationSession
    : chatSessions.find((session) => session.id === chatSession);
  const sharedAgentProject = projectList.find(
    (project) => project.id === chatProject && project.sharedAgentGrantId,
  );
  const sharedProjectGrants = resourceShares.filter(
    (share) =>
      share.kind === 'agent' &&
      !share.owned &&
      share.status === 'accepted' &&
      (
        sharedAgentProject?.sharedAgentGrantIds || [
          sharedAgentProject?.sharedAgentGrantId,
        ]
      ).includes(share.id),
  );
  const sharedProjectAgents = agentList.filter((agent) =>
    sharedProjectGrants.some((share) => share.resourceId === agent.id),
  );
  const selectedProject = collaborationShare
    ? collaborationProject
    : projectList.find((project) => project.id === chatProject);
  const composerExecutionRuntimeId =
    activeChatSession?.executionRuntimeId || null;
  const sharedExecutionLocked = Boolean(
    collaborationShare ||
    activeChatSession?.sharedAgentGrantId ||
    sharedAgentProject?.sharedAgentGrantId,
  );
  const localProject =
    !sharedExecutionLocked && selectedProject?.workspaceKind === 'local'
      ? selectedProject
      : undefined;
  // Older directory projects may resolve the machine through a runtime
  // binding or the Agent of their most recently created session.
  const legacyProjectSession =
    localProject && !localProject.nodeId && !localProject.runtimeId
      ? chatSessions.reduce<ChatSessionRecord | undefined>(
          (latest, session) =>
            session.projectId === localProject.id &&
            (!latest || session.createdAt > latest.createdAt)
              ? session
              : latest,
          undefined,
        )
      : undefined;
  const machineRuntimeId = localProject
    ? localProject.runtimeId ||
      agentList.find((agent) => agent.id === legacyProjectSession?.agentId)
        ?.runtimeId
    : composerExecutionRuntimeId;
  const composerMachineId =
    localProject?.nodeId ||
    (machineRuntimeId
      ? runtimeNodes.find((node) =>
          node.runtimes?.some((runtime) => runtime.id === machineRuntimeId),
        )?.id
      : undefined);
  const activeSharedAgentAccess =
    sharedAgentProject?.sharedAgentAccess ||
    activeChatSession?.sharedAgentAccess;
  const sharedAgentRevoked = Boolean(
    activeSharedAgentAccess && activeSharedAgentAccess !== 'accepted',
  );
  const sharedReadOnly = Boolean(
    collaborationShare &&
    !collaborationShare.owned &&
    collaborationShare.permission !== 'execute',
  );
  const composerRuntimeRefresh = useRef(false);
  const refreshComposerRuntimes = useCallback(() => {
    if (composerRuntimeRefresh.current) return;
    composerRuntimeRefresh.current = true;
    const requestedWorkspace = steer.workspace();
    const requestedScope = steer.collaboration();
    void steer
      .bootstrap()
      .then((data) => {
        if (
          mounted.current &&
          steer.workspace() === requestedWorkspace &&
          steer.collaboration() === requestedScope
        )
          setRuntimeNodes(data.relay.nodes || []);
      })
      .catch(() => {})
      .finally(() => {
        composerRuntimeRefresh.current = false;
      });
  }, []);
  const runtimeChoices = runtimeNodes.flatMap((node) =>
    (node.runtimes || []).map((runtime) => ({
      value: `${runtime.provider}::${runtime.id}`,
      label: `${node.labels?.name || node.id} / ${t(runtimeProviderName(runtime.provider))}`,
      provider: runtime.provider,
      runtimeId: runtime.id,
      nodeId: node.id,
      models: runtime.models || [],
      defaultModel: runtime.default_model || '',
      modelCatalog: runtime.model_catalog,
      checkedAt: runtime.model_catalog_checked_at || runtime.checked_at,
      supportsReasoningEffort: runtime.supports_reasoning_effort,
      nodeLabels: node.labels,
    })),
  );
  const projectRuntimeChoices =
    !sharedExecutionLocked && (localProject || composerExecutionRuntimeId)
      ? runtimeChoices.filter((runtime) => runtime.nodeId === composerMachineId)
      : undefined;
  const projectChatAgents = agentsForRuntimes(
    agentList.filter((agent) => !agent.shared),
    localProject ? projectRuntimeChoices : undefined,
  );
  const currentAgent = collaborationShare
    ? collaborationAgent
    : sharedAgentProject && sharedProjectAgents.length
      ? sharedProjectAgents.find((agent) => agent.id === chatAgent) ||
        sharedProjectAgents[0]
      : localProject && !chatSession
        ? projectChatAgents.find((agent) => agent.id === chatAgent) ||
          projectChatAgents[0]
        : agentList.find((agent) => agent.id === chatAgent) || agentList[0];
  const sharedAgentGrant =
    sharedProjectGrants.find((share) => share.resourceId === currentAgent?.id) ||
    resourceShares.find(
      (share) => share.id === activeChatSession?.sharedAgentGrantId,
    );
  const projectAgentChanged =
    localProject && !chatSession && currentAgent?.id !== chatAgent;
  const composerModelOverride = projectAgentChanged ? null : chatModelOverride;
  const composerReasoningEffort = projectAgentChanged ? null : chatReasoningEffort;
  const latestExecutionLocation = messages.findLast(
    (message) =>
      message.role === 'agent' &&
      message.runId &&
      (!message.context?.delegationSessionId ||
        message.context.delegationSessionId === chatSession),
  )?.executionLocation;
  const currentMachineName = executionMachineName(
    runtimeNodes,
    composerExecutionRuntimeId,
    composerMachineId || selectedProject?.nodeId,
    currentAgent?.runtimeId,
    latestExecutionLocation?.nodeId,
  );
  const automaticChoices: RuntimeChoice[] = [
    ...new Set(runtimeChoices.map((item) => item.provider)),
  ].map((provider) => ({
    value: `${provider}::`,
    label: `Automatic / ${t(runtimeProviderName(provider))}`,
    provider,
    runtimeId: '',
    models: runtimeChoices
      .filter((item) => item.provider === provider)
      .flatMap((item) => item.models),
    defaultModel:
      runtimeChoices.find((item) => item.provider === provider)?.defaultModel ||
      '',
  }));
  const allRuntimeChoices: RuntimeChoice[] = [
    ...automaticChoices,
    ...runtimeChoices,
  ];
  const agentRuntimeChoices: RuntimeChoice[] =
    editingAgent?.runtimeId &&
    !allRuntimeChoices.some(
      (choice) => choice.runtimeId === editingAgent.runtimeId,
    )
      ? [
          {
            value: `${editingAgent.runtimeProvider || 'unknown'}::${editingAgent.runtimeId}`,
            label: `Unavailable Runtime / ${t(runtimeProviderName(editingAgent.runtimeProvider)) || 'unknown'}`,
            provider: editingAgent.runtimeProvider || 'unknown',
            runtimeId: editingAgent.runtimeId,
            models: [],
            defaultModel: '',
            unavailable: true,
          },
          ...allRuntimeChoices,
        ]
      : allRuntimeChoices;
  const selectedRuntimeChoice = agentRuntimeChoices.find(
    (item) => item.value === agentRuntime,
  );
  const runtimeRows: RuntimeSummary[] = runtimeNodes.map((node) => [
    node,
    node.labels?.location || (node.id.includes('local') ? 'Local' : 'Remote'),
  ]);
  const updateRuntimeCapacity = async (nodeID: string, capacity: number) => {
    const requestedWorkspace = workspaceID;
    runtimeCapacityPolls.current.set(nodeID, capacity);
    try {
      const updated = await steer.updateNodeCapacity(nodeID, capacity);
      setRuntimeNodes((current) =>
        current.map((node) =>
          node.id === nodeID
            ? {
                ...node,
                active: updated.active,
                capacity: updated.capacity,
                desired_capacity: updated.desired_capacity,
                state: updated.state,
                last_seen: updated.last_seen,
              }
            : node,
        ),
      );
      setNotice(`Concurrency for ${nodeID} set to ${capacity}.`);
      void (async () => {
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 2000));
          if (
            !mounted.current ||
            gitStatusWorkspace.current !== requestedWorkspace ||
            runtimeCapacityPolls.current.get(nodeID) !== capacity
          )
            return;
          const data = await steer.bootstrap().catch(() => null);
          if (
            !data ||
            !mounted.current ||
            gitStatusWorkspace.current !== requestedWorkspace ||
            runtimeCapacityPolls.current.get(nodeID) !== capacity
          )
            continue;
          setRuntimeNodes(data.relay.nodes || []);
          const refreshed = data.relay.nodes?.find(
            (node) => node.id === nodeID,
          );
          if (
            refreshed?.capacity === capacity &&
            (refreshed.desired_capacity ?? refreshed.capacity) === capacity
          ) {
            runtimeCapacityPolls.current.delete(nodeID);
            return;
          }
        }
        runtimeCapacityPolls.current.delete(nodeID);
      })();
    } catch (error) {
      if (runtimeCapacityPolls.current.get(nodeID) === capacity)
        runtimeCapacityPolls.current.delete(nodeID);
      setNotice(
        error instanceof Error
          ? error.message
          : 'Could not update Runtime concurrency.',
      );
      throw error;
    }
  };
  const disconnectRuntime = async (bindingID: string) => {
    const requestedWorkspace = workspaceID;
    await steer.disconnectRuntimeBinding(bindingID);
    const data = await steer.bootstrap();
    if (!mounted.current || steer.workspace() !== requestedWorkspace) return;
    setRuntimeNodes(data.relay.nodes || []);
    setNotice(t('Runtime disconnected from this workspace.'));
  };

  const hydrateWorkspace = useCallback(async (id: string) => {
    setCollaborationShare(null);
    setResourceShares([]);
    setSharingTarget(null);
    const sequence = ++workspaceHydrationSequence.current;
    gitStatusWorkspace.current = id;
    projectGitStatusController.current?.abort();
    projectGitStatusController.current = null;
    requestedProjectGitStatuses.current.clear();
    steer.setWorkspace(id);
    const data = await steer.bootstrap();
    if (
      !mounted.current ||
      sequence !== workspaceHydrationSequence.current ||
      steer.workspace() !== id
    )
      return;
    const agents = data.agents.map(agentFromRecord);
    setAgentList(agents);
    setProjectList(data.projects || []);
    setProjectGitStatuses({});
    setSkillList(data.skills || []);
    setDocumentList(data.documents || []);
    setAgentSkillAssignments(data.agentSkills || {});
    setWorkspaceSettings(data.settings || null);
    setInterfaceLanguage(data.settings?.interfaceLanguage || 'auto');
    setChatSessions(data.sessions || []);
    setExpandedSessionGroups(new Set());
    setExpandedSessionLists(new Set());
    setRuntimeNodes(data.relay.nodes || []);
    setRelayConnected(data.relay.connected);
    setRelayError(data.relay.error || '');
    setRelayPublicURL(data.relay.publicUrl || 'http://localhost:8787');
    setChatAgent(agents[0]?.id || '');
    setChatModelOverride(null);
    setChatReasoningEffort(null);
    setChatProject(data.projects?.[0]?.id || 'none');
    const firstRuntime = data.relay.nodes?.flatMap(
      (node) => node.runtimes || [],
    )[0];
    setAgentRuntime(firstRuntime ? `${firstRuntime.provider}::` : '');
    setLoaded(true);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => {
      mounted.current = false;
      window.removeEventListener('keydown', shortcut);
    };
  }, []);

  useEffect(() => {
    const savedWorkspace = window.localStorage.getItem('steer.workspace') || '';
    if (savedWorkspace) steer.setWorkspace(savedWorkspace);
    steer
      .me()
      .then(async (data) => {
        setAuthUser(data.user);
        setWorkspaceList(data.workspaces);
        const selected =
          data.workspaces.find((item) => item.id === savedWorkspace) ||
          data.workspaces[0];
        if (selected) {
          setWorkspaceID(selected.id);
          window.localStorage.setItem('steer.workspace', selected.id);
          await hydrateWorkspace(selected.id);
        }
      })
      .catch((error: unknown) => {
        if (!(error instanceof SteerHTTPError) || error.status !== 401)
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Steer Server is unavailable.',
          );
      })
      .finally(() => setAuthReady(true));
  }, [hydrateWorkspace]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const delegatedRuns = messages.filter(
    (message) =>
      message.role === 'agent' &&
      message.runId &&
      message.context?.delegationSessionId &&
      message.context.delegationSessionId !== chatSession &&
      !isTerminalStatus(message.status),
  );
  const delegatedRunKey = delegatedRuns
    .map((message) => `${message.runId}:${message.context?.taskId || ''}`)
    .join(',');
  useEffect(() => {
    if (!delegatedRunKey) return;
    let cancelled = false;
    let busy = false;
    const runs = delegatedRunKey.split(',').map((pair) => pair.split(':'));
    const refresh = async () => {
      if (busy || cancelled) return;
      busy = true;
      try {
        await Promise.all(
          runs.map(async ([runId, taskId]) => {
            const result = await (
              taskId ? steer.task(taskId) : steer.run(runId)
            ).catch(() => null);
            if (!result || cancelled) return;
            const terminal = isTerminalStatus(result.run.status);
            setMessages((current) =>
              current.map((message) =>
                message.runId === runId
                  ? {
                      ...message,
                      status: result.run.status,
                      text: terminal ? result.content : '',
                      executionLocation: runExecutionLocation(
                        result.events,
                        result.run,
                      ),
                      activity: runActivity(result.events),
                      approvals: pendingRunApprovals(result.events),
                      error: result.error || undefined,
                      runStartedAt:
                        result.run.started_at || message.runStartedAt,
                      runCompletedAt:
                        result.run.completed_at || message.runCompletedAt,
                      updatedAt:
                        result.run.completed_at ||
                        (terminal
                          ? new Date().toISOString()
                          : message.updatedAt),
                    }
                  : message,
              ),
            );
          }),
        );
      } finally {
        busy = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [delegatedRunKey, chatSession]);

  const pollRun = useCallback(async (runID: string) => {
    if (
      activeRun.current !== runID ||
      !mounted.current ||
      pollingRun.current === runID
    )
      return null;
    pollingRun.current = runID;
    const loadSequence = sessionLoadSequence.current;
    const requestedWorkspace = steer.workspace();
    const isCurrent = () =>
      mounted.current &&
      activeRun.current === runID &&
      sessionLoadSequence.current === loadSequence &&
      steer.workspace() === requestedWorkspace;
    try {
      const taskID = activeTask.current;
      const result = taskID ? await steer.task(taskID) : await steer.run(runID);
      if (!isCurrent()) return;
      const terminal = isTerminalStatus(result.run.status);
      const finalDraft = terminal
        ? result.content
        : liveFinalContent(result.events);
      setMessages((current) =>
        current.map((message) =>
          message.runId === runID
            ? {
                ...message,
                text: finalDraft,
                status: result.run.status,
                error: projectRunError(
                  result.error || undefined,
                  activeRunContext.current.project,
                  activeRunContext.current.executionRuntimeID,
                ),
                executionLocation: runExecutionLocation(
                  result.events,
                  result.run,
                ),
                activity: runActivity(result.events),
                approvals: pendingRunApprovals(result.events),
                changes: runFileChanges(result.events),
                activityLog: runActivityLog(
                  result.events,
                  result.run.status === 'succeeded' || Boolean(finalDraft),
                ),
                runStartedAt: result.run.started_at || message.runStartedAt,
                runCompletedAt:
                  result.run.completed_at || message.runCompletedAt,
                updatedAt:
                  result.run.completed_at ||
                  (isTerminalStatus(result.run.status)
                    ? new Date().toISOString()
                    : message.updatedAt),
              }
            : message,
        ),
      );
      if (['succeeded', 'failed', 'cancelled'].includes(result.run.status)) {
        if (!isCurrent()) return;
        const projectID = activeRunContext.current.project?.id;
        if (projectID) {
          requestedProjectGitStatuses.current.delete(projectID);
          setProjectGitStatuses((current) => {
            if (!(projectID in current)) return current;
            const next = { ...current };
            delete next[projectID];
            return next;
          });
        }
        activeRun.current = '';
        activeTask.current = '';
        setActiveRunID('');
        setChatWorking(false);
        return result;
      }
      return result;
    } catch (error) {
      if (!isCurrent()) return null;
      setNotice(
        error instanceof Error
          ? error.message
          : 'Run status could not be loaded.',
      );
      return null;
    } finally {
      if (
        pollingRun.current === runID &&
        sessionLoadSequence.current === loadSequence
      )
        pollingRun.current = '';
    }
  }, []);

  useEffect(() => {
    if (!activeRunID) return;
    const controller = new AbortController();
    let stopped = false;
    let retryTimer = 0;
    let renderTimer = 0;
    let renderFrame = 0;
    let events: RelayEvent[] = [];
    let lastSequence = 0;
    let retryDelay = 600;

    const flushEvents = () => {
      renderFrame = 0;
      if (stopped || activeRun.current !== activeRunID) return;
      const snapshot = [...events];
      const finalDraft = liveFinalContent(snapshot);
      setMessages((current) =>
        current.map((message) =>
          message.runId === activeRunID
            ? {
                ...message,
                text: finalDraft || message.text,
                executionLocation:
                  runExecutionLocation(snapshot) || message.executionLocation,
                activity: runActivity(snapshot),
                approvals: pendingRunApprovals(snapshot),
                activityLog: runActivityLog(snapshot, Boolean(finalDraft)),
                changes: runFileChanges(snapshot),
              }
            : message,
        ),
      );
    };

    const scheduleRender = () => {
      if (renderTimer || renderFrame) return;
      renderTimer = window.setTimeout(() => {
        renderTimer = 0;
        renderFrame = window.requestAnimationFrame(flushEvents);
      }, 32);
    };

    const scheduleReconnect = () => {
      if (stopped || activeRun.current !== activeRunID || retryTimer) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        void connect();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 5_000);
    };

    const connect = async () => {
      try {
        const receiveEvent = (event: RelayEvent) => {
          if (event.sequence <= lastSequence) return;
          lastSequence = event.sequence;
          events.push(event);
          scheduleRender();
        };
        if (activeTask.current)
          await steer.streamTaskEvents(
            activeTask.current,
            lastSequence,
            controller.signal,
            receiveEvent,
          );
        else
          await steer.streamRunEvents(
            activeRunID,
            lastSequence,
            controller.signal,
            receiveEvent,
          );
        if (stopped) return;
        const latest = await pollRun(activeRunID);
        if (
          !latest ||
          (!isTerminalStatus(latest.run.status) &&
            activeRun.current === activeRunID)
        )
          scheduleReconnect();
      } catch {
        if (stopped || controller.signal.aborted) return;
        const latest = await pollRun(activeRunID);
        if (
          stopped ||
          (latest && isTerminalStatus(latest.run.status)) ||
          activeRun.current !== activeRunID
        )
          return;
        if (latest) {
          events = latest.events;
          lastSequence = events.at(-1)?.sequence || lastSequence;
        }
        scheduleReconnect();
      }
    };

    const recoverRun = () => {
      if (stopped || activeRun.current !== activeRunID || !navigator.onLine)
        return;
      void pollRun(activeRunID);
    };

    const recoverVisibleRun = () => {
      if (document.visibilityState === 'visible') recoverRun();
    };

    window.addEventListener('online', recoverRun);
    document.addEventListener('visibilitychange', recoverVisibleRun);

    void pollRun(activeRunID).then((initial) => {
      if (
        stopped ||
        (initial && isTerminalStatus(initial.run.status)) ||
        activeRun.current !== activeRunID
      )
        return;
      if (initial) {
        events = initial.events;
        lastSequence = events.at(-1)?.sequence || 0;
      }
      void connect();
    });

    return () => {
      stopped = true;
      controller.abort();
      window.removeEventListener('online', recoverRun);
      document.removeEventListener('visibilitychange', recoverVisibleRun);
      window.clearTimeout(retryTimer);
      window.clearTimeout(renderTimer);
      if (renderFrame) window.cancelAnimationFrame(renderFrame);
    };
  }, [activeRunID, pollRun]);

  const openChatSession = useCallback(
    async (sessionID: string, shared?: ResourceShare) => {
      setMessageFocus(null);
      if (
        sessionID === chatSession &&
        (shared?.id || '') === steer.collaboration()
      ) {
        setView('chat');
        return true;
      }

      steer.setCollaboration(shared?.id || '');
      setCollaborationShare(shared || null);
      setCollaborationAgent(undefined);
      setCollaborationProject(undefined);
      setCollaborationSession(undefined);
      activeRun.current = '';
      activeTask.current = '';
      pollingRun.current = '';
      setActiveRunID('');
      setChatWorking(false);
      const loadSequence = ++sessionLoadSequence.current;
      const sessionSummary = chatSessions.find(
        (session) => session.id === sessionID,
      );
      setChatSession(sessionID);
      setChatModelOverride(sessionSummary?.modelOverride || null);
      setChatReasoningEffort(sessionSummary?.reasoningEffort || null);
      setMessages([]);
      setChatSessionLoading(true);
      setView('chat');
      if (sessionSummary) {
        setChatAgent(sessionSummary.agentId);
        setChatProject(sessionSummary.projectId || 'none');
        const group = sessionSummary.projectId || noProjectSessionGroup;
        setExpandedSessionGroups((current) => {
          if (current.has(group)) return current;
          const next = new Set(current);
          next.add(group);
          return next;
        });
      }
      try {
        const data = await steer.session(sessionID);
        if (loadSequence !== sessionLoadSequence.current || !mounted.current)
          return;
        chatImages.forEach((image) => URL.revokeObjectURL(image.url));
        setChatImages([]);
        if (!shared) {
          setChatSessions((current) =>
            current.some((session) => session.id === data.session.id)
              ? current.map((session) =>
                  session.id === data.session.id ? data.session : session,
                )
              : [...current, data.session],
          );
        }
        if (shared) {
          setCollaborationSession(data.session);
          setCollaborationProject(data.project);
          if (data.agent) setCollaborationAgent(agentFromRecord(data.agent));
        }
        setChatAgent(data.session.agentId);
        setChatModelOverride(data.session.modelOverride || null);
        setChatReasoningEffort(data.session.reasoningEffort || null);
        setChatProject(data.session.projectId || 'none');
        const group = data.session.projectId || noProjectSessionGroup;
        setExpandedSessionGroups((current) => {
          if (current.has(group)) return current;
          const next = new Set(current);
          next.add(group);
          return next;
        });
        if (data.project && !shared) {
          setProjectList((current) =>
            current.some((project) => project.id === data.project?.id)
              ? current
              : [...current, data.project!],
          );
        }
        const sessionMessages: ChatMessage[] = data.messages.map((message) => ({
          id: message.id,
          context: message.context,
          role: message.role,
          text:
            message.role === 'agent' && !isTerminalStatus(message.status)
              ? ''
              : message.content,
          status: message.status,
          runId: message.relayRunId || undefined,
          error: projectRunError(
            message.error || undefined,
            data.project,
            data.session.executionRuntimeId,
          ),
          createdAt: message.createdAt,
          runStartedAt: message.runStartedAt,
          runCompletedAt: message.runCompletedAt,
          updatedAt: message.updatedAt,
          attachments: message.attachments?.map((attachment) => ({
            ...attachment,
            url: steer.messageAttachmentURL(message.id, attachment.id),
          })),
        }));
        setMessages(sessionMessages);
        setChatSessionLoading(false);
        const storedRunningMessage = sessionMessages.findLast(
          (message) =>
            message.role === 'agent' &&
            Boolean(message.runId) &&
            (!message.context?.delegationSessionId ||
              message.context.delegationSessionId === sessionID) &&
            !isTerminalStatus(message.status),
        );
        if (storedRunningMessage?.runId) {
          activeRun.current = storedRunningMessage.runId;
          activeRunContext.current = {
            project: data.project,
            executionRuntimeID: data.session.executionRuntimeId,
          };
          setActiveRunID(storedRunningMessage.runId);
          setChatWorking(true);
        }
        return true;
      } catch (error) {
        if (loadSequence !== sessionLoadSequence.current || !mounted.current)
          return;
        setChatSessionLoading(false);
        setNotice(
          error instanceof Error
            ? error.message
            : 'Could not open this conversation.',
        );
        return false;
      }
    },
    [chatImages, chatSession, chatSessions],
  );

  const watchCoordination = !collaborationShare && messages.some(m=>m.role==='agent' && m.context?.coordinationWatch);
  const navSignature = useRef('');
  useEffect(() => {
    if (
      !chatSession ||
      view !== 'chat' ||
      (!watchCoordination && !collaborationShare &&
        !resourceShares.some(
          (share) =>
            share.kind === 'session' &&
            share.owned &&
            share.resourceId === chatSession,
        ))
    )
      return;
    let cancelled = false;
    let polling = false;
    const poll = async () => {
      if (
        polling || !shouldPollCollaborativeSession({
          visible: document.visibilityState === 'visible',
          pendingSubmission: pendingChatSubmission.current,
          activeRun: Boolean(activeRun.current),
        })
      )
        return;
      polling = true;
      try {
        let data = await steer.session(chatSession);
        if (cancelled || pendingChatSubmission.current || activeRun.current) return;
        // Phase and history are read separately. If the worker just handed off,
        // fetch the report pair before retiring the decision watcher.
        const tail = data.messages.at(-1);
        if (watchCoordination && tail?.context?.assignments?.length && !tail.context.coordinationWatch) {
          data = await steer.session(chatSession);
          if (cancelled || pendingChatSubmission.current || activeRun.current) return;
        }
        if (watchCoordination && !collaborationShare) {
          const signature=JSON.stringify(data.messages.flatMap(m=>m.role==='agent'?m.context?.assignments || []:[]));
          if(signature!=='[]' && signature!==navSignature.current){const fresh=await steer.bootstrap(); if(cancelled || pendingChatSubmission.current || activeRun.current)return;setChatSessions(fresh.sessions);navSignature.current=signature}
        }
        if (data.sharingPermission)
          setCollaborationShare((current) =>
            current && current.permission !== data.sharingPermission
              ? { ...current, permission: data.sharingPermission! }
              : current,
          );
        setMessages((current) => {
          const previous = new Map(
            current.map((message) => [message.id, message]),
          );
          return data.messages.map((message) => {
            const known = previous.get(message.id);
            return {
              ...known,
              id: message.id,
              role: message.role,
              text: isTerminalStatus(message.status)
                ? message.content
                : known?.text || '',
              status: message.status,
              runId: message.relayRunId || undefined,
              context: message.context,
              createdAt: message.createdAt,
              runStartedAt: message.runStartedAt || known?.runStartedAt,
              runCompletedAt: message.runCompletedAt || known?.runCompletedAt,
              updatedAt: message.updatedAt,
              attachments: message.attachments?.map((attachment) => ({
                ...attachment,
                url: steer.messageAttachmentURL(message.id, attachment.id),
              })),
            };
          });
        });
        const running = data.messages.findLast(
          (message) =>
            message.role === 'agent' &&
            message.relayRunId &&
            !isTerminalStatus(message.status),
        );
        if (running?.relayRunId && activeRun.current !== running.relayRunId) {
          activeRun.current = running.relayRunId;
          activeTask.current = '';
          setActiveRunID(running.relayRunId);
          setChatWorking(true);
        }
      } catch (error) {
        if (!cancelled) {
          setNotice(error instanceof Error ? error.message : String(error));
          setCollaborationShare((current) =>
            current ? { ...current, permission: 'view' } : current,
          );
        }
      } finally {
        polling = false;
      }
    };
    const timer = window.setInterval(
      () => void poll(),
      watchCoordination ? 2000 : collaborationIdlePollInterval,
    );
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [collaborationShare, chatSession, view, resourceShares, watchCoordination]);

  useEffect(() => {
    if (!loaded) return;
    const readRoute = () => {
      skipRouteWrite.current = true;
      const [section, id, conversationID] = window.location.hash
        .slice(1)
        .split('/');
      if (section === 'shared' && id) {
        const share = resourceShares.find(
          (item) =>
            item.id === id &&
            (item.kind === 'session' ||
              (item.kind === 'workflow' && Boolean(conversationID))),
        );
        if (share)
          void openChatSession(
            share.kind === 'workflow' ? conversationID : share.resourceId,
            share.kind === 'workflow'
              ? { ...share, resourceId: conversationID }
              : share,
          );
        return;
      }
      skipRouteWrite.current = true;
      if (section === 'runtimes') {
        setView('agents');
        setAgentTab('runtimes');
      } else if (section === 'agents') {
        setView('agents');
        setAgentTab('agents');
      } else if (section === 'artifacts') {
        setView('chat');
        window.history.replaceState(null, '', '#chat');
      } else if (
        section === 'assets' ||
        section === 'notes' ||
        section === 'settings' ||
        section === 'labs'
      ) {
        setView(section);
      } else if (section === 'automation') {
        setView(automatedReviewEnabled ? 'automation' : 'labs');
      } else if (section === 'verification') {
        setView(verificationEnabled ? 'verification' : 'labs');
        if (!verificationEnabled) {
          window.history.replaceState(null, '', '#labs');
        }
      } else {
        setView('chat');
        if (section === 'chat' && id) void openChatSession(id);
      }
    };
    if (
      !routeReady.current ||
      (window.location.hash.startsWith('#shared/') && !collaborationShare)
    ) {
      readRoute();
      routeReady.current = true;
    }
    window.addEventListener('hashchange', readRoute);
    return () => window.removeEventListener('hashchange', readRoute);
  }, [
    loaded,
    openChatSession,
    resourceShares,
    collaborationShare,
    automatedReviewEnabled,
    verificationEnabled,
  ]);

  useEffect(() => {
    if (!routeReady.current) return;
    if (skipRouteWrite.current) {
      skipRouteWrite.current = false;
      return;
    }
    const section = showLabs
      ? 'labs'
      : view === 'agents' && agentTab === 'runtimes'
        ? 'runtimes'
        : view;
    const id = view === 'chat' ? chatSession : '';
    const hash =
      view === 'chat' && collaborationShare
        ? `#shared/${collaborationShare.id}${collaborationShare.kind === 'workflow' ? `/${chatSession}` : ''}`
        : `#${section}${id ? `/${id}` : ''}`;
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  }, [agentTab, chatSession, view, collaborationShare, showLabs]);

  const loadProjectGitStatus = (projectID: string) => {
    if (
      projectID === 'none' ||
      requestedProjectGitStatuses.current.has(projectID)
    )
      return;
    const requestedWorkspace = steer.workspace();
    projectGitStatusController.current?.abort();
    const controller = new AbortController();
    projectGitStatusController.current = controller;
    requestedProjectGitStatuses.current.add(projectID);
    void steer
      .projectGitStatus(projectID, controller.signal)
      .then((result) => {
        if (
          !mounted.current ||
          gitStatusWorkspace.current !== requestedWorkspace ||
          steer.workspace() !== requestedWorkspace
        )
          return;
        if (result.git)
          setProjectGitStatuses((current) => ({
            ...current,
            [projectID]: result.git!,
          }));
      })
      .catch(() => {
        if (
          gitStatusWorkspace.current === requestedWorkspace &&
          steer.workspace() === requestedWorkspace
        )
          requestedProjectGitStatuses.current.delete(projectID);
      })
      .finally(() => {
        if (projectGitStatusController.current === controller)
          projectGitStatusController.current = null;
      });
  };

  const openCollaborativeSession = async (share: ResourceShare) => {
    if (share.status === 'pending') {
      share = {
        ...share,
        ...(await steer.acceptResourceShare(share.id)),
        owned: share.owned,
      };
    }
    await refreshSharing();
    await openChatSession(share.resourceId, { ...share, status: 'accepted' });
  };

  const startNewChat = (projectID = 'none', authorizedAgentID?: string) => {
    setMessageFocus(null);
    const authorizedProject = projectList.find(
      (project) => project.id === projectID && project.sharedAgentGrantId,
    );
    const authorizedAgent =
      authorizedAgentID ||
      resourceShares.find(
        (share) =>
          (
            authorizedProject?.sharedAgentGrantIds || [
              authorizedProject?.sharedAgentGrantId,
            ]
          ).includes(share.id) && share.status === 'accepted',
      )?.resourceId;
    steer.setCollaboration('');
    setCollaborationShare(null);
    if (authorizedAgent) setChatAgent(authorizedAgent);
    else if (currentAgent?.shared || collaborationShare)
      setChatAgent(agentList.find((agent) => !agent.shared)?.id || '');
    sessionLoadSequence.current += 1;
    activeRun.current = '';
    activeTask.current = '';
    pollingRun.current = '';
    activeRunContext.current = { executionRuntimeID: null };
    setActiveRunID('');
    setChatWorking(false);
    setChatSessionLoading(false);
    setMessages([]);
    setChatSession('');
    setChatModelOverride(null);
    setChatReasoningEffort(null);
    setChatInput('');
    chatImages.forEach((image) => URL.revokeObjectURL(image.url));
    setChatImages([]);
    setChatProject(projectID);
    setView('chat');
  };

  const openProject = (projectID: string) => {
    const project = projectList.find((project) => project.id === projectID);
    if (
      project?.sharedAgentAccess &&
      project.sharedAgentAccess !== 'accepted'
    ) {
      const latest = chatSessions
        .filter((session) => session.projectId === projectID)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (latest) void openChatSession(latest.id);
      return;
    }
    loadProjectGitStatus(projectID);
    startNewChat(projectID);
  };

  const selectChatProject = (projectID: string) => {
    loadProjectGitStatus(projectID);
    setChatProject(projectID);
  };

  const send = async (override?: string, options?: TaskMessageOptions) => {
    const text = (override ?? chatInputRef.current).trim();
    const images = override ? [] : chatImages;
    if (
      (!text && images.length === 0) ||
      chatWorking ||
      sharedAgentRevoked ||
      !currentAgent ||
      sharedReadOnly
    )
      return false;
    pendingChatSubmission.current = true;
    const optimisticID = `local-${Date.now()}`;
    const loadSequence = sessionLoadSequence.current;
    const requestedWorkspace = steer.workspace();
    const isCurrent = () =>
      mounted.current &&
      sessionLoadSequence.current === loadSequence &&
      steer.workspace() === requestedWorkspace;
    const startedAt = new Date().toISOString();
    setMessages((current) => [
      ...current,
      {
        id: optimisticID,
        role: 'user',
        text,
        createdAt: startedAt,
        attachments: images.map((image) => ({
          id: image.id,
          name: image.file.name,
          contentType: image.file.type,
          size: image.file.size,
          url: image.url,
        })),
      },
    ]);
    setChatInput('');
    setChatWorking(true);
    try {
      let conversationId = chatSession;
      let createdSharedSession: ChatSessionRecord | undefined;
      if (!conversationId && sharedAgentProject?.sharedAgentGrantId) {
        if (!sharedAgentGrant)
          throw new Error(t('Authorized project unavailable.'));
        createdSharedSession = await steer.sharedAgentConversation(
          sharedAgentGrant.id,
        );
        conversationId = createdSharedSession.id;
        setChatSession(conversationId);
        setChatSessions((current) => [
          createdSharedSession!,
          ...current.filter((session) => session.id !== conversationId),
        ]);
      }
      const result = await steer.createTask({
        prompt: text,
        ...options,
        agentId: currentAgent.id,
        ...(!options?.targetAgentId
          ? {
              model: composerModelOverride || '',
              reasoningEffort: composerReasoningEffort || '',
            }
          : {}),
        ...(chatProject !== 'none' ? { projectId: chatProject } : {}),
        ...(conversationId ? { conversationId } : {}),
        images: images.map((image) => image.file),
      });
      if (!isCurrent()) return false;
      const persistedAttachments = result.userMessage.attachments?.map(
        (attachment) => ({
          ...attachment,
          url: steer.messageAttachmentURL(result.userMessage.id, attachment.id),
        }),
      );
      if (persistedAttachments?.length === images.length)
        images.forEach((image) => URL.revokeObjectURL(image.url));
      setChatImages([]);
      if (projectAgentChanged) {
        setChatAgent(currentAgent.id);
        setChatModelOverride(composerModelOverride);
        setChatReasoningEffort(composerReasoningEffort);
      }
      setChatSession(result.sessionId);
      setExpandedSessionGroups((current) => {
        const group =
          chatProject === 'none' ? noProjectSessionGroup : chatProject;
        if (current.has(group)) return current;
        const next = new Set(current);
        next.add(group);
        return next;
      });
      if (!collaborationShare)
        setChatSessions((current) => {
          const now = new Date().toISOString();
          const session: ChatSessionRecord = {
            ...createdSharedSession,
            id: result.sessionId,
            title: (text || images[0]?.file.name || 'Image').slice(0, 72),
            agentId: currentAgent.id,
            modelOverride: composerModelOverride,
            reasoningEffort: composerReasoningEffort,
            projectId: chatProject === 'none' ? null : chatProject,
            executionRuntimeId:
              currentAgent.runtimeId ||
              runtimeNodes
                .find(
                  (node) =>
                    node.id ===
                    (localProject ? composerMachineId : selectedProject?.nodeId),
                )
                ?.runtimes?.find(
                  (runtime) =>
                    runtime.provider === currentAgent.runtimeProvider,
                )?.id ||
              null,
            workspaceKey: null,
            createdAt: now,
            updatedAt: now,
            lastMessageAt: now,
          };
          const existing = current.find((item) => item.id === session.id);
          return [
            existing
              ? {
                  ...existing,
                  title:
                    existing.sharedAgentGrantId && !messages.length
                      ? session.title
                      : existing.title,
                  updatedAt: now,
                  lastMessageAt: now,
                  agentId: currentAgent.id,
                  modelOverride: composerModelOverride,
                  reasoningEffort: composerReasoningEffort,
                  sharedAgentGrantId:
                    sharedAgentGrant?.id || existing.sharedAgentGrantId,
                  sharedAgentAccess: sharedAgentGrant
                    ? 'accepted'
                    : existing.sharedAgentAccess,
                  executionRuntimeId:
                    currentAgent.runtimeId || existing.executionRuntimeId,
                }
              : session,
            ...current.filter((item) => item.id !== session.id),
          ];
        });
      if (result.delegationSession) {
        const child = result.delegationSession;
        setChatSessions((current) => [
          child,
          ...current.filter((item) => item.id !== child.id),
        ]);
        setMessages((current) => [
          ...current.map((item) =>
            item.id === optimisticID
              ? {
                  ...item,
                  id: result.userMessage.id,
                  context: result.userMessage.context,
                  attachments: persistedAttachments || item.attachments,
                }
              : item,
          ),
          {
            id: result.assistantMessage.id,
            context: result.assistantMessage.context,
            role: 'agent',
            text: '',
            status: result.status,
            runId: result.runId,
            createdAt: startedAt,
          },
        ]);
        setChatWorking(false);
        return true;
      }
      activeRun.current = result.runId;
      activeTask.current = result.taskId;
      activeRunContext.current = {
        project: selectedProject,
        executionRuntimeID: composerExecutionRuntimeId,
      };
      setActiveRunID(result.runId);
      setMessages((current) => [
        ...current.map((item) =>
          item.id === optimisticID
            ? {
                ...item,
                id: result.userMessage.id,
                context: result.userMessage.context,
                attachments: persistedAttachments || item.attachments,
              }
            : item,
        ),
        {
          id: result.assistantMessage.id,
          context: result.assistantMessage.context,
          role: 'agent',
          text: '',
          status: result.status,
          runId: result.runId,
          createdAt: startedAt,
          activity: 'Starting Agent',
          activityLog: [{ id: 'starting-agent', label: 'Starting Agent' }],
        },
      ]);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      setMessages((current) =>
        current.filter((message) => message.id !== optimisticID),
      );
      setChatInput(text);
      setNotice(
        error instanceof Error ? error.message : 'Could not submit the run.',
      );
      setChatWorking(false);
      return false;
    } finally {
      pendingChatSubmission.current = false;
    }
  };

  const stop = async () => {
    if (!activeRun.current) return;
    try {
      if (activeTask.current) await steer.cancelTask(activeTask.current);
      else await steer.cancelRun(activeRun.current);
      setNotice('Stopping the current run…');
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Could not stop the run.',
      );
    }
  };

  const saveProject = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creatingProject) return;
    const data = new FormData(event.currentTarget);
    const name = formValue(data, 'name');
    const workspaceKind = formValue(data, 'projectType') || 'local';
    const workspaceSource =
      workspaceKind === 'git'
        ? formValue(data, 'repositoryUrl')
        : formValue(data, 'path');
    const nodeId = formValue(data, 'nodeId');
    if (!name || !workspaceSource) {
      setFormError(
        workspaceKind === 'git'
          ? 'Enter a project name and Git repository URL.'
          : 'Enter a project name and directory path.',
      );
      return;
    }
    if (workspaceKind === 'local' && !nodeId) {
      setFormError('Choose the machine where this directory exists.');
      return;
    }
    setCreatingProject(true);
    setFormError('');
    try {
      const input = {
        name,
        workspaceKind,
        workspaceSource,
        workspaceRef: formValue(data, 'ref') || null,
        workspaceSubdir: formValue(data, 'subdir') || null,
        executionMode:
          workspaceKind === 'git' ? 'session_worktree' : 'in_place',
        runtimeId: null,
        nodeId: workspaceKind === 'local' ? nodeId : null,
      } as const;
      const project = editingProject
        ? await steer.updateProject(editingProject.id, input)
        : await steer.createProject(input);
      setProjectList((current) =>
        editingProject
          ? current.map((item) => (item.id === project.id ? project : item))
          : [project, ...current],
      );
      requestedProjectGitStatuses.current.delete(project.id);
      setProjectGitStatuses((current) => {
        if (!(project.id in current)) return current;
        const next = { ...current };
        delete next[project.id];
        return next;
      });
      if (!editingProject) startNewChat(project.id);
      setProjectDialog(false);
      setEditingProject(null);
      setNotice(
        editingProject
          ? 'Project updated.'
          : workspaceKind === 'git'
            ? 'Git project added. Each conversation gets an isolated worktree.'
            : 'Directory project added on the selected machine.',
      );
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : 'Could not add project.',
      );
    } finally {
      setCreatingProject(false);
    }
  };

  const deleteSelectedProject = async () => {
    if (!deletingProject || deleting) return;
    setDeleting(true);
    try {
      const deleted = await steer.deleteProject(deletingProject.id);
      setProjectList((current) =>
        current.map((item) => (item.id === deleted.id ? deleted : item)),
      );
      requestedProjectGitStatuses.current.delete(deleted.id);
      setProjectGitStatuses((current) => {
        if (!(deleted.id in current)) return current;
        const next = { ...current };
        delete next[deleted.id];
        return next;
      });
      if (!chatSession && chatProject === deleted.id) {
        setChatProject('none');
      }
      setDeletingProject(null);
      setNotice(
        'Project deleted. Existing conversations keep their execution context.',
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Could not delete Project.',
      );
    } finally {
      setDeleting(false);
    }
  };

  const updateSessionNavigation = async (
    session: ChatSessionRecord,
    update: { title?: string; pinned?: boolean },
  ) => {
    try {
      const updated = await steer.updateSession(session.id, update);
      setChatSessions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      return true;
    } catch (error) {
      const text =
        error instanceof Error
          ? error.message
          : t('Could not update conversation.');
      setNotice(text);
      setSessionUpdateError(text);
      return false;
    }
  };
  const beginRename = (session: ChatSessionRecord) => {
    setRenamingSession(session);
    setSessionName(sessionDisplayTitle(session));
    setSessionUpdateError('');
  };

  const deletionChildren = deletingSession ? chatSessions.filter(session =>
    session.coordinationOwned && session.parentConversationId === deletingSession.id,
  ).map(session => session.id) : [];
  const deleteSelectedSession = async () => {
    if (!deletingSession || deletingConversation) return;
    if (deletingSession.id === chatSession && chatWorking) {
      setDeletingSession(null);
      setNotice('Stop the current run before deleting this conversation.');
      return;
    }
    setDeletingConversation(true);
    try {
      const deleted = await steer.deleteSession(deletingSession.id, deletionChildren);
      const removed = new Set([deleted.id, ...deletionChildren]);
      setChatSessions((current) =>
        current.filter((session) => !removed.has(session.id)),
      );
      if (removed.has(chatSession)) {
        startNewChat(deleted.projectId || 'none');
      }
      setDeletingSession(null);
      setNotice('Conversation deleted.');
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'Could not delete conversation.',
      );
    } finally {
      setDeletingConversation(false);
    }
  };

  useEffect(() => {
    if (!agentDialog) return;
    const requestedWorkspace = workspaceID;
    let cancelled = false;
    void steer
      .bootstrap()
      .then((data) => {
        if (
          !cancelled &&
          mounted.current &&
          steer.workspace() === requestedWorkspace
        ) {
          setRuntimeNodes(data.relay.nodes || []);
        }
      })
      .catch(() => {
        if (!cancelled && steer.workspace() === requestedWorkspace)
          setNotice(
            'Could not refresh Runtime models. Close and reopen the Agent editor to retry.',
          );
      });
    return () => {
      cancelled = true;
    };
  }, [agentDialog, workspaceID]);

  useEffect(() => {
    if (!authReady || !authUser || !loaded || !workspaceID) return;
    const key = `steer.firstLoginGuide:${authUser?.id || 'local'}`;
    if (gettingStartedWorkspace.current === key) return;
    gettingStartedWorkspace.current = key;
    const firstVisit = !window.localStorage.getItem(key);
    setGettingStarted(firstVisit && chatSessions.length === 0);
  }, [authReady, loaded, workspaceID, authUser, chatSessions.length]);

  const openNewAgent = () => {
    setEditingAgent(null);
    setAgentRuntime(
      automaticChoices[0]?.value || runtimeChoices[0]?.value || '',
    );
    setAgentModel('Runtime default');
    setFormError('');
    setAgentDialog(true);
  };

  const openAgentEditor = (agent: AgentItem) => {
    setEditingAgent(agent);
    setAgentRuntime(
      agent.runtimeId
        ? `${agent.runtimeProvider || 'unknown'}::${agent.runtimeId}`
        : `${agent.runtimeProvider || ''}::`,
    );
    setAgentModel(agent.model || 'Runtime default');
    setFormError('');
    setAgentDialog(true);
  };

  const saveAgent = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createAgentLock.current) return;
    const data = new FormData(event.currentTarget);
    const name = formValue(data, 'name');
    if (!name || !selectedRuntimeChoice || selectedRuntimeChoice.unavailable) {
      setFormError(
        !name
          ? 'Enter an Agent name.'
          : selectedRuntimeChoice?.unavailable
            ? 'The previously selected Runtime is unavailable. Select an active Runtime.'
            : 'Connect Relay and select a Runtime.',
      );
      return;
    }
    createAgentLock.current = true;
    setCreatingAgent(true);
    setFormError('');
    try {
      const input = {
        name,
        role: formValue(data, 'role') || 'General execution',
        instructions: formValue(data, 'instructions'),
        runtimeProvider: selectedRuntimeChoice.provider,
        runtimeId: selectedRuntimeChoice.runtimeId || null,
        model: agentModel === 'Runtime default' ? null : agentModel,
      };
      const saved = editingAgent
        ? await steer.updateAgent(editingAgent.id, input)
        : await steer.createAgent(input);
      const selectedSkillIDs = data.getAll('skills').map(String);
      await steer.setAgentSkills(saved.id, selectedSkillIDs);
      setAgentSkillAssignments((current) => ({
        ...current,
        [saved.id]: selectedSkillIDs,
      }));
      setAgentList((current) =>
        editingAgent
          ? current.map((agent) =>
              agent.id === saved.id ? agentFromRecord(saved) : agent,
            )
          : [...current, agentFromRecord(saved)],
      );
      setChatAgent((current) => current || saved.id);
      setAgentDialog(false);
      setEditingAgent(null);
      setNotice(editingAgent ? 'Agent updated.' : 'Agent created.');
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : 'Could not save Agent.',
      );
    } finally {
      createAgentLock.current = false;
      setCreatingAgent(false);
    }
  };

  const deleteSelectedAgent = async () => {
    if (!deletingAgent || deletingAgentBusy) return;
    setDeletingAgentBusy(true);
    try {
      const deleted = await steer.deleteAgent(deletingAgent.id);
      setAgentList((current) =>
        current.filter((agent) => agent.id !== deleted.id),
      );
      setAgentSkillAssignments((current) => {
        const next = { ...current };
        delete next[deleted.id];
        return next;
      });
      if (chatAgent === deleted.id) {
        setChatAgent(
          agentList.find((agent) => agent.id !== deleted.id)?.id || '',
        );
      }
      setDeletingAgent(null);
      setNotice('Agent deleted.');
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Could not delete Agent.',
      );
    } finally {
      setDeletingAgentBusy(false);
    }
  };

  const discoverRuntimes = async () => {
    const sequence = ++runtimeDiscoverySequence.current;
    const requestedWorkspace = workspaceID;
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12_000);
    setRuntimeDiscoveryLoading(true);
    setRuntimeDiscoveryError('');
    try {
      const nodes = await steer.relayNodes(controller.signal);
      if (
        !mounted.current ||
        sequence !== runtimeDiscoverySequence.current ||
        steer.workspace() !== requestedWorkspace
      )
        return;
      setAvailableRuntimeNodes(nodes);
      setSelectedRuntimeIDs((current) =>
        current.filter((id) =>
          nodes.some((node) =>
            node.runtimes?.some((runtime) => runtime.id === id),
          ),
        ),
      );
    } catch (error) {
      if (
        !mounted.current ||
        sequence !== runtimeDiscoverySequence.current ||
        steer.workspace() !== requestedWorkspace
      )
        return;
      setRuntimeDiscoveryError(
        timedOut
          ? t(
              'Relay Node refresh timed out. Check the Steer Server and Relay Server connection.',
            )
          : error instanceof Error
            ? error.message
            : 'Could not refresh Relay.',
      );
    } finally {
      window.clearTimeout(timeout);
      if (mounted.current && sequence === runtimeDiscoverySequence.current)
        setRuntimeDiscoveryLoading(false);
    }
  };

  const setupRuntimeReady = runtimeNodes.some((node) => node.runtimes?.length);
  const setupAgentReady = agentList.some((agent) =>
    runtimeChoices.some(
      (runtime) =>
        runtime.provider === agent.runtimeProvider &&
        (!agent.runtimeId || agent.runtimeId === runtime.runtimeId),
    ),
  );
  const setupProject = projectList.find(
    (project) =>
      !project.deletedAt &&
      agentList.some((agent) =>
        runtimeNodes.some(
          (node) =>
            (project.workspaceKind !== 'local' || node.id === project.nodeId) &&
            node.runtimes?.some(
              (runtime) =>
                runtime.provider === agent.runtimeProvider &&
                (!agent.runtimeId || agent.runtimeId === runtime.id),
            ),
        ),
      ),
  );
  const setupCurrentStep = !setupRuntimeReady
    ? 0
    : !setupAgentReady
      ? 1
      : !setupProject
        ? 2
        : 3;
  useEffect(() => {
    if (
      !loaded ||
      !gettingStarted ||
      runtimeDialog ||
      agentDialog ||
      projectDialog
    )
      return;
    const frame = window.requestAnimationFrame(() => {
      if (setupCurrentStep < 2) {
        setView('agents');
        setAgentTab(setupCurrentStep === 0 ? 'runtimes' : 'agents');
      } else if (setupCurrentStep === 2) {
        setSidebarOpen(true);
      } else if (setupProject) {
        const matching = agentList.find((agent) =>
          runtimeNodes.some(
            (node) =>
              (setupProject.workspaceKind !== 'local' ||
                node.id === setupProject.nodeId) &&
              node.runtimes?.some(
                (runtime) =>
                  runtime.provider === agent.runtimeProvider &&
                  (!agent.runtimeId || runtime.id === agent.runtimeId),
              ),
          ),
        );
        if (matching) setChatAgent(matching.id);
        setChatProject(setupProject.id);
        setView('chat');
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    loaded,
    gettingStarted,
    runtimeDialog,
    agentDialog,
    projectDialog,
    setupCurrentStep,
    setupProject,
    agentList,
    runtimeNodes,
  ]);

  const markGuideShown = useCallback(() => {
    if (authUser)
      window.localStorage.setItem(
        `steer.firstLoginGuide:${authUser.id}`,
        'seen',
      );
  }, [authUser]);

  const leaveGettingStarted = () => {
    window.localStorage.setItem(
      `steer.firstLoginGuide:${authUser?.id || 'local'}`,
      'dismissed',
    );
    setGettingStarted(false);
  };
  const setupStep = (step: number) => {
    if (step === 0) openRuntimeDialog();
    if (step === 1) openNewAgent();
    if (step === 2) {
      setEditingProject(null);
      setFormError('');
      setProjectDialog(true);
    }
    if (step === 3 && setupProject) {
      const agent = agentList.find((agent) =>
        runtimeNodes.some(
          (node) =>
            (setupProject.workspaceKind !== 'local' ||
              node.id === setupProject.nodeId) &&
            node.runtimes?.some(
              (runtime) =>
                runtime.provider === agent.runtimeProvider &&
                (!agent.runtimeId || runtime.id === agent.runtimeId),
            ),
        ),
      );
      if (agent) setChatAgent(agent.id);
      startNewChat(setupProject.id);
      leaveGettingStarted();
      window.requestAnimationFrame(() =>
        document
          .querySelector<HTMLTextAreaElement>('[data-onboarding="chat"]')
          ?.focus(),
      );
    }
  };

  const openRuntimeDialog = () => {
    relayEnrollmentRequest.current++;
    setRuntimeDialog(true);
    setRelayEnrollmentToken('');
    setRelayEnrollmentInstallURL('');
    setRelayEnrollmentNodeID('');
    void discoverRuntimes();
  };

  const claimSelectedRuntimes = async () => {
    if (!selectedRuntimeIDs.length || runtimeClaiming) return;
    const requestedWorkspace = workspaceID;
    setRuntimeClaiming(true);
    setRuntimeDiscoveryError('');
    try {
      const selectedNode = availableRuntimeNodes.find((node) =>
        node.runtimes?.some((runtime) =>
          selectedRuntimeIDs.includes(runtime.id),
        ),
      );
      if (!selectedNode) {
        throw new Error('Select Runtime instances from one Relay Node.');
      }
      const nodeRuntimeIDs = selectedRuntimeIDs.filter((runtimeID) =>
        selectedNode.runtimes?.some((runtime) => runtime.id === runtimeID),
      );
      const nodes = await steer.bindRelayNode(selectedNode.id, nodeRuntimeIDs);
      if (!mounted.current || steer.workspace() !== requestedWorkspace) return;
      const count = selectedRuntimeIDs.length;
      setRuntimeNodes(nodes);
      if (gettingStarted) setRuntimeDialog(false);
      setSelectedRuntimeIDs([]);
      setNotice(`${count} Runtime${count === 1 ? '' : 's'} added.`);
      await discoverRuntimes();
    } catch (error) {
      if (!mounted.current || steer.workspace() !== requestedWorkspace) return;
      setRuntimeDiscoveryError(
        error instanceof Error ? error.message : 'Could not add Runtimes.',
      );
    } finally {
      if (mounted.current && steer.workspace() === requestedWorkspace)
        setRuntimeClaiming(false);
    }
  };

  const createRelayEnrollment = async () => {
    const requestID = ++relayEnrollmentRequest.current;
    const requestedWorkspace = steer.workspace();
    setRuntimeDiscoveryError('');
    try {
      const apiURL = new URL(steerAPIBaseURL, window.location.origin);
      const enrollment = await steer.createRelayNodeEnrollment({
        relayServerUrl: relayPublicURL,
        steerServerUrl: apiURL.href.replace(/\/$/, ''),
      });
      if (
        !mounted.current ||
        steer.workspace() !== requestedWorkspace ||
        requestID !== relayEnrollmentRequest.current
      )
        return;
      setSelectedRuntimeIDs([]);
      setRelayEnrollmentToken(enrollment.token);
      setRelayEnrollmentInstallURL(
        `${apiURL.href.replace(/\/$/, '')}${enrollment.installPath}`,
      );
      setRelayEnrollmentNodeID(enrollment.nodeId);
    } catch (error) {
      if (
        !mounted.current ||
        steer.workspace() !== requestedWorkspace ||
        requestID !== relayEnrollmentRequest.current
      )
        return;
      setRuntimeDiscoveryError(
        error instanceof Error
          ? error.message
          : 'Could not create an installation token.',
      );
    }
  };

  const deleteSelectedRelayNode = async () => {
    if (!deletingRelayNode || deletingRelayNodeBusy) return;
    setDeletingRelayNodeBusy(true);
    try {
      await steer.deleteRelayNode(deletingRelayNode.id);
      const removedRuntimeIDs = new Set(
        (deletingRelayNode.runtimes || []).map((runtime) => runtime.id),
      );
      setAvailableRuntimeNodes((current) =>
        current.filter((node) => node.id !== deletingRelayNode.id),
      );
      setRuntimeNodes((current) =>
        current.filter((node) => node.id !== deletingRelayNode.id),
      );
      setSelectedRuntimeIDs((current) =>
        current.filter((runtimeID) => !removedRuntimeIDs.has(runtimeID)),
      );
      if (relayEnrollmentNodeID === deletingRelayNode.id) {
        setRelayEnrollmentToken('');
        setRelayEnrollmentInstallURL('');
        setRelayEnrollmentNodeID('');
      }
      setDeletingRelayNode(null);
      setNotice('Offline Relay Node removed.');
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Could not remove Relay Node.',
      );
    } finally {
      setDeletingRelayNodeBusy(false);
    }
  };

  const submitAuth = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (authSubmitting) return;
    setAuthSubmitting(true);
    setAuthError('');
    const values = new FormData(event.currentTarget);
    try {
      const data =
        authMode === 'register'
          ? await steer.register({
              email: formValue(values, 'email'),
              password: formValue(values, 'password'),
              displayName: formValue(values, 'displayName'),
            })
          : await steer.login({
              email: formValue(values, 'email'),
              password: formValue(values, 'password'),
            });
      const workspace = data.workspaces[0];
      setAuthUser(data.user);
      setWorkspaceList(data.workspaces);
      if (workspace) {
        setWorkspaceID(workspace.id);
        window.localStorage.setItem('steer.workspace', workspace.id);
        await hydrateWorkspace(workspace.id);
      }
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : 'Authentication failed.',
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const activateWorkspace = async (workspace: WorkspaceRecord) => {
    if (workspace.id === workspaceID) return;
    gettingStartedWorkspace.current = '';
    sessionLoadSequence.current += 1;
    setLoaded(false);
    workspaceHydrationSequence.current += 1;
    setLoadError('');
    setWorkspaceID(workspace.id);
    window.localStorage.setItem('steer.workspace', workspace.id);
    setView('chat');
    setChatSession('');
    setChatModelOverride(null);
    setChatReasoningEffort(null);
    setMessages([]);
    activeRun.current = '';
    activeTask.current = '';
    pollingRun.current = '';
    setActiveRunID('');
    setChatWorking(false);
    setChatSessionLoading(false);
    try {
      await hydrateWorkspace(workspace.id);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'Could not load workspace.',
      );
    }
  };

  const createWorkspace = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creatingWorkspace) return;
    setCreatingWorkspace(true);
    setFormError('');
    const values = new FormData(event.currentTarget);
    try {
      const workspace = await steer.createWorkspace(formValue(values, 'name'));
      setWorkspaceList((current) => [...current, workspace]);
      setWorkspaceDialog(false);
      await activateWorkspace(workspace);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : 'Could not create workspace.',
      );
    } finally {
      setCreatingWorkspace(false);
    }
  };

  const logout = async () => {
    workspaceHydrationSequence.current += 1;
    sessionLoadSequence.current += 1;
    activeRun.current = '';
    activeTask.current = '';
    pollingRun.current = '';
    setActiveRunID('');
    setChatWorking(false);
    setChatSessionLoading(false);
    await steer.logout().catch(() => undefined);
    steer.setWorkspace('');
    window.localStorage.removeItem('steer.workspace');
    setAuthUser(null);
    setWorkspaceList([]);
    setWorkspaceID('');
    gitStatusWorkspace.current = '';
    projectGitStatusController.current?.abort();
    projectGitStatusController.current = null;
    requestedProjectGitStatuses.current.clear();
    gettingStartedWorkspace.current = '';
    setLoaded(false);
    setLoadError('');
  };

  const toggleSessionGroup = (group: string) => {
    setExpandedSessionGroups((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };

  const toggleSessionList = (group: string) => {
    setExpandedSessionLists((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };

  if (!authReady) {
    return <div className="ws-auth-loading">{t('Loading Steer…')}</div>;
  }

  if (!authUser) {
    return (
      <AuthScreen
        mode={authMode}
        error={authError || loadError}
        submitting={authSubmitting}
        onMode={(mode) => {
          setAuthMode(mode);
          setAuthError('');
        }}
        onSubmit={submitAuth}
      />
    );
  }

  const currentWorkspace =
    workspaceList.find((item) => item.id === workspaceID) || workspaceList[0];

  return (
    <SidebarProvider
      className="ws"
      open={sidebarOpen}
      onOpenChange={setSidebarOpen}
      style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
    >
      <Sidebar collapsible="offcanvas" className="ws-sidebar">
        <SidebarHeader className="ws-sidebar-header">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  className="ws-workspace-switcher"
                  type="button"
                  aria-label={t('Switch workspace')}
                />
              }
            >
              <span className="ws-logo">S</span>
              <span>
                <strong>Steer</strong>
                <small>{currentWorkspace?.name || t('Workspace')}</small>
              </span>
              <ChevronDown
                className="ws-workspace-chevron"
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="bottom"
              align="start"
              className="ws-workspace-menu"
            >
              {workspaceList.map((workspace) => (
                <DropdownMenuItem
                  key={workspace.id}
                  onClick={() => void activateWorkspace(workspace)}
                >
                  <span className="ws-workspace-menu-avatar">
                    {workspace.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span>{workspace.name}</span>
                  {workspace.id === workspaceID && <Check aria-hidden="true" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem
                onClick={() => {
                  setFormError('');
                  setWorkspaceDialog(true);
                }}
              >
                <Plus aria-hidden="true" />
                {t('Create workspace')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button className="ws-search" onClick={() => setSearchOpen(true)}>
            <Search aria-hidden="true" /> {t('Search')} <kbd>⌘ K</kbd>
          </button>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup className="ws-conversation-nav">
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="ws-new-chat-nav"
                    isActive={view === 'chat' && !chatSession}
                    onClick={() => startNewChat(projectList[0]?.id || 'none')}
                  >
                    <SquarePen aria-hidden="true" />
                    <span>{t('New chat')}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup className="ws-project-navigation">
            <SidebarGroupLabel>{t('Projects')}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {projectList
                  .filter(
                    (project) =>
                      !project.deletedAt &&
                      (!project.sharedAgentAccess ||
                        project.sharedAgentAccess === 'accepted' ||
                        chatSessions.some(
                          (session) => session.projectId === project.id,
                        )),
                  )
                  .map((project) => {
                    const projectSessions = navigationSessions.filter(
                      (session) => session.projectId === project.id,
                    );
                    const sessionsExpanded = expandedSessionGroups.has(
                      project.id,
                    );
                    const branch =
                      gitStatusBranch(projectGitStatuses[project.id]) ||
                      configuredProjectBranch(project);
                    return (
                      <SidebarMenuItem
                        key={project.id}
                        className="ws-project-nav-item"
                      >
                        {!!projectSessions.length && (
                          <SidebarDisclosure
                            className="ws-project-session-toggle"
                            label={`${sessionsExpanded ? 'Collapse' : 'Expand'} conversations for ${project.name}`}
                            expanded={sessionsExpanded}
                            onToggle={() => toggleSessionGroup(project.id)}
                          />
                        )}
                        <SidebarMenuButton
                          className={
                            projectSessions.length
                              ? 'ws-project-nav-button has-sessions'
                              : 'ws-project-nav-button'
                          }
                          isActive={
                            view === 'chat' &&
                            !chatSession &&
                            chatProject === project.id
                          }
                          onClick={() => openProject(project.id)}
                          title={
                            project.sharedAgentGrantId
                              ? `${t('Shared project')} · ${project.workspaceSource}`
                              : project.workspaceSource
                          }
                        >
                          {project.sharedAgentGrantId ? (
                            <Users aria-label={t('Shared project')} />
                          ) : (
                            <Folder aria-hidden="true" />
                          )}
                          <span className="ws-project-name">
                            {project.name}
                          </span>
                          {project.sharedAgentAccess &&
                          project.sharedAgentAccess !== 'accepted' ? (
                            <span className="ws-shared-agent-revoked">
                              {t('Access revoked')}
                            </span>
                          ) : (
                            <GitBranchLabel branch={branch} />
                          )}
                        </SidebarMenuButton>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <SidebarMenuAction
                                showOnHover
                                aria-label={`Project actions for ${project.name}`}
                              />
                            }
                          >
                            <MoreHorizontal aria-hidden="true" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            side="right"
                            align="start"
                            sideOffset={-10}
                            alignOffset={10}
                            className="w-44 min-w-44 rounded-xl border border-[#e5e5e7] bg-white p-1.5 text-[#202124] shadow-[0_12px_32px_rgba(24,24,27,0.14),0_2px_8px_rgba(24,24,27,0.08)] ring-0"
                          >
                            {!project.sharedAgentGrantId && (
                              <DropdownMenuItem
                                className="h-9 gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 font-medium transition-colors hover:bg-[#f1f1f3]"
                                onClick={() => {
                                  setFormError('');
                                  setEditingProject(project);
                                  setProjectDialog(true);
                                }}
                              >
                                <Pencil aria-hidden="true" />
                                {t('Edit project')}
                              </DropdownMenuItem>
                            )}

                            <DropdownMenuItem
                              className="h-9 gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 font-medium transition-colors hover:bg-[#f1f1f3]"
                              onClick={() => {
                                void navigator.clipboard.writeText(project.id);
                                setNotice(t('Project ID copied.'));
                              }}
                            >
                              <Copy aria-hidden="true" />
                              {t('Copy Project ID')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              className="h-9 gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 font-medium transition-colors hover:bg-[#fff0f1] hover:text-[#b3434d]"
                              onClick={() => setDeletingProject(project)}
                            >
                              <Trash2 aria-hidden="true" />
                              {t('Delete project')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {!!projectSessions.length && sessionsExpanded && (
                          <SessionNavigationList
                            shares={resourceShares}
                            sessions={projectSessions}
                            activeSessionID={view === 'chat' ? chatSession : ''}
                            expanded={expandedSessionLists.has(project.id)}
                            onToggleExpanded={() =>
                              toggleSessionList(project.id)
                            }
                            onOpen={(session) =>
                              void openChatSession(session.id)
                            }
                            onDelete={setDeletingSession}
                            onUpdate={(session, update) =>
                              void updateSessionNavigation(session, update)
                            }
                            onRename={beginRename}
                          />
                        )}
                      </SidebarMenuItem>
                    );
                  })}
                {!!unassignedSessions.length && (
                  <SidebarMenuItem className="ws-unassigned-project">
                    <SidebarDisclosure
                      className="ws-project-session-toggle"
                      label={`${expandedSessionGroups.has(noProjectSessionGroup) ? 'Collapse' : 'Expand'} conversations without a project`}
                      expanded={expandedSessionGroups.has(
                        noProjectSessionGroup,
                      )}
                      onToggle={() => toggleSessionGroup(noProjectSessionGroup)}
                    />
                    <div className="ws-unassigned-project-label">
                      <Folder aria-hidden="true" />
                      <span>{t('No project')}</span>
                    </div>
                    {expandedSessionGroups.has(noProjectSessionGroup) && (
                      <SessionNavigationList
                        shares={resourceShares}
                        sessions={unassignedSessions}
                        activeSessionID={view === 'chat' ? chatSession : ''}
                        expanded={expandedSessionLists.has(
                          noProjectSessionGroup,
                        )}
                        onToggleExpanded={() =>
                          toggleSessionList(noProjectSessionGroup)
                        }
                        onOpen={(session) => void openChatSession(session.id)}
                        onDelete={setDeletingSession}
                        onUpdate={(session, update) =>
                          void updateSessionNavigation(session, update)
                        }
                        onRename={beginRename}
                      />
                    )}
                  </SidebarMenuItem>
                )}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    data-onboarding="project"
                    onClick={() => {
                      setFormError('');
                      setEditingProject(null);
                      setProjectDialog(true);
                    }}
                  >
                    <Plus aria-hidden="true" />
                    <span>{t('Add project')}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup className="ws-collaborative-project-navigation">
            <SidebarGroupLabel>{t('Collaborative projects')}</SidebarGroupLabel>
            <SidebarGroupContent>
              {sharingError ? (
                <div className="ws-collaborative-project-state" role="alert">
                  <span>{t('Unable to load collaborative projects.')}</span>
                  <button type="button" onClick={() => void refreshSharing()}>
                    {t('Try again')}
                  </button>
                </div>
              ) : sharingLoading &&
                !resourceShares.some(
                  (share) => share.kind === 'session' && !share.owned,
                ) ? (
                <output className="ws-collaborative-project-state">
                  {t('Loading…')}
                </output>
              ) : (
                <CollaborationTree
                  compact
                  shares={resourceShares}
                  activeId={
                    view === 'chat' ? collaborationShare?.id : undefined
                  }
                  onOpen={openCollaborativeSession}
                />
              )}
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>{t('Workspace')}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={view === 'assets'}
                    onClick={() => {
                      setSkillDetailId(null);
                      setView('assets');
                    }}
                  >
                    <Library aria-hidden="true" />
                    <span>{t('Assets')}</span>
                  </SidebarMenuButton>
                  {skillList.length + documentList.length > 0 && (
                    <SidebarMenuBadge>
                      {skillList.length + documentList.length}
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={view === 'notes'}
                    onClick={() => setView('notes')}
                  >
                    <NotebookPen aria-hidden="true" />
                    <span>{t('Footprints')}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>{t('System')}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={view === 'settings'}
                    onClick={() => setView('settings')}
                  >
                    <Settings aria-hidden="true" />
                    <span>{t('Settings')}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={showLabs}
                    onClick={() => setView('labs')}
                  >
                    <FlaskConical aria-hidden="true" />
                    <span>{t('Labs')}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {automatedReviewEnabled && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={view === 'automation'}
                      onClick={() => setView('automation')}
                    >
                      <GitBranch aria-hidden="true" />
                      <span>{t('Automation')}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {verificationEnabled && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={view === 'verification'}
                      onClick={() => setView('verification')}
                    >
                      <ShieldCheck aria-hidden="true" />
                      <span>{t('Verification')}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={view === 'agents' && agentTab !== 'runtimes'}
                    onClick={() => {
                      setAgentTab('agents');
                      setView('agents');
                    }}
                  >
                    <Bot aria-hidden="true" />
                    <span>{t('Agents')}</span>
                  </SidebarMenuButton>
                  {agentList.length > 0 && (
                    <SidebarMenuBadge>{agentList.length}</SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={view === 'agents' && agentTab === 'runtimes'}
                    onClick={() => {
                      setAgentTab('runtimes');
                      setView('agents');
                    }}
                  >
                    <Server aria-hidden="true" />
                    <span>{t('Runtimes')}</span>
                  </SidebarMenuButton>
                  {runtimeRows.length > 0 && (
                    <SidebarMenuBadge>{runtimeRows.length}</SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="ws-sidebar-footer">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  className="ws-account-menu"
                  type="button"
                  aria-label={t('Account menu')}
                />
              }
            >
              <span className="ws-avatar">
                {authUser.displayName.slice(0, 1).toUpperCase()}
              </span>
              <span>
                <strong>{authUser.displayName}</strong>
                <small>{authUser.email}</small>
              </span>
              <ChevronDown aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              className="ws-account-dropdown w-56"
            >
              <DropdownMenuItem onClick={() => void logout()}>
                <LogOut aria-hidden="true" />
                {t('Sign out')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarFooter>
        <hr
          className="ws-sidebar-resize-handle"
          aria-label="Resize sidebar"
          aria-orientation="vertical"
          onPointerDown={startSidebarResize}
        />
      </Sidebar>
      <SidebarInset className="ws-main">
        {view !== 'chat' && (
          <header className="ws-topbar">
            <SidebarTrigger aria-label="Toggle sidebar" />
            <span>
              {view === 'assets'
                ? t(skillDetailId ? 'Skill' : 'Assets')
                : view === 'notes'
                  ? t('Footprints')
                  : view === 'settings'
                    ? t('Settings')
                    : showLabs
                      ? t('Labs')
                      : view === 'automation'
                        ? t('Automation')
                        : view === 'verification'
                          ? t('Verification')
                          : agentTab !== 'runtimes'
                            ? t('Agents')
                            : t('Runtimes')}
            </span>
          </header>
        )}
        {!loaded ? (
          <div className="ws-page">
            {loadError ? (
              <div role="alert" className="ws-load-error">
                <AlertCircle />
                <h1>{t('Workspace unavailable')}</h1>
                <p>{loadError}</p>
                <Button onClick={() => window.location.reload()}>
                  {t('Try again')}
                </Button>
              </div>
            ) : (
              <output className="ws-content-state">
                {t('Loading workspace…')}
              </output>
            )}
          </div>
        ) : view === 'chat' ? (
          <WorkspaceChatView
            key={`${workspaceID}:${collaborationShare?.id || ''}:${chatSession || 'new-chat'}`}
            sessionId={chatSession}
            messageFocus={messageFocus}
            agents={
              sharedAgentProject && sharedProjectAgents.length
                ? sharedProjectAgents
                : sharedExecutionLocked
                  ? currentAgent
                    ? [currentAgent]
                    : []
                  : projectChatAgents
            }
            agent={currentAgent}
            modelOverride={composerModelOverride}
            reasoningEffort={composerReasoningEffort}
            onReasoningEffort={setChatReasoningEffort}
            onRefreshRuntimes={refreshComposerRuntimes}
            modelRuntimes={runtimeChoices}
            showHumanAuthors={Boolean(
              collaborationShare ||
              resourceShares.some(
                (share) =>
                  share.owned &&
                  share.kind === 'session' &&
                  share.resourceId === chatSession,
              ),
            )}
            readOnly={sharedReadOnly || sharedAgentRevoked}
            readOnlyReason={
              sharedAgentRevoked
                ? 'Agent access has been revoked. You can still view this conversation.'
                : undefined
            }
            executionLocked={sharedExecutionLocked}
            agentSelectionLocked={Boolean(collaborationShare)}
            sharingLabel={
              sharedAgentRevoked
                ? t('Access revoked')
                : collaborationShare
                  ? `${collaborationShare.ownerName} · ${t(sharedReadOnly ? 'View only' : 'Can collaborate')}`
                  : sharedAgentGrant
                    ? `${t('Provided by')} ${sharedAgentGrant.ownerName} · ${t('Private conversation')}`
                    : undefined
            }
            collaborationMembers={resourceShares.filter(
              (share) =>
                share.owned &&
                share.kind === 'session' &&
                share.resourceId === chatSession,
            )}
            sharingUser={authUser}
            publicShareAllowed={!collaborationShare}
            onManageSharing={() => {
              void refreshSharing();
              if (collaborationShare) setAccessShare(collaborationShare);
              else if (chatSession)
                setSharingTarget({
                  kind: 'session',
                  id: chatSession,
                  name: activeChatSession?.title || t('Conversation'),
                  context: selectedProject?.name,
                  viewOnly: Boolean(activeChatSession?.sharedAgentGrantId),
                });
            }}
            projectRuntimeChoices={projectRuntimeChoices}
            projects={
              collaborationShare
                ? collaborationProject
                  ? [collaborationProject]
                  : []
                : projectList
            }
            project={chatProject}
            messages={messages}
            autoApprove={Boolean(activeChatSession?.autoApprove)}
            onApprovalPolicyChange={(sessionID, enabled) => {
              setChatSessions((current) =>
                current.map((item) =>
                  item.id === sessionID
                    ? { ...item, autoApprove: enabled }
                    : item,
                ),
              );
              setCollaborationSession((current) =>
                current?.id === sessionID
                  ? { ...current, autoApprove: enabled }
                  : current,
              );
            }}
            sessionTitle={activeChatSession?.title}
            parentConversationId={activeChatSession?.parentConversationId}
            machineName={
              currentMachineName ||
              (latestExecutionLocation?.nodeId || composerExecutionRuntimeId
                ? t('Machine unavailable')
                : selectedProject?.workspaceKind === 'git'
                  ? t('Waiting for a machine')
                  : '')
            }
            executionWorkDir={latestExecutionLocation?.workDir}
            runtimeLabel={
              collaborationShare?.runtimeLabel ||
              sharedAgentGrant?.runtimeLabel ||
              runtimeChoices.find(
                (runtime) =>
                  runtime.runtimeId ===
                    (composerExecutionRuntimeId || currentAgent?.runtimeId) &&
                  runtime.provider === currentAgent?.runtimeProvider,
              )?.label ||
              (currentAgent?.runtimeId
                ? t('Runtime unavailable')
                : `Automatic / ${t(runtimeProviderName(currentAgent?.runtimeProvider))}`)
            }
            sessionLoading={chatSessionLoading}
            input={chatInput}
            inputRevision={chatInputRevision}
            readDraftInput={readChatInput}
            onDraftInput={updateChatInput}
            images={chatImages}
            working={chatWorking}
            onAgentModel={(id, model) => {
              if (id !== chatAgent || model !== chatModelOverride)
                setChatReasoningEffort(null);
              setChatAgent(id);
              setChatModelOverride(model);
            }}
            onDelegationSession={(id) => {
              if (collaborationShare) {
                setNotice(
                  t('This delegated conversation has not been shared.'),
                );
                return;
              }
              void openChatSession(id);
            }}
            onProject={selectChatProject}
            onAddProject={() => setProjectDialog(true)}
            onInput={setChatInput}
            onImages={(files) => {
              const supported = new Set([
                'image/png',
                'image/jpeg',
                'image/webp',
                'image/gif',
              ]);
              const accepted = files.filter((file) => {
                if (!supported.has(file.type)) {
                  setNotice(`${file.name} must be PNG, JPEG, WebP, or GIF.`);
                  return false;
                }
                if (file.size > 5 * 1024 * 1024) {
                  setNotice(`${file.name} exceeds the 5 MB limit.`);
                  return false;
                }
                return true;
              });
              setChatImages((current) => {
                const slots = Math.max(0, 4 - current.length);
                if (accepted.length > slots)
                  setNotice('You can attach up to 4 images.');
                const remainingBytes =
                  16 * 1024 * 1024 -
                  current.reduce((total, image) => total + image.file.size, 0);
                let selectedBytes = 0;
                const selected = accepted.slice(0, slots).filter((file) => {
                  if (selectedBytes + file.size > remainingBytes) return false;
                  selectedBytes += file.size;
                  return true;
                });
                if (selected.length < Math.min(accepted.length, slots))
                  setNotice('Images can use up to 16 MB in total.');
                return [
                  ...current,
                  ...selected.map((file, index) => ({
                    id: `image-${Date.now()}-${index}`,
                    file,
                    url: URL.createObjectURL(file),
                  })),
                ];
              });
            }}
            onRemoveImage={(id) =>
              setChatImages((current) => {
                const removed = current.find((image) => image.id === id);
                if (removed) URL.revokeObjectURL(removed.url);
                return current.filter((image) => image.id !== id);
              })
            }
            onSend={(options) => send(undefined, options)}
            onRetry={(prompt, options) => void send(prompt, options)}
            onStop={() => void stop()}
            onNotice={setNotice}
          />
        ) : view === 'assets' && skillDetailId ? (
          <SkillDetailView
            key={skillDetailId}
            skillId={skillDetailId}
            onSkill={(saved) =>
              setSkillList((items) =>
                items.map((item) => (item.id === saved.id ? saved : item)),
              )
            }
            onBack={() => setSkillDetailId(null)}
            onNotice={setNotice}
          />
        ) : view === 'assets' ? (
          <AssetsView
            skills={skillList}
            documents={documentList}
            agents={agentList}
            agentSkills={agentSkillAssignments}
            onSkills={setSkillList}
            onDocuments={setDocumentList}
            onAgentSkills={setAgentSkillAssignments}
            onOpenSkill={setSkillDetailId}
            onNotice={setNotice}
          />
        ) : view === 'notes' ? (
          <WorkLogView
            key={`${authUser.id}:${workspaceID}`}
            draftKey={`steer.work-log.v1:${authUser.id}:${workspaceID}`}
            sessions={chatSessions}
            projects={projectList}
            onOpenSession={(sessionID) => void openChatSession(sessionID)}
            onNotice={setNotice}
          />
        ) : showLabs ? (
          <LabsView
            automatedReviewEnabled={automatedReviewEnabled}
            verificationEnabled={verificationEnabled}
            onAutomatedReviewToggle={(next) => {
              if (!setAutomatedReviewEnabled(next)) {
                setNotice(t('Could not save the experiment preference.'));
              } else {
                setView('labs');
              }
            }}
            onVerificationToggle={(next) => {
              if (!setVerificationEnabled(next)) {
                setNotice(t('Could not save the experiment preference.'));
              } else {
                setView('labs');
              }
            }}
          />
        ) : view === 'verification' ? (
          <VerificationView
            key={`${authUser.id}:${workspaceID}`}
            scope={`${authUser.id}:${workspaceID}`}
            onOpenSession={(sessionID) => void openChatSession(sessionID)}
          />
        ) : view === 'automation' ? (
          <AutomationView
            key={`${authUser.id}:${workspaceID}`}
            scope={`${authUser.id}:${workspaceID}`}
            agents={agentList}
            runtimes={runtimeChoices}
            skills={skillList}
            onRefreshRuntimes={refreshComposerRuntimes}
            user={authUser}
            shares={resourceShares}
            sharingError={sharingError}
            onRefreshSharing={refreshSharing}
            onShareWorkflow={(workflow) => {
              void refreshSharing();
              setSharingTarget({
                kind: 'workflow',
                id: workflow.id,
                name: workflow.name,
                context: workflow.repoPath,
                viewOnly: true,
              });
            }}
            onOpenSharedConversation={(share, conversationID) => {
              void openChatSession(conversationID, {
                ...share,
                resourceId: conversationID,
              });
            }}
            onNotice={setNotice}
          />
        ) : view === 'settings' ? (
          <SystemSettingsView
            agents={agentList}
            projects={projectList}
            runtimes={runtimeChoices}
            settings={workspaceSettings}
            onSettings={setWorkspaceSettings}
            onNotice={setNotice}
          />
        ) : (
          <AgentsView
            agents={agentList.filter((agent) => !agent.shared)}
            shares={resourceShares}
            sharingError={sharingError}
            onShareAgent={(agent) => {
              void refreshSharing();
              setSharingTarget({
                kind: 'agent',
                id: agent.id,
                name: agent.name,
              });
            }}
            onUseSharedAgent={async (share) => {
              await steer.acceptResourceShare(share.id);
              const data = await steer.bootstrap();
              setAgentList(data.agents.map(agentFromRecord));
              setProjectList(data.projects);
              setChatSessions(data.sessions);
              const project = data.projects.find((project) =>
                (
                  project.sharedAgentGrantIds || [project.sharedAgentGrantId]
                ).includes(share.id),
              );
              if (!project)
                throw new Error(t('Authorized project unavailable.'));
              startNewChat(project.id, share.resourceId);
            }}
            onRefreshSharing={refreshSharing}
            runtimes={runtimeRows}
            relayConnected={relayConnected}
            relayError={relayError}
            tab={agentTab}
            onTab={setAgentTab}
            onCreate={openNewAgent}
            onEdit={openAgentEditor}
            onDelete={setDeletingAgent}
            onAddRuntime={openRuntimeDialog}
            onCapacity={updateRuntimeCapacity}
            onDisconnect={disconnectRuntime}
            onRemoveNode={setDeletingRelayNode}
            onNotice={setNotice}
            onChat={(id) => {
              setChatAgent(id);
              startNewChat(
                projectList.find((project) => project.id === chatProject)
                  ?.sharedAgentGrantId
                  ? 'none'
                  : chatProject,
              );
            }}
          />
        )}
      </SidebarInset>

      <SharedSessionAccessDialog
        key={accessShare?.id || 'no-access'}
        share={accessShare}
        onClose={() => setAccessShare(null)}
        onLeave={async () => {
          if (accessShare) {
            await steer.revokeResourceShare(accessShare.id);
            await refreshSharing();
            startNewChat();
          }
        }}
      />
      <ResourceSharingDialog
        key={`${sharingTarget?.kind}:${sharingTarget?.id}`}
        target={sharingTarget}
        user={authUser}
        shares={resourceShares}
        projects={projectList}
        onClose={() => setSharingTarget(null)}
        onRefresh={refreshSharing}
      />
      <Dialog open={workspaceDialog} onOpenChange={setWorkspaceDialog}>
        <DialogContent className="ws-workspace-dialog">
          <DialogTitle>{t('Create workspace')}</DialogTitle>
          <DialogDescription>
            {t(
              'Projects, conversations, Agents, and Runtimes stay isolated inside this workspace.',
            )}
          </DialogDescription>
          <form onSubmit={createWorkspace}>
            <label>
              {t('Name')}
              <input
                name="name"
                autoComplete="off"
                placeholder="e.g. Acme engineering"
                maxLength={80}
                required
              />
            </label>
            {formError && (
              <p className="ws-form-error" role="alert">
                {formError}
              </p>
            )}
            <div className="ws-form-actions">
              <button type="button" onClick={() => setWorkspaceDialog(false)}>
                {t('Cancel')}
              </button>
              <button type="submit" disabled={creatingWorkspace}>
                {creatingWorkspace ? t('Creating…') : t('Create workspace')}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(renamingSession)}
        onOpenChange={(open) => {
          if (!open && !sessionUpdateBusy) setRenamingSession(null);
        }}
      >
        <DialogContent className="ws-workspace-dialog">
          <DialogTitle>{t('Rename conversation')}</DialogTitle>
          <DialogDescription>
            {t('Use a short name that describes the task.')}
          </DialogDescription>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!renamingSession || sessionUpdateBusy) return;
              setSessionUpdateBusy(true);
              setSessionUpdateError('');
              if (
                await updateSessionNavigation(renamingSession, {
                  title: sessionName.trim(),
                })
              )
                setRenamingSession(null);
              setSessionUpdateBusy(false);
            }}
          >
            <label>
              {t('Name')}
              <input
                value={sessionName}
                onChange={(event) => setSessionName(event.target.value)}
                maxLength={160}
                required
              />
            </label>
            {sessionUpdateError && (
              <p role="alert" className="ws-form-error">
                {sessionUpdateError}
              </p>
            )}
            <div className="ws-form-actions">
              <button
                type="button"
                disabled={sessionUpdateBusy}
                onClick={() => setRenamingSession(null)}
              >
                {t('Cancel')}
              </button>
              <button
                type="submit"
                disabled={sessionUpdateBusy || !sessionName.trim()}
              >
                {t('Save')}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <SessionSearchDialog
        key={workspaceID}
        onSession={async (result) => {
          let shared: ResourceShare | undefined;
          if (result.shareId) {
            shared = (await steer.resourceShares()).find(
              (share) =>
                share.id === result.shareId && share.status === 'accepted',
            );
            if (!shared)
              throw new Error(t('Conversation access is no longer available.'));
          }
          setMessageFocus(null);
          if (!(await openChatSession(result.id, shared)))
            throw new Error(t('Could not open this conversation.'));
          if (result.messageId)
            setMessageFocus({ id: result.messageId, revision: Date.now() });
        }}
        open={searchOpen}
        onOpen={setSearchOpen}
        projects={[
          ...projectList,
          ...resourceShares
            .filter(
              (share) =>
                share.kind === 'session' &&
                !share.owned &&
                share.status === 'accepted' &&
                share.projectId &&
                !projectList.some((project) => project.id === share.projectId),
            )
            .filter(
              (share, index, list) =>
                list.findIndex((item) => item.projectId === share.projectId) ===
                index,
            )
            .map((share) => ({
              id: share.projectId!,
              name: share.projectName,
              deletedAt: null,
              navigationDisabled: true,
            })),
        ]}
        onProject={openProject}
        onAgents={(tab) => {
          setAgentTab(tab);
          setView('agents');
        }}
      />
      <GettingStarted
        open={
          loaded &&
          gettingStarted &&
          !runtimeDialog &&
          !agentDialog &&
          !projectDialog
        }
        completed={[
          setupRuntimeReady,
          setupAgentReady,
          Boolean(setupProject),
          chatSessions.length > 0,
        ]}
        onStep={setupStep}
        onSkip={leaveGettingStarted}
        onShown={markGuideShown}
      />
      <ProjectDialog
        key={`project:${editingProject?.id || 'new'}:${projectDialog ? 'open' : 'closed'}`}
        open={projectDialog}
        creating={creatingProject}
        error={formError}
        nodes={runtimeNodes}
        project={editingProject}
        defaultRuntimeId={
          editingProject?.runtimeId || currentAgent?.runtimeId || ''
        }
        onOpen={(open) => {
          setProjectDialog(open);
          if (!open) setEditingProject(null);
        }}
        onSubmit={saveProject}
      />
      <AlertDialog
        open={Boolean(deletingProject)}
        onOpenChange={(open) => !open && !deleting && setDeletingProject(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deletingProject?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It will disappear from the Project list. Existing conversations
              keep their pinned workspace and remain usable.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void deleteSelectedProject();
              }}
            >
              {deleting ? 'Deleting…' : 'Delete project'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(deletingSession)}
        onOpenChange={(open) =>
          !open && !deletingConversation && setDeletingSession(null)
        }
      >
        <AlertDialogContent className="ws-delete-conversation-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('Delete this conversation?')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deletingSession?.id === chatSession && chatWorking
                ? 'Stop the current run before deleting this conversation.'
                : deletionChildren.length || deletingSession?.assignments?.length
                  ? `将永久删除此会话${deletionChildren.length ? `及其创建的 ${deletionChildren.length} 个子会话` : ''}的消息、附件和生成物。复用的已有会话及其记录会保留。`
                  : 'This permanently removes its messages, attachments, and generated artifacts from Steer.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingConversation}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={
                deletingConversation ||
                (deletingSession?.id === chatSession && chatWorking)
              }
              onClick={(event) => {
                event.preventDefault();
                void deleteSelectedSession();
              }}
            >
              {deletingConversation ? t('Deleting…') : t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AgentDialog
        key={`agent:${editingAgent?.id || 'new'}:${agentDialog ? 'open' : 'closed'}`}
        open={agentDialog}
        creating={creatingAgent}
        error={formError}
        agent={editingAgent}
        runtime={agentRuntime}
        model={agentModel}
        choices={agentRuntimeChoices}
        skills={skillList}
        selectedSkillIDs={
          editingAgent ? agentSkillAssignments[editingAgent.id] || [] : []
        }
        selectedChoice={selectedRuntimeChoice}
        onOpen={(open) => {
          setAgentDialog(open);
          if (!open) setEditingAgent(null);
        }}
        onRuntime={(value) => {
          setAgentRuntime(value);
          setAgentModel('Runtime default');
        }}
        onModel={setAgentModel}
        onSubmit={saveAgent}
      />
      <AlertDialog
        open={Boolean(deletingAgent)}
        onOpenChange={(open) =>
          !open && !deletingAgentBusy && setDeletingAgent(null)
        }
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deletingAgent?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the Agent and its Skill assignments. Agents used by a
              conversation, integration, or workspace setting must be
              disconnected before deletion.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingAgentBusy}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deletingAgentBusy}
              onClick={(event) => {
                event.preventDefault();
                void deleteSelectedAgent();
              }}
            >
              {deletingAgentBusy ? 'Deleting…' : 'Delete Agent'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <RuntimeDialog
        key={`runtime:${relayEnrollmentNodeID || 'existing'}:${runtimeDialog ? 'open' : 'closed'}`}
        open={runtimeDialog}
        connected={relayConnected}
        error={relayError}
        discoveryError={runtimeDiscoveryError}
        publicURL={relayPublicURL}
        nodes={availableRuntimeNodes}
        selectedRuntimeIDs={selectedRuntimeIDs}
        discovering={runtimeDiscoveryLoading}
        claiming={runtimeClaiming}
        enrollmentToken={relayEnrollmentToken}
        enrollmentInstallURL={relayEnrollmentInstallURL}
        enrollmentNodeID={relayEnrollmentNodeID}
        onOpen={(open) => {
          if (!open) relayEnrollmentRequest.current++;
          setRuntimeDialog(open);
        }}
        onURL={(value) => {
          if (value !== relayPublicURL) {
            relayEnrollmentRequest.current++;
            setRelayPublicURL(value);
            setRelayEnrollmentToken('');
            setRelayEnrollmentInstallURL('');
            setRelayEnrollmentNodeID('');
          }
        }}
        onRefresh={() => void discoverRuntimes()}
        onSelect={setSelectedRuntimeIDs}
        onClaim={() => void claimSelectedRuntimes()}
        onCreateEnrollment={createRelayEnrollment}
        onRemoveNode={setDeletingRelayNode}
      />
      <AlertDialog
        open={Boolean(deletingRelayNode)}
        onOpenChange={(open) =>
          !open && !deletingRelayNodeBusy && setDeletingRelayNode(null)
        }
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {deletingRelayNode?.labels?.name || 'this Relay Node'}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'This removes the offline Node and its unused Runtime bindings from Steer. Conversation history is preserved and will select an available Runtime on its next turn. If an Agent or Project still uses this Node, migrate it first.',
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingRelayNodeBusy}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deletingRelayNodeBusy}
              onClick={(event) => {
                event.preventDefault();
                void deleteSelectedRelayNode();
              }}
            >
              {deletingRelayNodeBusy ? 'Removing…' : 'Remove Node'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {notice && (
        <output className="ws-toast" aria-live="polite">
          <Check aria-hidden="true" />
          {notice}
          <button
            onClick={() => setNotice('')}
            aria-label="Dismiss notification"
          >
            <X />
          </button>
        </output>
      )}
    </SidebarProvider>
  );
}

function AuthScreen({
  mode,
  error,
  submitting,
  onMode,
  onSubmit,
}: {
  mode: 'login' | 'register';
  error: string;
  submitting: boolean;
  onMode: (mode: 'login' | 'register') => void;
  onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}) {
  const { t } = useI18n();
  return (
    <main className="ws-auth-shell">
      <section className="ws-auth-card">
        <div className="ws-auth-brand">
          <span className="ws-logo">S</span>
          <div>
            <strong>Steer</strong>
            <small>{t('Agent workspace')}</small>
          </div>
        </div>
        <div className="ws-auth-heading">
          <h1>
            {mode === 'login' ? t('Welcome back') : t('Create your account')}
          </h1>
          <p>
            {mode === 'login'
              ? t('Sign in to open your workspaces.')
              : t('Your first private workspace will be ready immediately.')}
          </p>
        </div>
        <form onSubmit={onSubmit}>
          {mode === 'register' && (
            <label>
              {t('Display name')}
              <input
                name="displayName"
                autoComplete="name"
                placeholder="Your name"
                required
              />
            </label>
          )}
          <label>
            {t('Email')}
            <input
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
            />
          </label>
          <label>
            {t('Password')}
            <input
              name="password"
              type="password"
              autoComplete={
                mode === 'login' ? 'current-password' : 'new-password'
              }
              minLength={8}
              placeholder="At least 8 characters"
              required
            />
          </label>
          {error && (
            <p className="ws-auth-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="ws-auth-submit"
            type="submit"
            disabled={submitting}
          >
            {submitting
              ? t('Please wait…')
              : mode === 'login'
                ? t('Sign in')
                : t('Create account')}
          </button>
        </form>
        <p className="ws-auth-switch">
          {mode === 'login'
            ? t('New to Steer?')
            : t('Already have an account?')}
          <button
            type="button"
            onClick={() => onMode(mode === 'login' ? 'register' : 'login')}
          >
            {mode === 'login' ? t('Create an account') : t('Sign in')}
          </button>
        </p>
      </section>
    </main>
  );
}

// Resolve the left navigation context before ChatView creates its review sidebar.
function WorkspaceChatView(
  props: Omit<ComponentProps<typeof ChatView>, 'onToggleSidebar'>,
) {
  const { toggleSidebar } = useSidebar();
  return <ChatView {...props} onToggleSidebar={toggleSidebar} />;
}

const chatHistoryBatchSize = 40;
const chatHistoryScrollThreshold = 160;
const emptyReviewChanges: ReviewChange[] = [];

function ChatView({
  messageFocus,
  collaborationMembers = [],
  sharingUser = null,
  publicShareAllowed = true,
  showHumanAuthors = false,
  readOnly = false,
  readOnlyReason,
  executionLocked = false,
  agentSelectionLocked = executionLocked,
  sharingLabel,
  onManageSharing,
  sessionId,
  agents,
  agent,
  modelOverride,
  reasoningEffort,
  onReasoningEffort,
  onRefreshRuntimes,
  modelRuntimes,
  projectRuntimeChoices,
  projects,
  project,
  messages: sessionMessages,
  autoApprove,
  onApprovalPolicyChange,
  sessionTitle,
  parentConversationId,
  runtimeLabel,
  machineName,
  executionWorkDir,
  sessionLoading,
  input,
  inputRevision,
  readDraftInput,
  onDraftInput,
  images,
  working,
  onAgentModel,
  onDelegationSession,
  onProject,
  onAddProject,
  onInput,
  onImages,
  onRemoveImage,
  onSend,
  onRetry,
  onStop,
  onNotice,
  onToggleSidebar,
}: {
  collaborationMembers?: ResourceShare[];
  sharingUser?: AuthUser | null;
  publicShareAllowed?: boolean;
  showHumanAuthors?: boolean;
  readOnly?: boolean;
  readOnlyReason?: string;
  executionLocked?: boolean;
  agentSelectionLocked?: boolean;
  sharingLabel?: string;
  onManageSharing?: () => void;
  messageFocus?: { id: string; revision: number } | null;
  sessionId: string;
  agents: AgentItem[];
  agent?: AgentItem;
  modelOverride: string | null;
  reasoningEffort: string | null;
  onReasoningEffort: (effort: string | null) => void;
  onRefreshRuntimes: () => void;
  modelRuntimes: RuntimeChoice[];
  projectRuntimeChoices?: RuntimeChoice[];
  projects: ProjectRecord[];
  project: string;
  messages: ChatMessage[];
  autoApprove: boolean;
  onApprovalPolicyChange: (id: string, enabled: boolean) => void;
  sessionTitle?: string;
  parentConversationId?: string | null;
  runtimeLabel: string;
  machineName?: string;
  executionWorkDir?: string;
  sessionLoading: boolean;
  input: string;
  inputRevision: number;
  readDraftInput: () => string;
  onDraftInput: (text: string) => void;
  images: PendingImage[];
  working: boolean;
  onAgentModel: (id: string, model: string | null) => void;
  onDelegationSession: (id: string) => void;
  onProject: (id: string) => void;
  onAddProject: () => void;
  onInput: (value: string) => void;
  onImages: (files: File[]) => void;
  onRemoveImage: (id: string) => void;
  onSend: (options?: TaskMessageOptions) => Promise<boolean>;
  onRetry: (prompt: string, options?: TaskMessageOptions) => void;
  onStop: () => void;
  onNotice: (message: string) => void;
  onToggleSidebar: () => void;
}) {
  const { t } = useI18n();
  const [historyLimit, setHistoryLimit] = useState(chatHistoryBatchSize);
  const [historicalRuns, setHistoricalRuns] = useState<
    Record<
      string,
      | (Pick<ChatMessage, 'activityLog' | 'changes' | 'runStartedAt' | 'runCompletedAt'> &
          Partial<Pick<ChatMessage, 'text'>>)
      | 'loading'
      | 'failed'
    >
  >({});
  const requestedHistoricalRuns = useRef(new Set<string>());
  const loadHistoricalRun = useCallback((message?: ChatMessage) => {
    const runId = message?.runId;
    if (
      !message ||
      !runId ||
      !isTerminalStatus(message.status) ||
      message.activityLog ||
      requestedHistoricalRuns.current.has(runId)
    )
      return;
    requestedHistoricalRuns.current.add(runId);
    setHistoricalRuns((current) => ({ ...current, [runId]: 'loading' }));
    void steer
      .run(runId)
      .then((result) => {
        const details = {
          ...(result.run.status === 'succeeded' && result.content.trim()
            ? { text: result.content }
            : {}),
          activityLog: runActivityLog(
            result.events,
            result.run.status === 'succeeded',
          ),
          changes: runFileChanges(result.events),
          runStartedAt: result.run.started_at || message.runStartedAt,
          runCompletedAt: result.run.completed_at || message.runCompletedAt,
        };
        setHistoricalRuns((current) => ({ ...current, [runId]: details }));
      })
      .catch(() => {
        requestedHistoricalRuns.current.delete(runId);
        setHistoricalRuns((current) => ({ ...current, [runId]: 'failed' }));
      });
  }, []);
  const messages = useMemo(
    () =>
      coordinationReplies(sessionMessages.map((message) => {
        const details = message.runId && historicalRuns[message.runId];
        return typeof details === 'object' && !message.activityLog
          ? { ...message, ...details }
          : message;
      }), publicShareAllowed),
    [sessionMessages, historicalRuns, publicShareAllowed],
  );
  const focusedIndex = messageFocus
    ? messages.findIndex((message) => message.id === messageFocus.id)
    : -1;
  const recentStart = Math.max(0, messages.length - historyLimit);
  const historyStart =
    focusedIndex < 0 ? recentStart : Math.min(recentStart, focusedIndex);
  const hasMessages = messages.length > 0;
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewWidth, setReviewWidth] = useState(() => {
    if (typeof window === 'undefined') return 520;
    const saved = Number.parseInt(
      window.localStorage.getItem('steer.reviewWidth') || '',
      10,
    );
    return Number.isFinite(saved) ? Math.max(320, saved) : 520;
  });
  const [reviewResizing, setReviewResizing] = useState(false);
  const [reviewTab, setReviewTab] = useState<'home' | 'changes' | 'files'>(
    'home',
  );
  const [reviewRunID, setReviewRunID] = useState('');
  const [linkedFile, setLinkedFile] = useState<{
    runId: string;
    path: string;
    sourcePath?: string;
  } | null>(null);
  const [workspaceTabs, setWorkspaceTabs] = useState<
    Array<{
      id: string;
      kind: 'changes' | 'files';
      runId: string;
      path: string;
      title: string;
      snapshot?: string;
    }>
  >([]);
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState('');
  const [selectedChange, setSelectedChange] = useState('');
  const reviewRounds = useMemo(
    () =>
      messages.filter((message) => message.role === 'agent' && message.runId),
    [messages],
  );
  const reviewMessage =
    reviewRounds.find((message) => message.runId === reviewRunID) ||
    reviewRounds.at(-1);
  const reviewDetails = reviewMessage?.runId
    ? historicalRuns[reviewMessage.runId]
    : undefined;
  useEffect(() => {
    if (reviewOpen && reviewTab === 'changes' && !reviewDetails)
      loadHistoricalRun(reviewMessage);
  }, [loadHistoricalRun, reviewDetails, reviewMessage, reviewOpen, reviewTab]);
  const changes = reviewMessage?.changes || emptyReviewChanges;
  const currentChange =
    changes.find((change) => change.path === selectedChange) || changes[0];
  const [copiedMessage, setCopiedMessage] = useState('');
  const [sharing, setSharing] = useState('');
  const [shared, setShared] = useState('');
  const [publicShareDialog, setPublicShareDialog] = useState(false);
  const [publicShareURL, setPublicShareURL] = useState('');
  const [publicShareError, setPublicShareError] = useState('');
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [draggingImages, setDraggingImages] = useState(false);
  const [composerPreviewID, setComposerPreviewID] = useState('');
  const [expandedActivity, setExpandedActivity] = useState<
    Record<string, boolean>
  >({});
  const startReviewResize = useCallback(
    (event: ReactPointerEvent<HTMLHRElement>) => {
      if (event.button !== 0 || !reviewOpen) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = reviewWidth;
      const listeners = new AbortController();
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      setReviewResizing(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const widthAt = (clientX: number) =>
        Math.max(
          320,
          Math.min(window.innerWidth * 0.7, startWidth + startX - clientX),
        );
      const onPointerMove = (moveEvent: PointerEvent) =>
        setReviewWidth(widthAt(moveEvent.clientX));
      const onPointerUp = (upEvent: PointerEvent) => {
        const next = widthAt(upEvent.clientX);
        setReviewWidth(next);
        window.localStorage.setItem(
          'steer.reviewWidth',
          String(Math.round(next)),
        );
        setReviewResizing(false);
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        listeners.abort();
      };

      window.addEventListener('pointermove', onPointerMove, {
        signal: listeners.signal,
      });
      window.addEventListener('pointerup', onPointerUp, {
        signal: listeners.signal,
      });
      window.addEventListener('pointercancel', onPointerUp, {
        signal: listeners.signal,
      });
    },
    [reviewOpen, reviewWidth],
  );
  const selectedProject = projects.find((item) => item.id === project);
  const workspaceBranch = selectedProject
    ? configuredProjectBranch(selectedProject)
    : '';
  const firstUserMessage = messages.find((message) => message.role === 'user');
  const conversationTitle =
    (sessionTitle
      ? sessionDisplayTitle({ title: sessionTitle, parentConversationId })
      : '') ||
    (firstUserMessage
      ? (
          firstUserMessage.text.trim().replace(/\s+/g, ' ') ||
          firstUserMessage.attachments?.[0]?.name ||
          'Image'
        ).slice(0, 72)
      : t('New chat'));
  const composerPreview = images.find(
    (image) => image.id === composerPreviewID,
  );
  const projectLabel =
    selectedProject?.workspaceSource || t('No project selected');
  const locationPath = executionWorkDir || projectLabel;
  const projectLocation =
    machineName && (selectedProject || executionWorkDir)
      ? `${machineName} · ${locationPath}`
      : locationPath;
  const scrollArea = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLSpanElement>(null);
  const [quotedMessage, setQuotedMessage] = useState<ChatMessage>();
  const [delegationTarget, setDelegationTarget] = useState<AgentItem>();
  const [referenceRemoved, setReferenceRemoved] = useState(false);
  const eligibleDelegates = (executionLocked ? [] : agents).filter(
    (item) =>
      Boolean(
        sessionId && (selectedProject || agent?.workspaceKind === 'local'),
      ) &&
      item.id !== agent?.id &&
      projectRuntimeChoices?.some((runtime) =>
        agentMatchesRuntime(item, runtime),
      ),
  );
  const quoteMessage = (message: ChatMessage) => {
    setQuotedMessage((current) =>
      current?.id === message.id ? undefined : message,
    );
    setReferenceRemoved(quotedMessage?.id === message.id);
    requestAnimationFrame(() => focusInlineComposer(composer.current));
  };
  const selectDelegate = (target?: AgentItem) => {
    setDelegationTarget(target);
    if (target && !quotedMessage && !referenceRemoved)
      setQuotedMessage(
        messages.findLast(
          (message) =>
            message.role === 'agent' &&
            (message.status === 'succeeded' || message.status === 'complete') &&
            Boolean(message.text),
        ),
      );
  };
  const submitMessage = async (draft: string) => {
    if (readOnly || working || (!draft.trim() && images.length === 0)) return;
    if (
      delegationTarget &&
      !eligibleDelegates.some((item) => item.id === delegationTarget.id)
    ) {
      onNotice(
        t(
          'This Agent is unavailable on the conversation machine. Choose another Agent.',
        ),
      );
      return;
    }
    const accepted = await onSend({
      targetAgentId: delegationTarget?.id,
      referencedMessageId: quotedMessage?.id,
      referenceMode: quotedMessage ? 'explicit' : 'none',
    });
    if (accepted) {
      setQuotedMessage(undefined);
      setDelegationTarget(undefined);
      setReferenceRemoved(false);
    }
  };
  const imageDragDepth = useRef(0);
  const followBottom = useRef(true);
  const historyBoundary = useRef<HTMLDivElement>(null);
  const historyScroll = useRef<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const area = scrollArea.current;
    if (area && followBottom.current && hasMessages && !sessionLoading)
      area.scrollTop = area.scrollHeight;
  }, [hasMessages, sessionLoading]);
  useLayoutEffect(() => {
    const area = scrollArea.current;
    const anchor = historyScroll.current;
    if (!area || !anchor) return;
    historyScroll.current = null;
    area.scrollTop = anchor.top + area.scrollHeight - anchor.height;
  }, [historyStart]);
  useEffect(() => {
    const area = scrollArea.current;
    const boundary = historyBoundary.current;
    if (!area || !boundary || sessionLoading) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || historyScroll.current) return;
        followBottom.current = false;
        historyScroll.current = {
          top: area.scrollTop,
          height: area.scrollHeight,
        };
        setHistoryLimit(messages.length - historyStart + chatHistoryBatchSize);
      },
      { root: area, rootMargin: `${chatHistoryScrollThreshold}px 0px 0px` },
    );
    observer.observe(boundary);
    return () => observer.disconnect();
  }, [historyStart, messages.length, sessionLoading]);
  const chatViewportRef = useChatViewport(() => {
    const area = scrollArea.current;
    if (area && followBottom.current) area.scrollTop = area.scrollHeight;
  });
  const thread = useRef<HTMLDivElement>(null);
  const previousPrompts = useMemo(() => {
    let prompt: string | undefined;
    const prompts: Array<string | undefined> = [];
    for (const message of messages) {
      prompts.push(prompt);
      if (message.role === 'user') prompt = message.text;
    }
    return prompts;
  }, [messages]);
  const openWorkspaceTab = useCallback(
    (kind: 'changes' | 'files', runId = '', path = '', snapshot?: string) => {
      const resolvedRunId = runId || reviewRounds.at(-1)?.runId || '';
      const id =
        kind === 'changes'
          ? `review:${resolvedRunId || 'latest'}`
          : kind === 'files' && path
            ? `file:${resolvedRunId || 'latest'}:${path}`
            : kind;
      const title =
        kind === 'changes'
          ? `Review · Turn ${reviewRounds.findIndex((message) => message.runId === resolvedRunId) + 1}`
          : path.split(/[\\/]/).filter(Boolean).at(-1) || 'Files';
      setWorkspaceTabs((tabs) =>
        tabs.some((tab) => tab.id === id)
          ? tabs.map((tab) =>
              tab.id === id
                ? { ...tab, path, runId: resolvedRunId, title, snapshot }
                : tab,
            )
          : [
              ...tabs,
              { id, kind, runId: resolvedRunId, path, title, snapshot },
            ],
      );
      setActiveWorkspaceTab(id);
      setReviewTab(kind);
      setReviewRunID(resolvedRunId);
      setSelectedChange(path);
      setReviewOpen(true);
    },
    [reviewRounds],
  );
  // Keep this callback stable while typing so memoized Markdown replies do not
  // reparse and highlight the entire conversation for every input event.
  const openWorkspaceFile = useCallback(
    (path: string, runId?: string, sourcePath?: string) => {
      if (runId) setLinkedFile({ runId, path, sourcePath });
      else openWorkspaceTab('files', '', path);
    },
    [openWorkspaceTab],
  );
  const activateWorkspaceTab = (tab: (typeof workspaceTabs)[number]) => {
    setActiveWorkspaceTab(tab.id);
    setReviewTab(tab.kind);
    setReviewRunID(tab.runId);
    setSelectedChange(tab.path);
  };
  const closeWorkspaceTab = (id: string) => {
    const remaining = workspaceTabs.filter((tab) => tab.id !== id);
    setWorkspaceTabs(remaining);
    if (activeWorkspaceTab === id) {
      const next = remaining.at(-1);
      if (next) activateWorkspaceTab(next);
      else {
        setActiveWorkspaceTab('');
        setReviewTab('home');
      }
    }
  };

  const preparePublicShare = async () => {
    if (!sessionId || !publicShareAllowed || sharing) return;
    setPublicShareDialog(true);
    setPublicShareURL('');
    setPublicShareError('');
    setSharing('conversation');
    try {
      const result = await steer.shareSession(sessionId);
      const url = new URL('/share', window.location.origin);
      url.searchParams.set('token', result.token);
      setPublicShareURL(url.toString());
    } catch (error) {
      setPublicShareError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setSharing('');
    }
  };

  const copyShareLink = async (
    kind: 'conversation' | 'message',
    id: string,
    key: string,
  ) => {
    if (!id || sharing) return;
    setSharing(key);
    try {
      const result =
        kind === 'conversation'
          ? await steer.shareSession(id)
          : await steer.shareMessage(id);
      const url = new URL('/share', window.location.origin);
      url.searchParams.set('token', result.token);
      const copied = await writeClipboard(url.toString());
      setShared(key);
      onNotice(
        copied
          ? kind === 'conversation'
            ? 'Conversation share link copied.'
            : 'Message share link copied.'
          : `Share link: ${url.toString()}`,
      );
      window.setTimeout(
        () => setShared((current) => (current === key ? '' : current)),
        1800,
      );
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : 'Could not create share link.',
      );
    } finally {
      setSharing('');
    }
  };
  useEffect(() => {
    const area = scrollArea.current;
    if (!area || !followBottom.current) return;
    const frame = window.requestAnimationFrame(() => {
      if (followBottom.current) area.scrollTop = area.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, working]);
  useEffect(() => {
    const area = scrollArea.current;
    const content = thread.current;
    if (!area || !content) return;
    // Images, wrapping after a panel resize, and expanded tools can change
    // height without a new message. Follow only while the reader is at bottom.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (followBottom.current) area.scrollTop = area.scrollHeight;
      });
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [hasMessages, sessionLoading]);
  useEffect(() => {
    if (!messageFocus || sessionLoading || focusedIndex < 0) return;
    followBottom.current = false;
    const frame = requestAnimationFrame(() => {
      const element = Array.from(
        thread.current?.querySelectorAll<HTMLElement>('[data-message-id]') ||
          [],
      ).find((node) => node.dataset.messageId === messageFocus.id);
      if (!element) return;
      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      element.classList.remove('ws-message-search-hit');
      void element.offsetWidth;
      element.classList.add('ws-message-search-hit');
    });
    return () => cancelAnimationFrame(frame);
  }, [messageFocus, sessionLoading, focusedIndex]);
  if (!agent && !(selectedProject && projectRuntimeChoices))
    return (
      <section className="ws-chat-page is-empty">
        <Empty
          icon={<Bot />}
          title={t('Create an Agent to start')}
          text={t('Connect a Runtime through Relay, then create an Agent.')}
        />
      </section>
    );
  return (
    <SidebarProvider
      ref={chatViewportRef}
      className="ws-chat-split"
      open={reviewOpen}
      onOpenChange={setReviewOpen}
      style={{ '--sidebar-width': `${reviewWidth}px` } as CSSProperties}
    >
      <SidebarInset className="ws-conversation-panel">
        <section
          className={`ws-chat-page ${hasMessages || sessionLoading ? 'has-messages' : 'is-empty'}`}
        >
          <header className="ws-chat-appbar">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('Toggle sidebar')}
              onClick={onToggleSidebar}
            >
              <PanelLeft aria-hidden="true" />
            </Button>
            <div className="ws-chat-appbar-context">
              <strong title={conversationTitle}>{conversationTitle}</strong>
              <span title={sharingLabel ? projectLabel : projectLocation}>
                <Folder aria-hidden="true" />
                <small>
                  {sharingLabel
                    ? `${sharingLabel} · ${selectedProject?.name || projectLabel}`
                    : projectLocation}
                </small>
              </span>
            </div>
            <div className="ws-grow" />
            <CollaborationAvatars
              members={collaborationMembers}
              user={sharingUser}
              onClick={() => onManageSharing?.()}
            />
            <Button
              variant="ghost"
              size="icon"
              className="ws-chat-collaboration-trigger"
              aria-label={t(
                !publicShareAllowed
                  ? 'Conversation access'
                  : 'Invite collaboration',
              )}
              title={t(
                !publicShareAllowed
                  ? 'Conversation access'
                  : 'Invite collaboration',
              )}
              disabled={!sessionId || !onManageSharing}
              onClick={onManageSharing}
            >
              <Users aria-hidden="true" />
            </Button>
            {publicShareAllowed && (
              <Button
                variant="ghost"
                size="icon"
                className="ws-chat-share-trigger"
                aria-label={t('Share view-only link')}
                title={t('Share view-only link')}
                disabled={!sessionId || working || sharing === 'conversation'}
                onClick={() => void preparePublicShare()}
              >
                <Share2 aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="ws-chat-review-trigger"
              aria-label={t('Open review panel')}
              aria-expanded={reviewOpen}
              onClick={() => {
                setReviewOpen((open) => !open);
              }}
            >
              <PanelLeft className="ws-panel-toggle-right" aria-hidden="true" />
            </Button>
          </header>
          <Dialog open={publicShareDialog} onOpenChange={setPublicShareDialog}>
            <DialogContent className="ws-sharing-dialog ws-view-link-dialog">
              <DialogTitle>{t('Share view-only link')}</DialogTitle>
              <DialogDescription>
                {t('Share a read-only snapshot of this conversation.')}
              </DialogDescription>
              <div className="ws-view-link-row">
                <input
                  aria-label={t('View-only link')}
                  value={publicShareURL}
                  readOnly
                  placeholder={t('Creating link…')}
                />
                <Button
                  disabled={!publicShareURL}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(publicShareURL);
                      onNotice(t('Share link copied'));
                    } catch {
                      onNotice(t('Copy the link from the field.'));
                    }
                  }}
                >
                  <Copy />
                  {t('Copy')}
                </Button>
              </div>
              {publicShareError && (
                <p role="alert" className="ws-form-error">
                  {publicShareError}
                </p>
              )}
              <p className="ws-sharing-note">
                {t(
                  'Anyone with this link can view the snapshot. Invite collaborators separately.',
                )}
              </p>
            </DialogContent>
          </Dialog>

          <Dialog
            open={Boolean(composerPreview)}
            onOpenChange={(open) => !open && setComposerPreviewID('')}
          >
            <DialogContent className="ws-image-preview-dialog">
              <DialogTitle className="sr-only">Image preview</DialogTitle>
              <DialogDescription className="sr-only">
                Full-size preview of the image attached to this message.
              </DialogDescription>
              {composerPreview && (
                // oxlint-disable-next-line next/no-img-element -- local object URL preview
                <img
                  src={composerPreview.url}
                  alt={composerPreview.file.name || 'Attached image'}
                />
              )}
            </DialogContent>
          </Dialog>
          <div
            className="ws-chat-center"
            ref={scrollArea}
            onScroll={(event) => {
              const area = event.currentTarget;
              followBottom.current =
                area.scrollHeight - area.scrollTop - area.clientHeight < 100;
              setShowScrollToBottom(!followBottom.current);
            }}
          >
            {sessionLoading && (
              <output className="ws-chat-session-loading" aria-live="polite">
                <span />
                <span />
                <span />
                {t('Loading conversation…')}
              </output>
            )}
            {!sessionLoading && !hasMessages && (
              <div className="ws-chat-welcome">
                <h1>
                  {agent
                    ? t('What would you like to work on?')
                    : t('No agents available')}
                </h1>
                <p>
                  {!agent
                    ? t('No Agent has a matching Runtime on this project’s machine.')
                    : selectedProject
                      ? `Work with ${agent.name} directly in ${selectedProject.name}. Relay runs on the machine where this project path exists.`
                      : `Choose a project, then work with ${agent.name} on its local or remote Runtime.`}
                </p>
              </div>
            )}
            {!sessionLoading && hasMessages && (
              <div className="ws-chat-thread" ref={thread}>
                {historyStart > 0 && (
                  <div ref={historyBoundary} aria-hidden="true" />
                )}
                {messages.slice(historyStart).map((message, windowIndex) => {
                  const rows = message.context?.assignments;
                  const childrenActive = rows?.some(a=>!a.completedAt);
                  const index = windowIndex + historyStart;
                  const messageKey = message.turnKey || message.id || `${message.role}-${index}`;
                  const previousPrompt = previousPrompts[index];
                  const terminal = isTerminalStatus(message.status);
                  const messageTime = message.runCompletedAt || message.createdAt;
                  const delegatedElsewhere = Boolean(
                    message.context?.delegationSessionId &&
                    message.context.delegationSessionId !== sessionId,
                  );
                  const finalOutputStarted =
                    message.role === 'agent' &&
                    !terminal &&
                    Boolean(message.text);
                  const awaitingApproval =
                    !terminal && Boolean(message.approvals?.length);
                  const automaticallyApproving =
                    autoApprove &&
                    awaitingApproval &&
                    message.approvals!.every((approval) => approval.allowOnce);
                  const processCollapsible = terminal || finalOutputStarted || Boolean(rows?.length);
                  const activityExpanded =
                    expandedActivity[messageKey] ?? (childrenActive || !processCollapsible);
                  const historyStatus = message.runId
                    ? historicalRuns[message.runId]
                    : undefined;
                  const activityItems =
                    message.activityLog?.length || terminal
                      ? message.activityLog || []
                      : [
                          {
                            id: 'working',
                            label: message.activity || 'Working',
                          },
                        ];
                  const processActivityItems = activityItems.filter(
                    (item) =>
                      item.kind === 'update' ||
                      item.kind === 'action' ||
                      item.kind === 'action-active',
                  );
                  const visibleProcessItems = processActivityItems.length
                    ? processActivityItems
                    : activityItems.slice(-1);
                  const hasActiveTool =
                    visibleProcessItems.at(-1)?.kind === 'action-active';
                  return (
                    <div
                      className={`ws-chat-message ${message.role}`}
                      data-message-id={message.id}
                      key={messageKey}
                    >
                      {showHumanAuthors &&
                        message.role === 'user' &&
                        message.context?.userName && (
                          <span className="ws-shared-user-name">
                            {message.context.userName}
                          </span>
                        )}
                      <span className="ws-agent-avatar">
                        {message.role === 'user'
                          ? 'K'
                          : (message.context?.agentName || agent?.name || 'A')[0]}
                      </span>
                      <div>
                        <strong>
                          {message.role === 'user'
                            ? 'You'
                            : message.context?.agentName ||
                              agent?.name ||
                              t('Agent')}
                        </strong>
                        {message.role === 'agent' && !delegatedElsewhere && (
                          <div
                            className={`ws-chat-response-process${processCollapsible ? '' : ' is-live'}`}
                          >
                            {processCollapsible ? (
                              <button
                                type="button"
                                className={`ws-chat-response-meta ${terminal ? 'is-complete' : 'is-running'}`}
                                aria-expanded={activityExpanded}
                                onClick={() => {
                                  if (!activityExpanded)
                                    loadHistoricalRun(message);
                                  setExpandedActivity((current) => ({
                                    ...current,
                                    [messageKey]: !activityExpanded,
                                  }));
                                }}
                              >
                                {message.context?.delegated && (
                                  <span className="ws-delegated-author">
                                    {message.context.agentName} |
                                  </span>
                                )}
                                <ResponseStatus
                                  message={message}
                                  autoApprove={
                                    automaticallyApproving &&
                                    !delegatedElsewhere
                                  }
                                />
                                <ChevronRight aria-hidden="true" />
                              </button>
                            ) : (
                              <div className="ws-chat-response-meta is-running">
                                {message.context?.delegated && (
                                  <span className="ws-delegated-author">
                                    {message.context.agentName} |
                                  </span>
                                )}
                                <ResponseStatus
                                  message={message}
                                  autoApprove={
                                    automaticallyApproving &&
                                    !delegatedElsewhere
                                  }
                                />
                              </div>
                            )}
                            <div
                              className="ws-chat-response-divider"
                              aria-hidden="true"
                            />
                            {awaitingApproval && automaticallyApproving && (
                              <div
                                className="ws-chat-current-status"
                                aria-live="polite"
                              >
                                {t('Automatically approving tool request…')}
                              </div>
                            )}
                            {awaitingApproval &&
                              !automaticallyApproving &&
                              message.runId && (
                                <RunApprovals
                                  runId={message.runId}
                                  approvals={message.approvals!}
                                  readOnly={readOnly}
                                  onSessionAllowed={() =>
                                    onApprovalPolicyChange(sessionId, true)
                                  }
                                />
                              )}
                            {!awaitingApproval &&
                              (activityExpanded || !processCollapsible) &&
                              (historyStatus === 'loading' ? (
                                  <output className="ws-chat-current-status">
                                    {t('Loading execution details…')}
                                  </output>
                                ) : historyStatus === 'failed' ? (
                                  <Button
                                    variant="ghost"
                                    onClick={() => loadHistoricalRun(message)}
                                  >
                                    {t('Could not load execution details. Retry')}
                                  </Button>
                                ) : visibleProcessItems.length ? (
                                  <ProcessTranscript
                                    items={visibleProcessItems}
                                    live={!processCollapsible}
                                  />
                                ) : rows?.length ? null : (
                                  <output className="ws-chat-current-status">
                                    {t('No execution details were reported.')}
                                  </output>
                                ))}
                            {rows?.length && activityExpanded ? <CoordinationRows rows={rows} open={onDelegationSession}/> : null}
                            {!awaitingApproval &&
                              !processCollapsible &&
                              !hasActiveTool && (
                                <div
                                  className="ws-chat-current-status"
                                  aria-live="polite"
                                >
                                  {t(message.activity || 'Thinking')}
                                </div>
                              )}
                          </div>
                        )}
                        {message.role === 'agent' &&
                          delegatedElsewhere &&
                          (terminal ? (
                            <div className="ws-chat-response-process">
                              <button
                                type="button"
                                className={`ws-chat-response-meta ws-delegation-meta ${terminal ? 'is-complete' : 'is-running'}`}
                                title={t('Open delegated conversation')}
                                aria-label={t('Open delegated conversation')}
                                onClick={() =>
                                  message.context?.delegationSessionId &&
                                  onDelegationSession(
                                    message.context.delegationSessionId,
                                  )
                                }
                              >
                                <span className="ws-delegation-agent">
                                  {message.context?.agentName}
                                </span>
                                <span
                                  className="ws-delegation-separator"
                                  aria-hidden="true"
                                >
                                  |
                                </span>
                                <ResponseStatus
                                  message={message}
                                  autoApprove={
                                    automaticallyApproving &&
                                    !delegatedElsewhere
                                  }
                                />
                                <ChevronRight aria-hidden="true" />
                              </button>
                              <div
                                className="ws-chat-response-divider"
                                aria-hidden="true"
                              />
                            </div>
                          ) : (
                            <DelegationProgress
                              message={message}
                              onOpen={() =>
                                message.context?.delegationSessionId &&
                                onDelegationSession(
                                  message.context.delegationSessionId,
                                )
                              }
                            />
                          ))}
                        {message.role === 'user' &&
                          message.context?.reference && (
                            <div className="ws-message-reference">
                              <details>
                                <summary title={t('View quotation')}>
                                  <span>
                                    {quotationSummary(
                                      message.context.reference.content,
                                      180,
                                    )}
                                  </span>
                                </summary>
                                <div>{message.context.reference.content}</div>
                              </details>
                            </div>
                          )}
                        {message.role === 'agent' ? (
                          message.text && (!delegatedElsewhere || terminal) ? (
                            <div aria-live={terminal ? undefined : 'polite'}>
                              <Markdown
                                answerProse
                                renderFlowcharts={terminal}
                                workspaceRunId={message.runId}
                                onOpenWorkspaceFile={openWorkspaceFile}
                              >
                                {message.text}
                              </Markdown>
                            </div>
                          ) : null
                        ) : (
                          <>
                            {!!message.attachments?.length && (
                              <div className="ws-chat-image-grid">
                                {message.attachments.map((image) => (
                                  <a
                                    href={image.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    key={image.id}
                                    aria-label={`Open ${image.name}`}
                                  >
                                    {/* oxlint-disable-next-line next/no-img-element -- authenticated and blob attachment URLs are not compatible with an image optimizer */}
                                    <img src={image.url} alt={image.name} />
                                  </a>
                                ))}
                              </div>
                            )}
                            {(message.text || message.context?.delegated) && (
                              <p>
                                {message.context?.delegated && (
                                  <span className="ws-sent-mention">
                                    @{message.context.agentName}
                                  </span>
                                )}
                                {message.text}
                              </p>
                            )}
                          </>
                        )}
                        {message.error && (
                          <p className="ws-form-error">{message.error}</p>
                        )}
                        {message.role === 'user' &&
                          message.id &&
                          message.text && (
                            <div className="ws-chat-message-actions ws-user-message-actions">
                              <button
                                type="button"
                                aria-label={
                                  shared === `message:${message.id}`
                                    ? 'Message share link copied'
                                    : 'Share message'
                                }
                                title={
                                  shared === `message:${message.id}`
                                    ? 'Share link copied'
                                    : 'Share message'
                                }
                                disabled={Boolean(sharing)}
                                onClick={() =>
                                  void copyShareLink(
                                    'message',
                                    message.id!,
                                    `message:${message.id}`,
                                  )
                                }
                              >
                                {shared === `message:${message.id}` ? (
                                  <Check aria-hidden="true" />
                                ) : (
                                  <Share2 aria-hidden="true" />
                                )}
                              </button>
                            </div>
                          )}
                        {terminal &&
                          !delegatedElsewhere &&
                          !!message.changes?.length && (
                            <div className="ws-message-changes">
                              <div className="ws-message-changes-header">
                                <span className="ws-message-changes-icon">
                                  <FileText aria-hidden="true" />
                                </span>
                                <button
                                  type="button"
                                  className="ws-message-changes-summary"
                                  onClick={() =>
                                    openWorkspaceTab(
                                      'changes',
                                      message.runId,
                                      message.changes?.[0]?.path,
                                    )
                                  }
                                >
                                  <strong>
                                    Edited {message.changes.length}{' '}
                                    {message.changes.length === 1
                                      ? 'file'
                                      : 'files'}
                                  </strong>
                                  <DiffStats
                                    change={{
                                      id: 'total',
                                      path: '',
                                      diff: message.changes
                                        .map((change) => change.diff)
                                        .join('\n'),
                                    }}
                                  />
                                </button>
                                <Button
                                  className="ws-review-message-link"
                                  variant="outline"
                                  onClick={() =>
                                    openWorkspaceTab(
                                      'changes',
                                      message.runId,
                                      message.changes?.[0]?.path,
                                    )
                                  }
                                >
                                  Review
                                </Button>
                              </div>
                              <div className="ws-message-changes-files">
                                {message.changes.map((change) => (
                                  <Button
                                    key={change.path}
                                    variant="ghost"
                                    title={change.path}
                                    onClick={() =>
                                      openWorkspaceTab(
                                        'changes',
                                        message.runId,
                                        change.path,
                                      )
                                    }
                                  >
                                    <span>{change.path}</span>
                                    <DiffStats change={change} />
                                  </Button>
                                ))}
                              </div>
                            </div>
                          )}
                        {message.role === 'agent' &&
                          terminal &&
                          message.text && (
                            <div
                              className={
                                !messages
                                  .slice(index + 1)
                                  .some(
                                    (next) =>
                                      next.role === 'agent' &&
                                      isTerminalStatus(next.status) &&
                                      Boolean(next.text),
                                  )
                                  ? 'ws-chat-message-actions is-latest'
                                  : 'ws-chat-message-actions'
                              }
                            >
                              {(message.status === 'succeeded' ||
                                message.status === 'complete') &&
                                message.id && (
                                  <button
                                    type="button"
                                    aria-label={t('Quote reply')}
                                    title={t('Quote reply')}
                                    aria-pressed={
                                      quotedMessage?.id === message.id
                                    }
                                    disabled={working || readOnly}
                                    className={
                                      quotedMessage?.id === message.id
                                        ? 'is-quoted'
                                        : undefined
                                    }
                                    onClick={() => quoteMessage(message)}
                                  >
                                    <Quote aria-hidden="true" />
                                  </button>
                                )}
                              {agent &&
                                message.context?.delegated &&
                                message.context.agentId !== agent.id &&
                                message.status === 'succeeded' && (
                                  <button
                                    type="button"
                                    aria-label={t('Hand back to {agent}', {
                                      agent: agent.name,
                                    })}
                                    title={t('Hand back to {agent}', {
                                      agent: agent.name,
                                    })}
                                    disabled={working || readOnly}
                                    onClick={() => {
                                      setDelegationTarget(undefined);
                                      setQuotedMessage(message);
                                      setReferenceRemoved(false);
                                      onInput(
                                        t(
                                          "Continue based on {agent}'s result.",
                                          {
                                            agent:
                                              message.context?.agentName ||
                                              'Agent',
                                          },
                                        ),
                                      );
                                      requestAnimationFrame(() =>
                                        focusInlineComposer(composer.current),
                                      );
                                    }}
                                  >
                                    <Reply aria-hidden="true" />
                                  </button>
                                )}
                              <button
                                type="button"
                                aria-label={
                                  copiedMessage === messageKey
                                    ? 'Response copied'
                                    : 'Copy response'
                                }
                                title={
                                  copiedMessage === messageKey
                                    ? 'Copied'
                                    : 'Copy response'
                                }
                                onClick={() => {
                                  void writeClipboard(message.text).then(
                                    (copied) => {
                                      if (!copied) return;
                                      setCopiedMessage(messageKey);
                                      window.setTimeout(
                                        () =>
                                          setCopiedMessage((current) =>
                                            current === messageKey
                                              ? ''
                                              : current,
                                          ),
                                        1800,
                                      );
                                    },
                                  );
                                }}
                              >
                                {copiedMessage === messageKey ? (
                                  <Check aria-hidden="true" />
                                ) : (
                                  <Copy aria-hidden="true" />
                                )}
                              </button>
                              <button
                                type="button"
                                aria-label="Run again"
                                title="Run again"
                                disabled={working || !previousPrompt}
                                onClick={() =>
                                  previousPrompt &&
                                  onRetry(previousPrompt, {
                                    targetAgentId: message.context?.delegated
                                      ? message.context.agentId
                                      : undefined,
                                    referencedMessageId:
                                      message.context?.reference?.messageId,
                                    referenceMode: message.context?.reference
                                      ? 'explicit'
                                      : 'none',
                                  })
                                }
                              >
                                <RefreshCw aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label="Download response"
                                title="Download response"
                                onClick={() =>
                                  downloadText(
                                    message.text,
                                    `agent-response-${index + 1}.md`,
                                  )
                                }
                              >
                                <Download aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={
                                  shared === `message:${message.id}`
                                    ? 'Message share link copied'
                                    : 'Share message'
                                }
                                title={
                                  shared === `message:${message.id}`
                                    ? 'Share link copied'
                                    : 'Share message'
                                }
                                disabled={!message.id || Boolean(sharing)}
                                onClick={() =>
                                  message.id &&
                                  void copyShareLink(
                                    'message',
                                    message.id,
                                    `message:${message.id}`,
                                  )
                                }
                              >
                                {shared === `message:${message.id}` ? (
                                  <Check aria-hidden="true" />
                                ) : (
                                  <Share2 aria-hidden="true" />
                                )}
                              </button>
                              {messageTime && (
                                <time
                                  className="ws-chat-message-time"
                                  dateTime={messageTime}
                                  title={formatDate(messageTime)}
                                >
                                  {formatMessageTime(messageTime)}
                                </time>
                              )}
                            </div>
                          )}
                      </div>
                    </div>
                  );
                })}
                {working && messages.at(-1)?.role !== 'agent' && (
                  <p className="ws-chat-working">
                    <span />
                    <span />
                    <span />
                    Starting Agent
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="ws-chatbox-wrap">
            {showScrollToBottom && hasMessages && (
              <button
                type="button"
                className="ws-scroll-to-bottom"
                aria-label="Scroll to latest message"
                title="Scroll to latest message"
                onClick={() => {
                  followBottom.current = true;
                  setShowScrollToBottom(false);
                  scrollArea.current?.scrollTo({
                    top: scrollArea.current.scrollHeight,
                    behavior: 'instant',
                  });
                }}
              >
                <ArrowDown aria-hidden="true" />
              </button>
            )}
            <ComposerDraft
              input={input}
              revision={inputRevision}
              readInput={readDraftInput}
              onInput={onDraftInput}
            >
              {(draftInput, setDraftInput) => (
                <form
                  className={`ws-chatbox${draggingImages ? ' is-dragging' : ''}`}
                  onSubmit={(event) => {
                    event.preventDefault();
                    followBottom.current = true;
                    void submitMessage(draftInput);
                  }}
                >
                  {!!images.length && (
                    <div className="ws-chatbox-images">
                      {images.map((image) => (
                        <div key={image.id}>
                          <button
                            type="button"
                            className="ws-chatbox-image-preview"
                            aria-label={`Preview ${image.file.name}`}
                            onClick={() => setComposerPreviewID(image.id)}
                          >
                            {/* oxlint-disable-next-line next/no-img-element -- local object URL preview */}
                            <img src={image.url} alt="" />
                          </button>
                          <button
                            type="button"
                            className="ws-chatbox-image-remove"
                            aria-label={`Remove ${image.file.name}`}
                            onClick={() => onRemoveImage(image.id)}
                          >
                            <X aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div
                    onDragEnter={(event) => {
                      if (!event.dataTransfer.types.includes('Files')) return;
                      event.preventDefault();
                      imageDragDepth.current += 1;
                      setDraggingImages(true);
                    }}
                    onDragOver={(event) => {
                      if (!event.dataTransfer.types.includes('Files')) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'copy';
                    }}
                    onDragLeave={(event) => {
                      if (!event.dataTransfer.types.includes('Files')) return;
                      event.preventDefault();
                      imageDragDepth.current = Math.max(
                        0,
                        imageDragDepth.current - 1,
                      );
                      if (imageDragDepth.current === 0)
                        setDraggingImages(false);
                    }}
                    onDrop={(event) => {
                      if (!event.dataTransfer.types.includes('Files')) return;
                      event.preventDefault();
                      imageDragDepth.current = 0;
                      setDraggingImages(false);
                      onImages(Array.from(event.dataTransfer.files));
                    }}
                  >
                    <InlineComposer
                      input={draftInput}
                      onInput={setDraftInput}
                      reference={quotedMessage}
                      target={delegationTarget}
                      agents={eligibleDelegates}
                      disabled={working || readOnly}
                      onReferenceRemove={() => {
                        setQuotedMessage(undefined);
                        setReferenceRemoved(true);
                      }}
                      onTarget={selectDelegate}
                      onSend={() => void submitMessage(draftInput)}
                      onImages={onImages}
                      editorRef={composer}
                      placeholder={t(
                        readOnly
                          ? readOnlyReason ||
                              'This conversation is shared with view permission.'
                          : 'Ask a question or describe a task…',
                      )}
                    />
                  </div>
                  <footer className="ws-chatbox-footer">
                    <div className="ws-chatbox-context">
                      {agent && (
                        <AgentModelPicker
                          agent={agent}
                          agents={agents}
                          modelOverride={modelOverride}
                          reasoningEffort={reasoningEffort}
                          onReasoningEffort={onReasoningEffort}
                          onRefresh={onRefreshRuntimes}
                          runtimes={projectRuntimeChoices || modelRuntimes}
                          runtimeRestricted={Boolean(projectRuntimeChoices)}
                          disabled={working || readOnly || sessionLoading}
                          agentLocked={agentSelectionLocked}
                          onSelect={(id, model) => {
                            setDelegationTarget(undefined);
                            onAgentModel(id, model);
                          }}
                        />
                      )}
                      <Select
                        value={project}
                        disabled={
                          working || hasMessages || executionLocked || readOnly
                        }
                        onValueChange={(value) => onProject(value ?? 'none')}
                      >
                        <SelectTrigger
                          className="ws-composer-project"
                          aria-label={t('Select Project')}
                          title={projectLabel}
                        >
                          <Folder aria-hidden="true" />
                          <span>
                            {selectedProject
                              ? `${selectedProject.name}${selectedProject.deletedAt ? ' (deleted)' : ''}`
                              : t('Select project')}
                          </span>
                        </SelectTrigger>
                        <SelectContent
                          className="ws-select-popup"
                          alignItemWithTrigger={false}
                        >
                          <SelectItem value="none">
                            {t('No project')}
                          </SelectItem>
                          {projects
                            .filter((item) => !item.deletedAt)
                            .map((item) => (
                              <SelectItem value={item.id} key={item.id}>
                                {item.name} · {item.workspaceSource}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      {!hasMessages && !executionLocked && (
                        <button
                          type="button"
                          className="ws-add-project"
                          onClick={onAddProject}
                        >
                          <Plus aria-hidden="true" />
                          {t('Add project')}
                        </button>
                      )}
                    </div>
                    <div className="ws-chatbox-actions">
                      {autoApprove && (
                        <SessionApprovalPolicy
                          sessionId={sessionId}
                          readOnly={readOnly}
                          onDisabled={() =>
                            onApprovalPolicyChange(sessionId, false)
                          }
                        />
                      )}
                      <button
                        className="ws-chat-send"
                        type={working ? 'button' : 'submit'}
                        aria-label={
                          working ? t('Stop generating') : t('Send message')
                        }
                        disabled={
                          readOnly ||
                          (!working &&
                            (!agent ||
                              (!draftInput.trim() && images.length === 0)))
                        }
                        onClick={() => working && onStop()}
                      >
                        {working ? (
                          <Square
                            aria-hidden="true"
                            fill="currentColor"
                            strokeWidth={0}
                          />
                        ) : (
                          <Send aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </footer>
                </form>
              )}
            </ComposerDraft>
            <p className="ws-chat-mode-note">
              {readOnly
                ? t(
                    readOnlyReason ||
                      'This conversation is shared with view permission.',
                  )
                : agent &&
                  `${agent.name} · ${runtimeLabel} · ${modelOverride || agent.model}`}
            </p>
          </div>
        </section>
      </SidebarInset>
      <Sidebar
        side="right"
        collapsible="offcanvas"
        className={`ws-review-sidebar ${reviewResizing ? 'is-resizing' : ''}`}
      >
        <aside className="ws-review-panel" aria-label="Conversation review">
          <header className="ws-review-header">
            <div className="ws-browser-tabs" aria-label="Workspace tabs">
              {workspaceTabs.map((tab) => (
                <div
                  key={tab.id}
                  className={
                    activeWorkspaceTab === tab.id && reviewTab !== 'home'
                      ? 'is-active'
                      : ''
                  }
                >
                  <Button
                    variant="ghost"
                    aria-pressed={
                      activeWorkspaceTab === tab.id && reviewTab !== 'home'
                    }
                    onClick={() => activateWorkspaceTab(tab)}
                  >
                    <FileText aria-hidden="true" />
                    <span>{tab.title}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Close ${tab.title}`}
                    onClick={() => closeWorkspaceTab(tab.id)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              ))}
              <Button
                variant="ghost"
                size="icon"
                aria-label="New workspace tab"
                onClick={() => setReviewTab('home')}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close review panel"
              onClick={() => setReviewOpen(false)}
            >
              <PanelLeft className="ws-panel-toggle-right" aria-hidden="true" />
            </Button>
          </header>
          <div className="ws-review-body">
            {reviewTab === 'home' ? (
              <div className="ws-review-launcher">
                <Button
                  variant="ghost"
                  onClick={() => openWorkspaceTab('files')}
                >
                  <Folder aria-hidden="true" />
                  <span>
                    Files
                    <small>Browse the actual session workspace</small>
                  </span>
                  <ChevronRight aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => openWorkspaceTab('changes')}
                >
                  <FileText aria-hidden="true" />
                  <span>
                    Code review
                    <small>Inspect files changed in each agent turn</small>
                  </span>
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            ) : reviewTab === 'files' ? (
              <WorkspaceFiles
                key={`${reviewRunID}:${activeWorkspaceTab}`}
                runId={reviewRunID}
                initialPath={
                  workspaceTabs.find((tab) => tab.id === activeWorkspaceTab)
                    ?.path || ''
                }
                fallbackSnapshot={
                  workspaceTabs.find((tab) => tab.id === activeWorkspaceTab)
                    ?.snapshot
                }
                branch={workspaceBranch}
                onPathChange={(path) =>
                  setWorkspaceTabs((tabs) =>
                    tabs.map((tab) =>
                      tab.id === activeWorkspaceTab ? { ...tab, path } : tab,
                    ),
                  )
                }
              />
            ) : (
              <CodeReview
                key={reviewMessage?.runId}
                runId={reviewMessage?.runId || ''}
                reportedChanges={changes}
                detailsStatus={
                  typeof reviewDetails === 'string' ? reviewDetails : undefined
                }
                onRetryDetails={() => loadHistoricalRun(reviewMessage)}
                selectedPath={selectedChange || currentChange?.path || ''}
                turn={reviewRounds.indexOf(reviewMessage!) + 1}
                branch={workspaceBranch}
                rounds={reviewRounds}
                onTurn={(runId) => openWorkspaceTab('changes', runId)}
                onSelect={(path) => {
                  setSelectedChange(path);
                  setWorkspaceTabs((tabs) =>
                    tabs.map((tab) =>
                      tab.id === activeWorkspaceTab ? { ...tab, path } : tab,
                    ),
                  );
                }}
              />
            )}
          </div>
        </aside>
        <hr
          className="ws-review-resize"
          aria-label="Resize review panel"
          aria-orientation="vertical"
          onPointerDown={startReviewResize}
        />
      </Sidebar>
      {linkedFile && (
        <LinkedFilePreview
          key={`${linkedFile.runId}:${linkedFile.path}:${linkedFile.sourcePath || ''}`}
          runId={linkedFile.runId}
          path={linkedFile.path}
          sourcePath={linkedFile.sourcePath}
          onClose={() => setLinkedFile(null)}
          onOpenFile={(path, sourcePath) =>
            setLinkedFile({ runId: linkedFile.runId, path, sourcePath })
          }
        />
      )}
    </SidebarProvider>
  );
}

function LinkedFilePreview({
  runId,
  path,
  sourcePath,
  onClose,
  onOpenFile,
}: {
  runId: string;
  path: string;
  sourcePath?: string;
  onClose: () => void;
  onOpenFile: (path: string, sourcePath?: string) => void;
}) {
  const { t } = useI18n();
  const [file, setFile] = useState<Awaited<
    ReturnType<typeof steer.readRunFile>
  > | null>(null);
  const [error, setError] = useState('');
  const [pdfURL, setPdfURL] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let objectURL = '';
    void steer
      .readRunFile(runId, path, controller.signal, sourcePath)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (
          result.content_type === 'application/pdf' &&
          result.encoding === 'base64'
        ) {
          const binary = atob(result.content);
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index++)
            bytes[index] = binary.charCodeAt(index);
          objectURL = URL.createObjectURL(
            new Blob([bytes], { type: 'application/pdf' }),
          );
          setPdfURL(objectURL);
        }
        setFile(result);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setError(
            err instanceof Error ? err.message : 'File preview unavailable',
          );
      });
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [runId, path, sourcePath]);
  const name = path.split('/').at(-1) || t('File');
  const image = file ? workspaceImageSource(file) : '';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="ws-linked-file-dialog">
        <DialogTitle>{name}</DialogTitle>
        <DialogDescription className="ws-linked-file-path">
          {path}
        </DialogDescription>
        <div className="ws-linked-file-actions">
          <a
            href={steer.runFileDownloadURL(runId, path, sourcePath)}
            download={name}
          >
            <Download aria-hidden="true" />
            {t('Download')}
          </a>
          {file && (
            <span>
              {file.size < 1048576
                ? `${(file.size / 1024).toFixed(1)} KB`
                : `${(file.size / 1048576).toFixed(1)} MB`}
            </span>
          )}
        </div>
        <section className="ws-linked-file-body" aria-label={t('File preview')}>
          {error ? (
            <p className="ws-form-error" role="alert">
              {error}
            </p>
          ) : !file ? (
            <output>{t('Loading…')}</output>
          ) : image ? (
            // oxlint-disable-next-line next/no-img-element -- authenticated remote file content, including SVG in image context.
            <img
              src={image}
              alt={name}
              onError={() => setError(t('File preview unavailable'))}
            />
          ) : pdfURL ? (
            // Native PDF viewers require an unsandboxed PDF document. This Blob
            // always has application/pdf MIME; HTML is rendered as text above.
            <iframe src={pdfURL} title={name} referrerPolicy="no-referrer" />
          ) : file.encoding === 'utf8' ? (
            name.toLowerCase().endsWith('.md') ? (
              <Markdown
                workspaceRunId={runId}
                workspaceFilePath={path}
                onOpenWorkspaceFile={(nextPath) => onOpenFile(nextPath, path)}
              >
                {file.content}
              </Markdown>
            ) : (
              <HighlightedFile path={path} content={file.content} />
            )
          ) : (
            <p className="ws-review-empty">
              {t(
                'Preview is unavailable for this file type. Download the original file.',
              )}
            </p>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}

function workspaceRelativePath(path: string, root: string) {
  const normalizedPath = path.replace(/^file:\/\//, '').replace(/\\/g, '/');
  const normalizedRoot = root.replace(/\/$/, '').replace(/\\/g, '/');
  if (normalizedPath === normalizedRoot) return '';
  if (normalizedPath.startsWith(`${normalizedRoot}/`))
    return normalizedPath.slice(normalizedRoot.length + 1);
  // Preserve absolute paths outside the prepared workspace so Relay can reject
  // them explicitly instead of accidentally treating them as relative paths.
  if (normalizedPath.startsWith('/')) return normalizedPath;
  return normalizedPath.replace(/^\.\//, '').replace(/^\//, '');
}

function WorkspaceFiles({
  runId,
  initialPath,
  fallbackSnapshot,
  branch,
  onPathChange,
}: {
  runId: string;
  initialPath: string;
  fallbackSnapshot?: string;
  branch: string;
  onPathChange: (path: string) => void;
}) {
  const { t } = useI18n();
  const directoryID = useId();
  const [fileBrowserOverride, setFileBrowserOverride] = useState<
    boolean | null
  >(null);
  const [fileFilter, setFileFilter] = useState('');
  const [data, setData] = useState<{
    root: string;
    path: string;
    content: string;
    entries: Array<{ name: string; directory: boolean; size: number }>;
  } | null>(null);
  const [directory, setDirectory] = useState('');
  const [filePath, setFilePath] = useState('');
  const [content, setContent] = useState<string | null>(null);
  const [imageSource, setImageSource] = useState('');
  const [listing, setListing] = useState(true);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [snapshotNotice, setSnapshotNotice] = useState('');
  const [gitStatus, setGitStatus] = useState<WorkspaceGitStatus>();
  const listSequence = useRef(0);
  const readSequence = useRef(0);
  const loadList = useCallback(
    (path: string) => {
      const current = ++listSequence.current;
      setListing(true);
      setError('');
      void steer
        .inspectWorkspace(runId, 'list', path)
        .then((result) => {
          if (current !== listSequence.current) return;
          setData(result);
          setDirectory(path);
        })
        .catch((err) => {
          if (current === listSequence.current)
            setError(
              err instanceof Error ? err.message : 'Workspace unavailable',
            );
        })
        .finally(() => {
          if (current === listSequence.current) setListing(false);
        });
    },
    [runId],
  );
  const loadFile = useCallback(
    (path: string) => {
      const current = ++readSequence.current;
      setReading(true);
      setFilePath(path);
      setContent(null);
      setImageSource('');
      setError('');
      setSnapshotNotice('');
      void steer
        .inspectWorkspace(runId, 'read', path)
        .then((result) => {
          if (current !== readSequence.current) return;
          setContent(result.content);
          setImageSource(workspaceImageSource(result));
          setSnapshotNotice('');
        })
        .catch((err) => {
          if (current !== readSequence.current) return;
          if (
            path === workspaceRelativePath(initialPath, data?.root || '') &&
            fallbackSnapshot !== undefined
          ) {
            setContent(fallbackSnapshot);
            setSnapshotNotice(
              'The live file is unavailable. Showing the content captured during the agent run.',
            );
            return;
          }
          setError(
            err instanceof Error ? err.message : 'Workspace unavailable',
          );
        })
        .finally(() => {
          if (current === readSequence.current) setReading(false);
        });
    },
    [data?.root, fallbackSnapshot, initialPath, runId],
  );
  useEffect(() => {
    if (!runId) return;
    const current = ++listSequence.current;
    let cancelled = false;
    void steer
      .inspectWorkspace(runId, 'git-status')
      .then((result) => {
        if (!cancelled) setGitStatus(result.git);
      })
      .catch(() => undefined);
    void steer
      .inspectWorkspace(runId, 'list')
      .then((result) => {
        if (current !== listSequence.current) return;
        setData(result);
        setDirectory('');
      })
      .catch((err) => {
        if (current === listSequence.current)
          setError(
            err instanceof Error ? err.message : 'Workspace unavailable',
          );
      })
      .finally(() => {
        if (current === listSequence.current) setListing(false);
      });
    return () => {
      cancelled = true;
      listSequence.current += 1;
      readSequence.current += 1;
    };
  }, [runId]);
  useEffect(() => {
    if (!data || !initialPath) return;
    const normalizedPath = workspaceRelativePath(initialPath, data.root);
    if (!normalizedPath || normalizedPath === filePath) return;
    const current = ++readSequence.current;
    void steer
      .inspectWorkspace(runId, 'read', normalizedPath)
      .then((result) => {
        if (current !== readSequence.current) return;
        setFilePath(normalizedPath);
        setContent(result.content);
        setImageSource(workspaceImageSource(result));
        setError('');
        setSnapshotNotice('');
      })
      .catch((err) => {
        if (current !== readSequence.current) return;
        setFilePath(normalizedPath);
        if (fallbackSnapshot !== undefined) {
          setContent(fallbackSnapshot);
          setError('');
          setSnapshotNotice(
            'The live file is unavailable. Showing the content captured during the agent run.',
          );
          return;
        }
        setError(err instanceof Error ? err.message : 'Workspace unavailable');
        setContent(null);
        setImageSource('');
        setSnapshotNotice('');
      });
  }, [data, fallbackSnapshot, filePath, initialPath, runId]);
  const loading = listing || reading;
  const previewingImage =
    Boolean(imageSource) ||
    /\.(png|jpe?g|gif|webp)$/i.test(filePath || initialPath);
  const fileBrowserOpen = fileBrowserOverride ?? !previewingImage;
  if (!runId)
    return (
      <p className="ws-review-empty">
        Start a project conversation to browse its prepared workspace.
      </p>
    );
  return (
    <div className="ws-workspace-files">
      <div className="ws-workspace-toolbar">
        <nav
          className="ws-workspace-breadcrumbs"
          aria-label="Current file path"
          title={[data?.root, filePath || directory].filter(Boolean).join('/')}
        >
          <span className="ws-workspace-root">
            {data?.root?.split('/').filter(Boolean).pop() || 'Workspace'}
          </span>
          {(filePath || directory) && (
            <>
              <ChevronRight aria-hidden="true" />
              <span className="ws-workspace-current-file">
                {filePath || directory}
              </span>
            </>
          )}
        </nav>
        <GitBranchLabel branch={gitStatusBranch(gitStatus) || branch} />
        <Button
          variant="ghost"
          size="icon"
          className="ws-workspace-directory-toggle"
          aria-label={t(
            fileBrowserOpen ? 'Hide file browser' : 'Show file browser',
          )}
          title={t(fileBrowserOpen ? 'Hide file browser' : 'Show file browser')}
          aria-expanded={fileBrowserOpen}
          aria-controls={directoryID}
          onClick={() => setFileBrowserOverride(!fileBrowserOpen)}
        >
          {fileBrowserOpen ? (
            <PanelRightClose aria-hidden="true" />
          ) : (
            <PanelRightOpen aria-hidden="true" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="ws-workspace-refresh"
          aria-label="Refresh files"
          title="Refresh files"
          disabled={loading}
          onClick={() => {
            loadList(directory);
            void steer
              .inspectWorkspace(runId, 'git-status')
              .then((result) => setGitStatus(result.git))
              .catch(() => setGitStatus(undefined));
          }}
        >
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>
      {error && (
        <p className="ws-form-error" role="alert">
          {error}
        </p>
      )}
      {snapshotNotice && (
        <output className="ws-workspace-snapshot-notice">
          {snapshotNotice}
        </output>
      )}
      {loading && <output>Loading…</output>}
      <div
        className={`ws-workspace-columns${fileBrowserOpen ? '' : ' is-directory-collapsed'}`}
      >
        <section className="ws-workspace-preview" aria-label="File preview">
          {content !== null ? (
            imageSource ? (
              <WorkspaceImagePreview source={imageSource} path={filePath} />
            ) : filePath.toLowerCase().endsWith('.md') ? (
              <Markdown>{content}</Markdown>
            ) : (
              <HighlightedFile path={filePath} content={content} />
            )
          ) : (
            <p className="ws-review-empty">
              {loading && filePath
                ? 'Loading file…'
                : 'Select a file from the directory to preview its contents.'}
            </p>
          )}
        </section>
        <nav
          id={directoryID}
          className="ws-workspace-directory"
          aria-label="Directory navigation"
          hidden={!fileBrowserOpen}
        >
          <input
            className="ws-workspace-filter"
            aria-label="Filter files"
            placeholder="Filter files…"
            value={fileFilter}
            onChange={(event) => setFileFilter(event.target.value)}
          />
          <div className="ws-workspace-file-list">
            {[...(data?.entries || [])]
              .filter((entry) =>
                entry.name.toLowerCase().includes(fileFilter.toLowerCase()),
              )
              .sort(
                (a, b) =>
                  Number(b.directory) - Number(a.directory) ||
                  a.name.localeCompare(b.name),
              )
              .map((entry) => (
                <WorkspaceTreeEntry
                  key={`${entry.name}:${data?.root}`}
                  runId={runId}
                  entry={entry}
                  path={entry.name}
                  depth={0}
                  selected={filePath}
                  onSelect={(path) => {
                    onPathChange(path);
                    loadFile(path);
                  }}
                />
              ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
type WorkspaceEntry = { name: string; directory: boolean; size: number };

function WorkspaceImagePreview({
  source,
  path,
}: {
  source: string;
  path: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const name = path.split('/').at(-1) || 'Image';
  return (
    <div className="ws-workspace-image-preview">
      <div className="ws-workspace-image-actions">
        <Button variant="ghost" onClick={() => setExpanded(true)}>
          View full image
        </Button>
        <a href={source} download={name}>
          <Download aria-hidden="true" />
          Download
        </a>
      </div>
      <button
        type="button"
        aria-label={`Expand ${name}`}
        onClick={() => setExpanded(true)}
      >
        {/* oxlint-disable-next-line next/no-img-element -- authenticated image read from the remote workspace */}
        <img src={source} alt={name} />
      </button>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="ws-image-preview-dialog">
          <DialogTitle className="sr-only">{name}</DialogTitle>
          <DialogDescription className="sr-only">
            Full-size workspace image preview.
          </DialogDescription>
          {/* oxlint-disable-next-line next/no-img-element -- image data already loaded from the remote workspace */}
          <img src={source} alt={name} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
function FileTypeIcon({ path }: { path: string }) {
  const ext = path.split('.').at(-1)?.toLowerCase() || '';
  if (['json', 'yaml', 'yml', 'toml'].includes(ext))
    return <FileJson className="is-config" aria-hidden="true" />;
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext))
    return <FileImage className="is-image" aria-hidden="true" />;
  if (
    [
      'ts',
      'tsx',
      'js',
      'jsx',
      'go',
      'py',
      'rs',
      'java',
      'c',
      'cpp',
      'h',
      'css',
      'html',
      'sh',
    ].includes(ext)
  )
    return <FileCode className="is-code" aria-hidden="true" />;
  return <FileText aria-hidden="true" />;
}
function WorkspaceTreeEntry({
  runId,
  entry,
  path,
  depth,
  selected,
  onSelect,
}: {
  runId: string;
  entry: WorkspaceEntry;
  path: string;
  depth: number;
  selected: string;
  onSelect: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<WorkspaceEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="ws-file-tree-entry">
      <Button
        variant="ghost"
        style={{ paddingLeft: 8 + depth * 14 }}
        aria-expanded={entry.directory ? expanded : undefined}
        aria-current={
          !entry.directory && selected === path ? 'true' : undefined
        }
        onClick={() => {
          if (!entry.directory) {
            onSelect(path);
            return;
          }
          setExpanded(!expanded);
          if (!expanded && children === null && !busy) {
            setBusy(true);
            setError('');
            void steer
              .inspectWorkspace(runId, 'list', path)
              .then((result) => setChildren(result.entries))
              .catch((err) => setError(err.message))
              .finally(() => setBusy(false));
          }
        }}
      >
        {entry.directory ? (
          <>
            <ChevronRight
              className={expanded ? 'is-expanded' : ''}
              aria-hidden="true"
            />
            <Folder aria-hidden="true" />
          </>
        ) : (
          <>
            <span className="ws-tree-spacer" />
            <FileTypeIcon path={path} />
          </>
        )}
        <span title={path}>{entry.name}</span>
      </Button>
      {expanded && (
        <div>
          {busy && <small>Loading…</small>}
          {error && <small role="alert">{error}</small>}
          {children?.length === 0 && <small>Empty directory</small>}
          {[...(children || [])]
            .sort(
              (a, b) =>
                Number(b.directory) - Number(a.directory) ||
                a.name.localeCompare(b.name),
            )
            .map((child) => (
              <WorkspaceTreeEntry
                key={child.name}
                runId={runId}
                entry={child}
                path={`${path}/${child.name}`}
                depth={depth + 1}
                selected={selected}
                onSelect={onSelect}
              />
            ))}
        </div>
      )}
    </div>
  );
}
const HighlightedFile = memo(function HighlightedFile({
  path,
  content,
}: {
  path: string;
  content: string;
}) {
  const ext = path.split('.').at(-1)?.toLowerCase() || '';
  const languages: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    json: 'json',
    yml: 'yaml',
    yaml: 'yaml',
    html: 'xml',
    svg: 'xml',
    css: 'css',
    go: 'go',
    py: 'python',
    rs: 'rust',
    sh: 'bash',
    sql: 'sql',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    h: 'c',
    md: 'markdown',
  };
  const language = languages[ext];
  if (!language || !hljs.getLanguage(language) || content.length > 200000)
    return <pre className="ws-review-source">{content}</pre>;
  // Only escaped HTML produced by the highlighter is inserted, never raw file content.
  const html = hljs.highlight(content, {
    language,
    ignoreIllegals: true,
  }).value;
  return (
    <pre className="ws-review-source">
      <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
    </pre>
  );
});
type ReviewChange = {
  id: string;
  path: string;
  diff: string;
  snapshot?: string;
};

function mergeWorkspaceChanges(
  liveChanges: ReviewChange[],
  reportedChanges: ReviewChange[],
  root: string,
) {
  const normalizedRoot = root.replace(/\\/g, '/').replace(/\/$/, '');
  const relativePath = (path: string) => {
    const normalized = path.replace(/^file:\/\//, '').replace(/\\/g, '/');
    return normalizedRoot && normalized.startsWith(`${normalizedRoot}/`)
      ? normalized.slice(normalizedRoot.length + 1)
      : normalized;
  };
  const changes = new Map<string, ReviewChange>();
  for (const change of reportedChanges) {
    const path = relativePath(change.path);
    changes.set(path, { ...change, id: path, path });
  }
  for (const change of liveChanges) changes.set(change.path, change);
  return [...changes.values()];
}

function changeStats(change: ReviewChange) {
  return change.diff.split('\n').reduce(
    (stats, line) => {
      if (line.startsWith('+') && !line.startsWith('+++')) stats.additions += 1;
      if (line.startsWith('-') && !line.startsWith('---')) stats.deletions += 1;
      return stats;
    },
    { additions: 0, deletions: 0 },
  );
}

function CodeReview({
  runId,
  reportedChanges,
  detailsStatus,
  onRetryDetails,
  selectedPath,
  turn,
  branch,
  rounds,
  onTurn,
  onSelect,
}: {
  runId: string;
  reportedChanges: ReviewChange[];
  detailsStatus?: 'loading' | 'failed';
  onRetryDetails: () => void;
  selectedPath: string;
  turn: number;
  branch: string;
  rounds: ChatMessage[];
  onTurn: (runId: string) => void;
  onSelect: (path: string) => void;
}) {
  const { t } = useI18n();
  const [workspaceChanges, setWorkspaceChanges] = useState<
    ReviewChange[] | null
  >(null);
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [filesVisible, setFilesVisible] = useState(true);
  const [loading, setLoading] = useState(Boolean(runId));
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [gitStatus, setGitStatus] = useState<WorkspaceGitStatus>();
  const load = useCallback(() => {
    if (!runId) return;
    setLoading(true);
    setError('');
    void steer
      .inspectWorkspace(runId, 'git-status')
      .then((result) => setGitStatus(result.git))
      .catch(() => setGitStatus(undefined));
    void steer
      .inspectWorkspace(runId, 'diff')
      .then((result) => {
        setWorkspaceRoot(result.root);
        setWorkspaceChanges(splitWorkspaceDiff(result.content));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [runId]);
  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    void steer
      .inspectWorkspace(runId, 'git-status')
      .then((result) => {
        if (!cancelled) setGitStatus(result.git);
      })
      .catch(() => undefined);
    void steer
      .inspectWorkspace(runId, 'diff')
      .then((result) => {
        if (!cancelled) {
          setWorkspaceRoot(result.root);
          setWorkspaceChanges(splitWorkspaceDiff(result.content));
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);
  const changes = useMemo(
    () =>
      workspaceChanges
        ? mergeWorkspaceChanges(workspaceChanges, reportedChanges, workspaceRoot)
        : reportedChanges,
    [reportedChanges, workspaceChanges, workspaceRoot],
  );
  const current =
    changes.find(
      (change) =>
        change.path === selectedPath ||
        change.path === workspaceRelativePath(selectedPath, workspaceRoot),
    ) || changes[0];
  const totals = changes.reduce(
    (value, change) => {
      const stats = changeStats(change);
      value.additions += stats.additions;
      value.deletions += stats.deletions;
      return value;
    },
    { additions: 0, deletions: 0 },
  );
  return (
    <div className="ws-code-review">
      <div className="ws-code-review-toolbar">
        <details className="ws-review-turn-picker">
          <summary>
            Turn {turn} <ChevronDown aria-hidden="true" />
          </summary>
          <div>
            {rounds.map((message, index) => (
              <Button
                key={message.runId}
                variant="ghost"
                onClick={(event) => {
                  onTurn(message.runId || '');
                  event.currentTarget
                    .closest('details')
                    ?.removeAttribute('open');
                }}
              >
                Turn {index + 1}
                <small>{message.status}</small>
              </Button>
            ))}
          </div>
        </details>
        <GitBranchLabel branch={gitStatusBranch(gitStatus) || branch} />
        <div className="ws-code-review-summary">
          <span>{changes.length} files</span>
          <strong>+{totals.additions}</strong>
          <em>−{totals.deletions}</em>
          <Button
            variant="ghost"
            size="icon"
            aria-label={
              filesVisible ? 'Hide changed files' : 'Show changed files'
            }
            title={filesVisible ? 'Hide changed files' : 'Show changed files'}
            aria-expanded={filesVisible}
            onClick={() => setFilesVisible((visible) => !visible)}
          >
            {filesVisible ? (
              <PanelRightClose aria-hidden="true" />
            ) : (
              <PanelRightOpen aria-hidden="true" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh workspace diff"
            title="Refresh workspace diff"
            disabled={!runId || loading}
            onClick={load}
          >
            <RefreshCw
              className={loading ? 'is-spinning' : ''}
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>
      {error && (
        <output className="ws-code-review-notice">
          <strong>Live workspace diff is unavailable.</strong>
          <span>{error}</span>
          <small>Showing the agent turn patch.</small>
        </output>
      )}
      {changes.length ? (
        <div
          className={`ws-code-review-columns${filesVisible ? '' : ' is-files-hidden'}`}
        >
          <section className="ws-code-review-preview" aria-label="Code diff">
            {current ? (
              <>
                <header>
                  <FileTypeIcon path={current.path} />
                  <span title={current.path}>{current.path}</span>
                  <DiffStats change={current} />
                </header>
                {current.diff ? (
                  <DiffPreview diff={current.diff} path={current.path} />
                ) : (
                  <p className="ws-review-empty">
                    Diff content was not reported for this file.
                  </p>
                )}
              </>
            ) : null}
          </section>
          <nav
            className="ws-code-review-files"
            aria-label="Changed files"
            hidden={!filesVisible}
          >
            <input
              className="ws-workspace-filter"
              aria-label="Filter changed files"
              placeholder="Filter changed files…"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <ChangedFilesTree
              changes={changes.filter((change) =>
                change.path.toLowerCase().includes(filter.toLowerCase()),
              )}
              selected={current?.path || ''}
              onSelect={onSelect}
            />
          </nav>
        </div>
      ) : detailsStatus === 'failed' ? (
        <Button variant="ghost" onClick={onRetryDetails}>
          {t('Could not load execution details. Retry')}
        </Button>
      ) : (
        <p className="ws-review-empty">
          {loading
            ? 'Loading workspace diff…'
            : detailsStatus === 'loading'
              ? t('Loading execution details…')
              : 'No file changes were reported.'}
        </p>
      )}
    </div>
  );
}

function DiffStats({ change }: { change: ReviewChange }) {
  const stats = changeStats(change);
  return (
    <span className="ws-diff-stats">
      <strong>+{stats.additions}</strong>
      <em>−{stats.deletions}</em>
    </span>
  );
}

type ChangeTreeNode = {
  name: string;
  path: string;
  children: Map<string, ChangeTreeNode>;
  change?: ReviewChange;
};

function ChangedFilesTree({
  changes,
  selected,
  onSelect,
}: {
  changes: ReviewChange[];
  selected: string;
  onSelect: (path: string) => void;
}) {
  const [collapsedDirectories, setCollapsedDirectories] = useState<Set<string>>(
    () => new Set(),
  );
  const root: ChangeTreeNode = {
    name: '',
    path: '',
    children: new Map(),
  };
  for (const change of changes) {
    let node = root;
    const parts = change.path.split('/').filter(Boolean);
    parts.forEach((name, index) => {
      const path = parts.slice(0, index + 1).join('/');
      if (!node.children.has(name))
        node.children.set(name, { name, path, children: new Map() });
      node = node.children.get(name)!;
      if (index === parts.length - 1) node.change = change;
    });
  }
  const renderNode = (node: ChangeTreeNode, depth: number): ReactNode => {
    if (node.change)
      return (
        <Button
          key={node.path}
          variant="ghost"
          className={selected === node.path ? 'is-selected' : ''}
          style={{ paddingLeft: 8 + depth * 14 }}
          aria-current={selected === node.path ? 'true' : undefined}
          onClick={() => onSelect(node.path)}
        >
          <FileTypeIcon path={node.path} />
          <span title={node.path}>{node.name}</span>
          <DiffStats change={node.change} />
        </Button>
      );
    return (
      <div className="ws-change-directory" key={node.path || 'root'}>
        {node.path && (
          <Button
            variant="ghost"
            className="ws-change-directory-header"
            style={{ paddingLeft: 8 + depth * 14 }}
            aria-expanded={!collapsedDirectories.has(node.path)}
            onClick={() =>
              setCollapsedDirectories((current) => {
                const next = new Set(current);
                if (next.has(node.path)) next.delete(node.path);
                else next.add(node.path);
                return next;
              })
            }
          >
            {collapsedDirectories.has(node.path) ? (
              <ChevronRight aria-hidden="true" />
            ) : (
              <ChevronDown aria-hidden="true" />
            )}
            <Folder aria-hidden="true" />
            <span title={node.path}>{node.name}</span>
          </Button>
        )}
        {!collapsedDirectories.has(node.path) &&
          [...node.children.values()]
            .sort(
              (a, b) =>
                Number(Boolean(a.change)) - Number(Boolean(b.change)) ||
                a.name.localeCompare(b.name),
            )
            .map((child) => renderNode(child, node.path ? depth + 1 : depth))}
      </div>
    );
  };
  return <div className="ws-changed-files-tree">{renderNode(root, 0)}</div>;
}

function languageForPath(path: string) {
  const languages: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    json: 'json',
    yml: 'yaml',
    yaml: 'yaml',
    html: 'xml',
    svg: 'xml',
    css: 'css',
    go: 'go',
    py: 'python',
    rs: 'rust',
    sh: 'bash',
    sql: 'sql',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    h: 'c',
    md: 'markdown',
  };
  return languages[path.split('.').at(-1)?.toLowerCase() || ''];
}

function parseDiffRows(diff: string) {
  let oldLine = 0;
  let newLine = 0;
  return diff.split('\n').map((line) => {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      return { line, old: '', next: '', type: 'hunk' };
    }
    if (line.startsWith('+') && !line.startsWith('+++'))
      return { line, old: '', next: String(newLine++), type: 'addition' };
    if (line.startsWith('-') && !line.startsWith('---'))
      return { line, old: String(oldLine++), next: '', type: 'deletion' };
    if (line.startsWith(' ') && oldLine && newLine)
      return {
        line,
        old: String(oldLine++),
        next: String(newLine++),
        type: 'context',
      };
    return { line, old: '', next: '', type: 'meta' };
  });
}

const DiffPreview = memo(function DiffPreview({
  diff,
  path,
}: {
  diff: string;
  path: string;
}) {
  const language = languageForPath(path);
  const rows = parseDiffRows(diff);
  return (
    <div className="ws-review-diff" aria-label="File diff">
      {rows.map((row, index) => {
        const source = ['addition', 'deletion', 'context'].includes(row.type)
          ? row.line.slice(1)
          : row.line;
        const html =
          language && hljs.getLanguage(language)
            ? hljs.highlight(source || ' ', { language, ignoreIllegals: true })
                .value
            : escapeHTML(source || ' ');
        return (
          <div key={index} className={`is-${row.type}`}>
            <span>{row.old}</span>
            <span>{row.next}</span>
            <code>
              <i aria-hidden="true">
                {row.type === 'addition'
                  ? '+'
                  : row.type === 'deletion'
                    ? '−'
                    : row.type === 'context'
                      ? ' '
                      : ''}
              </i>
              <span dangerouslySetInnerHTML={{ __html: html }} />
            </code>
          </div>
        );
      })}
    </div>
  );
});

function escapeHTML(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;',
      })[character]!,
  );
}

function RuntimeCapacityStepper({
  node,
  onCapacity,
}: {
  node: RelayNode;
  onCapacity: (nodeID: string, capacity: number) => Promise<void>;
}) {
  const confirmedCapacity = node.desired_capacity ?? node.capacity;
  const [draft, setDraft] = useState<number | null>(null);
  const [state, setState] = useState<'idle' | 'waiting' | 'saving' | 'error'>(
    'idle',
  );
  const value = draft ?? confirmedCapacity;
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const changeCapacity = (delta: number) => {
    const next = Math.min(32, Math.max(1, value + delta));
    if (next === value) return;
    setDraft(next);
    setState('waiting');
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setState('saving');
      void onCapacity(node.id, next)
        .then(() => {
          setDraft(null);
          setState('idle');
        })
        .catch(() => {
          setDraft(null);
          setState('error');
        });
    }, 500);
  };

  const applying = confirmedCapacity !== node.capacity;
  const caption =
    state === 'waiting'
      ? 'Waiting for more changes…'
      : state === 'saving'
        ? 'Saving concurrency…'
        : state === 'error'
          ? 'Update failed · try again'
          : applying
            ? `Applying ${node.capacity} → ${confirmedCapacity}`
            : 'Maximum concurrent runs';

  return (
    <span className="ws-runtime-capacity-control">
      <span className="ws-runtime-capacity-stepper">
        <button
          type="button"
          aria-label={`Decrease concurrency for ${node.id}`}
          disabled={state === 'saving' || value <= 1}
          onClick={() => changeCapacity(-1)}
        >
          −
        </button>
        <output aria-live="polite">{value}</output>
        <button
          type="button"
          aria-label={`Increase concurrency for ${node.id}`}
          disabled={state === 'saving' || value >= 32}
          onClick={() => changeCapacity(1)}
        >
          +
        </button>
      </span>
      <small className={`is-${state}${applying ? ' is-applying' : ''}`}>
        {caption}
      </small>
    </span>
  );
}

function AgentsView({
  shares,
  sharingError,
  onShareAgent,
  onUseSharedAgent,
  onRefreshSharing,
  agents,
  runtimes,
  relayConnected,
  relayError,
  tab,
  onTab,
  onCreate,
  onEdit,
  onDelete,
  onAddRuntime,
  onCapacity,
  onDisconnect,
  onRemoveNode,
  onNotice,
  onChat,
}: {
  shares: ResourceShare[];
  sharingError: string;
  onShareAgent: (agent: AgentItem) => void;
  onUseSharedAgent: (share: ResourceShare) => Promise<void>;
  onRefreshSharing: () => Promise<void>;
  agents: AgentItem[];
  runtimes: RuntimeSummary[];
  relayConnected: boolean;
  relayError: string;
  tab: string;
  onTab: (value: string) => void;
  onCreate: () => void;
  onEdit: (agent: AgentItem) => void;
  onDelete: (agent: AgentItem) => void;
  onAddRuntime: () => void;
  onCapacity: (nodeID: string, capacity: number) => Promise<void>;
  onDisconnect: (bindingID: string) => Promise<void>;
  onRemoveNode: (node: RelayNode) => void;
  onNotice: (message: string) => void;
  onChat: (id: string) => void;
}) {
  const { language, t } = useI18n();
  const nodeStatus = (node: RelayNode) => {
    const lastSeen = new Date(node.last_seen);
    const heartbeat = Number.isNaN(lastSeen.getTime())
      ? t('unknown time')
      : new Intl.DateTimeFormat(language, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(lastSeen);
    return node.state === 'offline'
      ? t('Offline · last heartbeat {time}', { time: heartbeat })
      : t('Online · last heartbeat {time}', { time: heartbeat });
  };
  const runtimeName = (agent: AgentItem) => {
    if (!agent.runtimeId) return agent.runtime;
    for (const [node] of runtimes) {
      const runtime = node.runtimes.find(
        (candidate) => candidate.id === agent.runtimeId,
      );
      if (runtime) {
        return `${node.labels?.name || node.id} / ${t(runtimeProviderName(runtime.provider))}`;
      }
    }
    return (
      t(runtimeProviderName(agent.runtimeProvider)) || t('Runtime unavailable')
    );
  };
  return (
    <div className="ws-page">
      <PageIntro
        eyebrow={t('System').toUpperCase()}
        title={tab !== 'runtimes' ? t('Agents') : t('Runtimes')}
        description={
          tab !== 'runtimes'
            ? t(
                'Configure reusable roles, models, and Runtime scheduling preferences.',
              )
            : t(
                'View execution nodes, Runtime versions, and capacity managed by Relay.',
              )
        }
        action={
          <button
            type="button"
            className="ws-primary-button"
            data-onboarding={tab === 'agents' ? 'agent' : 'runtime'}
            onClick={tab !== 'runtimes' ? onCreate : onAddRuntime}
          >
            <Plus />
            {tab !== 'runtimes' ? t('New Agent') : t('Add Runtime')}
          </button>
        }
      />
      <Tabs value={tab} onValueChange={(value) => onTab(String(value))}>
        <TabsList variant="line" className="ws-system-tabs">
          <TabsTrigger value="agents">
            {t('My Agents')} · {agents.length}
          </TabsTrigger>
          <TabsTrigger value="shared-agents">
            {t('Shared with me')} ·{' '}
            {
              shares.filter((share) => share.kind === 'agent' && !share.owned)
                .length
            }
          </TabsTrigger>
          <TabsTrigger value="runtimes">
            {t('Runtime nodes')} · {runtimes.length}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {sharingError && (
        <p role="alert" className="ws-form-error">
          {sharingError}
        </p>
      )}
      {tab === 'shared-agents' ? (
        <SharedAgentsList
          shares={shares}
          onUse={onUseSharedAgent}
          onRefresh={onRefreshSharing}
        />
      ) : tab === 'agents' ? (
        <AgentTable>
          {agents.map((agent) => (
            <div key={agent.id}>
              <span className="ws-agent-avatar">{agent.name[0]}</span>
              <span>
                <strong>{agent.name}</strong>
                <small>
                  {agent.role}
                  {shares.some(
                    (share) =>
                      share.owned &&
                      share.kind === 'agent' &&
                      share.resourceId === agent.id,
                  )
                    ? ` · ${t('Shared')}`
                    : ''}
                </small>
              </span>
              <span>{runtimeName(agent)}</span>
              <span>{agent.model}</span>
              <span className="ws-agent-state">
                <i />
                {agent.state}
              </span>
              <span className="ws-agent-actions">
                <button
                  type="button"
                  aria-label={t('Share Agent')}
                  title={t('Share Agent')}
                  onClick={() => onShareAgent(agent)}
                >
                  <Share2 aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={t('Edit Agent')}
                  title={t('Edit Agent')}
                  onClick={() => onEdit(agent)}
                >
                  <Pencil aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ws-agent-copy-id"
                  aria-label={t('Copy Agent ID')}
                  title={`${t('Copy Agent ID')} · ${agent.id}`}
                  onClick={() => {
                    void navigator.clipboard.writeText(agent.id);
                    onNotice(t('Agent ID copied.'));
                  }}
                >
                  <Copy aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={t('Chat')}
                  title={t('Chat')}
                  onClick={() => onChat(agent.id)}
                >
                  <MessageSquare aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={t('Delete Agent')}
                  title={t('Delete Agent')}
                  onClick={() => onDelete(agent)}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </span>
            </div>
          ))}
        </AgentTable>
      ) : runtimes.length ? (
        <div className="ws-runtime-table">
          <div className="ws-table-head">
            <span>{t('Node')}</span>
            <span>{t('Location')}</span>
            <span>{t('Runtime environments')}</span>
            <span>{t('Load')}</span>
            <span>{t('Concurrency')}</span>
          </div>
          {runtimes.map(([node, location]) => (
            <div key={node.id}>
              <Server />
              <span className="ws-runtime-node-identity">
                <span>
                  <strong title={node.id}>
                    {node.labels?.name || node.id}
                  </strong>
                  <small className={`is-${node.state || 'unknown'}`}>
                    {nodeStatus(node)}
                  </small>
                  {node.state === 'online' &&
                    renderPoolStatusBadge(node.labels, t)}
                </span>
                {node.state === 'offline' && (
                  <button
                    type="button"
                    className="ws-runtime-remove-node"
                    aria-label={t('Remove offline Relay Node')}
                    title={t('Remove offline Relay Node')}
                    onClick={() => onRemoveNode(node)}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                )}
              </span>
              <span>{location}</span>
              <span className="ws-runtime-environments">
                {node.runtimes.map((runtime) => (
                  <span className="ws-runtime-environment" key={runtime.id}>
                    <strong>{t(runtimeProviderName(runtime.provider))}</strong>
                    <i />
                    <small>{runtime.version || t('Version unavailable')}</small>
                    <button
                      type="button"
                      aria-label={t('Disconnect Runtime from workspace')}
                      title={t('Disconnect Runtime from workspace')}
                      onClick={() => {
                        void onDisconnect(runtime.id).catch((error) => {
                          onNotice(
                            error instanceof Error
                              ? error.message
                              : t('Could not disconnect Runtime.'),
                          );
                        });
                      }}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </span>
              <span>
                {node.active} / {node.capacity}
              </span>
              <RuntimeCapacityStepper node={node} onCapacity={onCapacity} />
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={<Server />}
          title={t('No Runtime instances')}
          text={
            relayError ||
            t('Start Relay Server and connect at least one Relay Node.')
          }
        />
      )}
      <p className="ws-system-note">
        <Bot />
        {relayConnected ? t('Relay connected') : t('Relay not connected')}.{' '}
        {t(
          'Agents define reusable behavior; Runtimes are execution processes on local or remote machines.',
        )}
      </p>
    </div>
  );
}

function SystemSettingsView({
  agents,
  projects,
  runtimes,
  settings,
  onSettings,
  onNotice,
}: {
  agents: AgentItem[];
  projects: ProjectRecord[];
  runtimes: Array<RuntimeChoice & { nodeId: string }>;
  settings: WorkspaceSettingsRecord | null;
  onSettings: (settings: WorkspaceSettingsRecord) => void;
  onNotice: (message: string) => void;
}) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const [apiKeys, setAPIKeys] = useState<WorkspaceAPIKeyRecord[]>([]);
  const [apiKeysLoading, setAPIKeysLoading] = useState(true);
  const [apiKeyDialog, setAPIKeyDialog] = useState(false);
  const [apiKeyName, setAPIKeyName] = useState('');
  const [generatedToken, setGeneratedToken] = useState('');
  const [creatingAPIKey, setCreatingAPIKey] = useState(false);
  const [revokingAPIKey, setRevokingAPIKey] =
    useState<WorkspaceAPIKeyRecord | null>(null);
  const [apiKeyActionPending, setAPIKeyActionPending] = useState(false);
  const [integrations, setIntegrations] = useState<
    WorkspaceIntegrationRecord[]
  >([]);
  const [integrationsLoading, setIntegrationsLoading] = useState(true);
  const [integrationDialog, setIntegrationDialog] = useState(false);
  const [editingIntegration, setEditingIntegration] =
    useState<WorkspaceIntegrationRecord | null>(null);
  const [integrationName, setIntegrationName] = useState('Feishu bot');
  const [integrationAppID, setIntegrationAppID] = useState('');
  const [integrationAuthMethod, setIntegrationAuthMethod] =
    useState<FeishuAuthMethod>('app_secret');
  const [integrationSecret, setIntegrationSecret] = useState('');
  const [integrationAgentID, setIntegrationAgentID] = useState('');
  const [integrationProjectID, setIntegrationProjectID] = useState('');
  const [integrationDefaultModel, setIntegrationDefaultModel] = useState('');
  const [integrationExecutionMode, setIntegrationExecutionMode] = useState<
    'fixed' | 'pool'
  >('fixed');
  const [integrationAllowedRuntimes, setIntegrationAllowedRuntimes] = useState<
    string[]
  >([]);
  const [integrationPreloadRepos, setIntegrationPreloadRepos] = useState<
    Array<{ repo: string; branch?: string; subdir?: string }>
  >([]);
  const [integrationEnabled, setIntegrationEnabled] = useState(true);
  const [integrationStreamReplies, setIntegrationStreamReplies] =
    useState(false);
  const [integrationSaving, setIntegrationSaving] = useState(false);
  const [poolNodeHMACSecret, setPoolNodeHMACSecret] = useState('');
  const [deletingIntegration, setDeletingIntegration] =
    useState<WorkspaceIntegrationRecord | null>(null);
  const integrationUsesSecret = integrationAuthMethod === 'app_secret';
  const hasSavedIntegrationSecret =
    editingIntegration?.secretConfigured &&
    editingIntegration.appId.toLowerCase() ===
      integrationAppID.trim().toLowerCase();
  const selected = agents.find((agent) => agent.id === settings?.systemAgentId);
  const selectedIntegrationAgent = agents.find(
    (agent) => agent.id === integrationAgentID,
  );
  const selectedIntegrationProject = projects.find(
    (project) => project.id === integrationProjectID,
  );
  const compatibleRuntimes = runtimes.filter(
    (runtime) => runtime.provider === selectedIntegrationAgent?.runtimeProvider,
  );
  const fixedIntegrationRuntime = compatibleRuntimes.find(
    (runtime) =>
      (!selectedIntegrationAgent?.runtimeId ||
        runtime.runtimeId === selectedIntegrationAgent.runtimeId) &&
      (selectedIntegrationProject?.workspaceKind !== 'local' ||
        (selectedIntegrationProject.nodeId
          ? runtime.nodeId === selectedIntegrationProject.nodeId
          : runtime.runtimeId === selectedIntegrationProject.runtimeId)),
  );
  const modelRuntimes =
    integrationExecutionMode === 'pool'
      ? integrationAllowedRuntimes.map((id) =>
          compatibleRuntimes.find((runtime) => runtime.runtimeId === id),
        )
      : [fixedIntegrationRuntime];
  const modelLists = modelRuntimes.map((runtime) =>
    new Set(
      runtime
        ? [
            ...runtime.models,
            runtime.defaultModel,
            ...(runtime.modelCatalog || []).map((model) => model.id),
          ].filter(Boolean)
        : [],
    ),
  );
  const integrationModels = [...(modelLists[0] || [])]
    .filter((model) => modelLists.every((list) => list.has(model)))
    .sort((a, b) => a.localeCompare(b));
  const interfaceLanguage = settings?.interfaceLanguage || 'auto';
  const aiOutputLanguage = settings?.aiOutputLanguage || 'auto';

  useEffect(() => {
    let active = true;
    steer
      .apiKeys()
      .then((keys) => active && setAPIKeys(keys))
      .catch((error: unknown) => {
        if (active)
          onNotice(
            error instanceof Error ? error.message : 'Could not load API keys.',
          );
      })
      .finally(() => active && setAPIKeysLoading(false));
    return () => {
      active = false;
    };
  }, [onNotice, settings?.workspaceId]);

  useEffect(() => {
    if (
      !integrationDialog ||
      integrationExecutionMode !== 'pool' ||
      poolNodeHMACSecret
    ) {
      return;
    }
    let active = true;
    steer
      .poolNodeConfig()
      .then((cfg) => {
        if (active && cfg.hmacSecret) {
          setPoolNodeHMACSecret(cfg.hmacSecret);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [integrationDialog, integrationExecutionMode, poolNodeHMACSecret]);

  const loadIntegrations = useCallback(() => {
    steer
      .integrations()
      .then(setIntegrations)
      .catch((error: unknown) =>
        onNotice(
          error instanceof Error
            ? error.message
            : 'Could not load integrations.',
        ),
      )
      .finally(() => setIntegrationsLoading(false));
  }, [onNotice]);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations, settings?.workspaceId]);

  useEffect(() => {
    const timer = window.setInterval(loadIntegrations, 10000);
    return () => window.clearInterval(timer);
  }, [loadIntegrations]);

  const openIntegrationDialog = (item?: WorkspaceIntegrationRecord) => {
    setEditingIntegration(item || null);
    setIntegrationName(item?.name || 'Feishu bot');
    setIntegrationAppID(item?.appId || '');
    setIntegrationAuthMethod(item?.authMethod || 'app_secret');
    setIntegrationSecret('');
    setIntegrationAgentID(item?.agentId || agents[0]?.id || '');
    setIntegrationProjectID(item?.projectId || '');
    setIntegrationDefaultModel(item?.defaultModel || '');
    setIntegrationExecutionMode(item?.executionMode || 'fixed');
    setIntegrationAllowedRuntimes(item?.allowedRuntimeIds || []);
    setIntegrationPreloadRepos(item?.preloadRepos || []);
    setIntegrationEnabled(item?.enabled ?? true);
    setIntegrationStreamReplies(item?.streamReplies ?? false);
    setIntegrationDialog(true);
  };

  const saveIntegration = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (integrationSaving) return;
    setIntegrationSaving(true);
    try {
      const input = {
        name: integrationName.trim(),
        appId: integrationAppID.trim(),
        authMethod: integrationAuthMethod,
        ...(integrationUsesSecret && integrationSecret.trim()
          ? { appSecret: integrationSecret.trim() }
          : {}),
        agentId: integrationAgentID,
        defaultModel: integrationDefaultModel,
        projectId:
          integrationExecutionMode === 'pool'
            ? null
            : integrationProjectID || null,
        executionMode: integrationExecutionMode,
        allowedRuntimeIds:
          integrationExecutionMode === 'pool' ? integrationAllowedRuntimes : [],
        preloadRepos:
          integrationExecutionMode === 'pool'
            ? integrationPreloadRepos
                .map((r) => ({
                  repo: r.repo.trim(),
                  branch: (r.branch || '').trim(),
                  subdir: (r.subdir || '').trim(),
                }))
                .filter((r) => r.repo !== '')
            : [],
        enabled: integrationEnabled,
        streamReplies: integrationStreamReplies,
      };
      const saved = editingIntegration
        ? await steer.updateIntegration(editingIntegration.id, input)
        : await steer.createFeishuIntegration(input);
      setIntegrations((current) =>
        editingIntegration
          ? current.map((item) => (item.id === saved.id ? saved : item))
          : [...current, saved],
      );
      setIntegrationDialog(false);
      onNotice(t('Feishu integration saved.'));
      window.setTimeout(loadIntegrations, 1500);
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : 'Could not save integration.',
      );
    } finally {
      setIntegrationSaving(false);
    }
  };

  const removeIntegration = async () => {
    if (!deletingIntegration || integrationSaving) return;
    setIntegrationSaving(true);
    try {
      await steer.deleteIntegration(deletingIntegration.id);
      setIntegrations((current) =>
        current.filter((item) => item.id !== deletingIntegration.id),
      );
      setDeletingIntegration(null);
      onNotice(t('Feishu integration deleted.'));
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : 'Could not delete integration.',
      );
    } finally {
      setIntegrationSaving(false);
    }
  };

  const setIntegrationActive = async (
    item: WorkspaceIntegrationRecord,
    enabled: boolean,
  ) => {
    try {
      const saved = await steer.updateIntegration(item.id, {
        name: item.name,
        appId: item.appId,
        authMethod: item.authMethod,
        agentId: item.agentId,
        projectId: item.projectId,
        executionMode: item.executionMode || 'fixed',
        allowedRuntimeIds: item.allowedRuntimeIds || [],
        preloadRepos: item.preloadRepos || [],
        streamReplies: item.streamReplies,
        enabled,
      });
      setIntegrations((current) =>
        current.map((candidate) =>
          candidate.id === saved.id ? saved : candidate,
        ),
      );
      if (enabled) window.setTimeout(loadIntegrations, 1500);
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : 'Could not update integration.',
      );
    }
  };

  const createAPIKey = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = apiKeyName.trim();
    if (!name || creatingAPIKey) return;
    setCreatingAPIKey(true);
    try {
      const created = await steer.createAPIKey(name);
      setAPIKeys((current) => [created.apiKey, ...current]);
      setGeneratedToken(created.token);
      onNotice(t('API key generated.'));
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : 'Could not generate API key.',
      );
    } finally {
      setCreatingAPIKey(false);
    }
  };

  const revokeAPIKey = async () => {
    if (!revokingAPIKey || apiKeyActionPending) return;
    setAPIKeyActionPending(true);
    try {
      const revoked = await steer.revokeAPIKey(revokingAPIKey.id);
      setAPIKeys((current) =>
        current.map((key) => (key.id === revoked.id ? revoked : key)),
      );
      setRevokingAPIKey(null);
      onNotice(t('API key revoked.'));
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : 'Could not revoke API key.',
      );
    } finally {
      setAPIKeyActionPending(false);
    }
  };

  const openAPIKeyDialog = () => {
    setAPIKeyName('');
    setGeneratedToken('');
    setAPIKeyDialog(true);
  };

  const update = async (next: {
    systemAgentId?: string | null;
    interfaceLanguage?: WorkspaceSettingsRecord['interfaceLanguage'];
    aiOutputLanguage?: WorkspaceSettingsRecord['aiOutputLanguage'];
  }) => {
    if (saving) return;
    setSaving(true);
    try {
      const saved = await steer.updateSystemSettings({
        systemAgentId:
          next.systemAgentId === undefined
            ? settings?.systemAgentId || null
            : next.systemAgentId,
        interfaceLanguage: next.interfaceLanguage || interfaceLanguage,
        aiOutputLanguage: next.aiOutputLanguage || aiOutputLanguage,
      });
      onSettings(saved);
      if (next.interfaceLanguage) setInterfaceLanguage(saved.interfaceLanguage);
      onNotice(t('Settings updated.'));
    } catch (error) {
      if (next.interfaceLanguage)
        setInterfaceLanguage(settings?.interfaceLanguage || 'auto');
      onNotice(
        error instanceof Error ? error.message : 'Could not update settings.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="ws-page ws-settings-page">
        <PageIntro
          eyebrow={t('System').toUpperCase()}
          title={t('Settings')}
          description={t('Manage how Steer works across this workspace.')}
          action={null}
        />
        <section className="ws-settings-group">
          <div className="ws-settings-heading">
            <h2>{t('General')}</h2>
            <p>{t('Basic preferences for Steer.')}</p>
          </div>
          <div className="ws-settings-list">
            <div className="ws-settings-row">
              <div className="ws-settings-copy">
                <label htmlFor="interface-language-select">
                  {t('Interface language')}
                </label>
                <p>{t('Language used throughout the Steer interface.')}</p>
              </div>
              <Select
                value={interfaceLanguage}
                onValueChange={(value) => {
                  const language = String(
                    value,
                  ) as WorkspaceSettingsRecord['interfaceLanguage'];
                  setInterfaceLanguage(language);
                  void update({ interfaceLanguage: language });
                }}
                disabled={saving}
              >
                <SelectTrigger
                  id="interface-language-select"
                  className="ws-settings-select"
                  aria-label={t('Interface language')}
                >
                  <span>
                    {interfaceLanguage === 'zh-CN'
                      ? t('Simplified Chinese')
                      : interfaceLanguage === 'en'
                        ? t('English')
                        : t('System default')}
                  </span>
                </SelectTrigger>
                <SelectContent className="ws-select-popup">
                  <SelectItem value="auto">{t('System default')}</SelectItem>
                  <SelectItem value="zh-CN">
                    {t('Simplified Chinese')}
                  </SelectItem>
                  <SelectItem value="en">{t('English')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="ws-settings-row">
              <div className="ws-settings-copy">
                <label htmlFor="ai-output-language-select">
                  {t('AI output language')}
                </label>
                <p>
                  {t(
                    'Language used by the System Agent for generated summaries.',
                  )}
                </p>
              </div>
              <Select
                value={aiOutputLanguage}
                onValueChange={(value) =>
                  void update({
                    aiOutputLanguage: String(
                      value,
                    ) as WorkspaceSettingsRecord['aiOutputLanguage'],
                  })
                }
                disabled={saving}
              >
                <SelectTrigger
                  id="ai-output-language-select"
                  className="ws-settings-select"
                  aria-label={t('AI output language')}
                >
                  <span>
                    {aiOutputLanguage === 'zh-CN'
                      ? t('Simplified Chinese')
                      : aiOutputLanguage === 'en'
                        ? t('English')
                        : t('System default')}
                  </span>
                </SelectTrigger>
                <SelectContent className="ws-select-popup">
                  <SelectItem value="auto">{t('System default')}</SelectItem>
                  <SelectItem value="zh-CN">
                    {t('Simplified Chinese')}
                  </SelectItem>
                  <SelectItem value="en">{t('English')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>
        <section className="ws-settings-group">
          <div className="ws-settings-heading">
            <h2>{t('AI & automation')}</h2>
            <p>{t('Choose how Steer handles workspace AI tasks.')}</p>
          </div>
          <div className="ws-settings-list">
            <div className="ws-settings-row">
              <div className="ws-settings-copy">
                <label htmlFor="system-agent-select">{t('System Agent')}</label>
                <p>
                  {t('Used for work log summaries and future AI features.')}
                </p>
              </div>
              <Select
                value={settings?.systemAgentId || 'none'}
                onValueChange={(value) =>
                  void update({
                    systemAgentId:
                      String(value) === 'none' ? null : String(value),
                  })
                }
                disabled={saving || agents.length === 0}
              >
                <SelectTrigger
                  id="system-agent-select"
                  className="ws-settings-select"
                  aria-label={t('System Agent')}
                >
                  <span>
                    {selected?.name ||
                      (agents.length
                        ? t('Not configured')
                        : t('No agents available'))}
                  </span>
                </SelectTrigger>
                <SelectContent className="ws-select-popup">
                  <SelectItem value="none">{t('Not configured')}</SelectItem>
                  {agents.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>
        <section className="ws-settings-group">
          <div className="ws-settings-heading ws-settings-heading-action">
            <div>
              <h2>{t('Integrations')}</h2>
              <p>{t('Connect this workspace to messaging platforms.')}</p>
            </div>
            <Button
              onClick={() => openIntegrationDialog()}
              disabled={agents.length === 0}
            >
              <Bot aria-hidden="true" />
              {t('Connect Feishu')}
            </Button>
          </div>
          <div className="ws-settings-list ws-integration-list">
            {integrationsLoading ? (
              <div className="ws-api-key-empty">
                {t('Loading integrations…')}
              </div>
            ) : integrations.length === 0 ? (
              <div className="ws-api-key-empty">
                <Bot aria-hidden="true" />
                <span>{t('No integrations yet.')}</span>
              </div>
            ) : (
              integrations.map((item) => {
                const boundAgent = agents.find(
                  (agent) => agent.id === item.agentId,
                );
                return (
                  <div
                    className="ws-settings-row ws-integration-row"
                    key={item.id}
                  >
                    <div className="ws-api-key-identity">
                      <span className="ws-api-key-icon">
                        <Bot aria-hidden="true" />
                      </span>
                      <div className="ws-settings-copy">
                        <strong>{item.name}</strong>
                        <p>
                          {boundAgent?.name || t('Unknown Agent')}
                          <span aria-hidden="true"> · </span>
                          <span
                            className={`ws-integration-status is-${item.status}`}
                          >
                            {t(
                              item.status === 'connected'
                                ? 'Connected'
                                : item.status === 'connecting'
                                  ? 'Connecting…'
                                  : item.status === 'disabled'
                                    ? 'Disabled'
                                    : 'Needs attention',
                            )}
                          </span>
                        </p>
                        {item.lastError && (
                          <p className="ws-integration-error">
                            {item.lastError}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="ws-integration-actions">
                      {item.enabled && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={t('Reconnect')}
                          title={t('Reconnect')}
                          onClick={() => {
                            void steer
                              .reconnectIntegration(item.id)
                              .then(() => {
                                onNotice(t('Reconnecting Feishu…'));
                                window.setTimeout(loadIntegrations, 1500);
                              })
                              .catch((error: unknown) =>
                                onNotice(
                                  error instanceof Error
                                    ? error.message
                                    : 'Could not reconnect integration.',
                                ),
                              );
                          }}
                        >
                          <RefreshCw aria-hidden="true" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('Edit')}
                        title={t('Edit')}
                        onClick={() => openIntegrationDialog(item)}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void setIntegrationActive(item, !item.enabled)
                        }
                      >
                        {item.enabled ? t('Disable') : t('Enable')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('Delete')}
                        title={t('Delete')}
                        onClick={() => setDeletingIntegration(item)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
        <section className="ws-settings-group">
          <div className="ws-settings-heading ws-settings-heading-action">
            <div>
              <h2>{t('API access')}</h2>
              <p>{t('Use API keys to submit Agent tasks from other tools.')}</p>
            </div>
            <Button onClick={openAPIKeyDialog}>
              <KeyRound aria-hidden="true" />
              {t('Generate API key')}
            </Button>
          </div>
          <div className="ws-settings-list ws-api-key-list">
            {apiKeysLoading ? (
              <div className="ws-api-key-empty">{t('Loading API keys…')}</div>
            ) : apiKeys.length === 0 ? (
              <div className="ws-api-key-empty">
                <KeyRound aria-hidden="true" />
                <span>{t('No API keys yet.')}</span>
              </div>
            ) : (
              apiKeys.map((key) => (
                <div
                  className={`ws-settings-row ws-api-key-row${key.revokedAt ? ' is-revoked' : ''}`}
                  key={key.id}
                >
                  <div className="ws-api-key-identity">
                    <span className="ws-api-key-icon">
                      <KeyRound aria-hidden="true" />
                    </span>
                    <div className="ws-settings-copy">
                      <strong>{key.name}</strong>
                      <p>
                        <code>{key.prefix}…</code>
                        <span aria-hidden="true"> · </span>
                        {key.revokedAt
                          ? t('Revoked')
                          : key.lastUsedAt
                            ? `${t('Last used')} ${formatDate(key.lastUsedAt)}`
                            : t('Never used')}
                      </p>
                    </div>
                  </div>
                  {!key.revokedAt && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="ws-api-key-revoke"
                      aria-label={`${t('Revoke')} ${key.name}`}
                      title={t('Revoke')}
                      onClick={() => setRevokingAPIKey(key)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
      <Dialog
        open={integrationDialog}
        onOpenChange={(open) => {
          setIntegrationDialog(open);
          if (!open) setEditingIntegration(null);
        }}
      >
        <DialogContent
          className="ws-workspace-dialog ws-integration-dialog"
          style={{
            maxHeight: '85vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <DialogTitle>
            {editingIntegration
              ? t('Edit Feishu integration')
              : t('Connect Feishu')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Connect a Feishu app bot to an Agent and choose an optional default Project.',
            )}
          </DialogDescription>
          <form
            onSubmit={(event) => void saveIntegration(event)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minHeight: 0,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                paddingRight: '4px',
              }}
            >
            <section className="ws-integration-panel">
              <div className="ws-integration-section-heading">
                <div>
                  <strong>{t('Bot configuration')}</strong>
                  <span>
                    {t(
                      'Enter the App ID and select the authentication method enabled for this Feishu app.',
                    )}
                  </span>
                </div>
              </div>
              <div className="ws-integration-fields">
                <label
                  className="ws-integration-name-field"
                  aria-label={t('Integration name')}
                >
                  <span className="ws-integration-field-label">
                    <span>{t('Integration name')}</span>
                    <small>{t('Shown only in Steer')}</small>
                  </span>
                  <input
                    required
                    maxLength={80}
                    value={integrationName}
                    onChange={(event) => setIntegrationName(event.target.value)}
                    placeholder={t('e.g. Engineering assistant')}
                  />
                </label>
                <label>
                  {t('Feishu App ID')}
                  <input
                    required
                    value={integrationAppID}
                    onChange={(event) =>
                      setIntegrationAppID(event.target.value)
                    }
                    placeholder="cli_…"
                    autoComplete="off"
                  />
                </label>
                <label>
                  {t('Feishu authentication method')}
                  <Select
                    value={integrationAuthMethod}
                    onValueChange={(method) => {
                      if (
                        method === 'app_secret' || method === 'client_assertion'
                      ) {
                        setIntegrationAuthMethod(method);
                        setIntegrationSecret('');
                      }
                    }}
                  >
                    <SelectTrigger
                      className="ws-integration-select"
                      aria-label={t('Feishu authentication method')}
                    >
                      <span>
                        {t(
                          integrationUsesSecret
                            ? 'App Secret'
                            : 'Client Assertion (keyless)',
                        )}
                      </span>
                    </SelectTrigger>
                    <SelectContent className="ws-select-popup">
                      <SelectItem value="app_secret">{t('App Secret')}</SelectItem>
                      <SelectItem value="client_assertion">
                        {t('Client Assertion (keyless)')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                {integrationUsesSecret && (
                  <label aria-label={t('Feishu App Secret')}>
                    <span className="ws-integration-field-label">
                      <span>{t('Feishu App Secret')}</span>
                      {hasSavedIntegrationSecret && (
                        <small className="is-configured">{t('Configured')}</small>
                      )}
                    </span>
                    <input
                      required={!hasSavedIntegrationSecret}
                      type="password"
                      value={integrationSecret}
                      onChange={(event) =>
                        setIntegrationSecret(event.target.value)
                      }
                      placeholder={
                        hasSavedIntegrationSecret ? '************' : ''
                      }
                      title={
                        hasSavedIntegrationSecret
                          ? t('Leave blank to keep the current secret')
                          : undefined
                      }
                      autoComplete="new-password"
                    />
                  </label>
                )}
                {!integrationUsesSecret && (
                  <p className="ws-integration-project-note">
                    {t(
                      'Keyless authentication uses the Steer server’s TSP identity. The App ID must be registered against that identity.',
                    )}
                  </p>
                )}
              </div>
            </section>
            <section className="ws-integration-panel">
              <div className="ws-integration-section-heading">
                <div>
                  <strong>{t('Task routing')}</strong>
                  <span>
                    {t(
                      'Chat Project bindings take priority over the default Project.',
                    )}
                  </span>
                </div>
              </div>
              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  marginBottom: '12px',
                }}
              >
                <button
                  type="button"
                  onClick={() => setIntegrationExecutionMode('fixed')}
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border:
                      integrationExecutionMode === 'fixed'
                        ? '1px solid var(--accent, #2563eb)'
                        : '1px solid var(--border, #d4d4d8)',
                    background:
                      integrationExecutionMode === 'fixed'
                        ? 'rgba(37, 99, 235, 0.08)'
                        : 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <strong style={{ display: 'block', fontSize: '13px' }}>
                    {t('Single machine (fixed)')}
                  </strong>
                  <small style={{ opacity: 0.75 }}>
                    {t('Bind to Agent runtime & local/Git Project')}
                  </small>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIntegrationExecutionMode('pool');
                    setIntegrationProjectID('');
                  }}
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border:
                      integrationExecutionMode === 'pool'
                        ? '1px solid var(--accent, #2563eb)'
                        : '1px solid var(--border, #d4d4d8)',
                    background:
                      integrationExecutionMode === 'pool'
                        ? 'rgba(37, 99, 235, 0.08)'
                        : 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <strong style={{ display: 'block', fontSize: '13px' }}>
                    {t('Multi-machine pool')}
                  </strong>
                  <small style={{ opacity: 0.75 }}>
                    {t('Hash by sender open_id + preload Git repos')}
                  </small>
                </button>
              </div>
              <div className="ws-integration-fields">
                <label className="ws-integration-agent-field">
                  {integrationExecutionMode === 'pool'
                    ? t('Agent (role template)')
                    : t('Agent')}
                  <Select
                    value={integrationAgentID}
                    onValueChange={(value) =>
                      setIntegrationAgentID(String(value))
                    }
                  >
                    <SelectTrigger className="ws-integration-select">
                      <span>
                        {selectedIntegrationAgent?.name || t('Select Agent')}
                      </span>
                    </SelectTrigger>
                    <SelectContent className="ws-select-popup">
                      {agents.map((agent) => (
                        <SelectItem key={agent.id} value={agent.id}>
                          {agent.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label>
                  {t('Bot default model')}
                  <Select
                    value={integrationDefaultModel || '__agent_default__'}
                    onValueChange={(value) =>
                      setIntegrationDefaultModel(
                        value === '__agent_default__' ? '' : String(value || ''),
                      )
                    }
                  >
                    <SelectTrigger
                      className="ws-integration-select"
                      aria-label={t('Bot default model')}
                      aria-describedby="ws-integration-model-note"
                    >
                      <span>
                        {integrationDefaultModel
                          ? integrationModels.includes(integrationDefaultModel)
                            ? integrationDefaultModel
                            : t('{model} (unavailable)', {
                                model: integrationDefaultModel,
                              })
                          : t('Follow Agent default')}
                      </span>
                    </SelectTrigger>
                    <SelectContent className="ws-select-popup">
                      <SelectItem value="__agent_default__">
                        {t('Follow Agent default')}
                      </SelectItem>
                      {integrationModels.map((model) => (
                        <SelectItem key={model} value={model}>
                          {model}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                {integrationExecutionMode === 'fixed' ? (
                  <label>
                    {t('Default Project')}
                    <Select
                      value={integrationProjectID || '__none__'}
                      onValueChange={(value) =>
                        setIntegrationProjectID(
                          value === '__none__' ? '' : String(value),
                        )
                      }
                    >
                      <SelectTrigger className="ws-integration-select">
                        <span>
                          {selectedIntegrationProject?.name ||
                            t('No default Project')}
                        </span>
                      </SelectTrigger>
                      <SelectContent className="ws-select-popup">
                        <SelectItem value="__none__">
                          {t('No default Project')}
                        </SelectItem>
                        {projects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {project.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                ) : null}
              </div>
              <div className="ws-integration-section-heading">
                <div id="ws-integration-model-note">
                  <span>
                    {t(
                      'Feishu /model overrides this setting for the current chat or topic.',
                    )}
                  </span>
                  {integrationExecutionMode === 'pool' && (
                    <span>
                      {t(
                        'Only models supported by every selected Pool Runtime are listed.',
                      )}
                    </span>
                  )}
                </div>
              </div>
              {integrationExecutionMode === 'fixed' ? (
                <div className="ws-integration-project-note">
                  <p>
                    {t(
                      'Private and group chats use the default Project unless separately bound.',
                    )}
                  </p>
                  <div>
                    <span>
                      <code>/projects</code>
                      {t('List available Projects')}
                    </span>
                    <span>
                      <code>/project &lt;{t('Project name')}&gt;</code>
                      {t('Bind this chat or thread')}
                    </span>
                  </div>
                </div>
              ) : null}
            </section>
            {integrationExecutionMode === 'pool' && selectedIntegrationAgent ? (
              <section className="ws-integration-panel">
                <div className="ws-integration-section-heading">
                  <div>
                    <strong>{t('Execution machine pool')}</strong>
                    <span>
                      {t(
                        'Select machines for this bot. New Feishu sessions hash by sender open_id and overflow automatically when full.',
                      )}
                    </span>
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    marginTop: '6px',
                  }}
                >
                  {runtimes
                    .filter(
                      (rt) =>
                        rt.provider ===
                        selectedIntegrationAgent.runtimeProvider,
                    )
                    .map((rt) => {
                      const checked = integrationAllowedRuntimes.includes(
                        rt.runtimeId,
                      );
                      return (
                        <label
                          key={rt.runtimeId}
                          aria-label={rt.label}
                          style={{
                            display: 'flex',
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '8px 12px',
                            borderRadius: '8px',
                            border: checked
                              ? '1px solid var(--accent, #2563eb)'
                              : '1px solid var(--border, #e4e4e7)',
                            background: checked
                              ? 'rgba(37, 99, 235, 0.06)'
                              : 'transparent',
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            style={{
                              width: '16px',
                              height: '16px',
                              margin: 0,
                              flexShrink: 0,
                              cursor: 'pointer',
                            }}
                            onChange={(event) => {
                              setIntegrationAllowedRuntimes((prev) =>
                                event.target.checked
                                  ? [...prev, rt.runtimeId]
                                  : prev.filter((id) => id !== rt.runtimeId),
                              );
                            }}
                          />
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'row',
                              alignItems: 'baseline',
                              justifyContent: 'space-between',
                              gap: '12px',
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '8px',
                                minWidth: 0,
                              }}
                            >
                              <strong
                                style={{
                                  fontSize: '13px',
                                  fontWeight: 600,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {rt.label}
                              </strong>
                              {renderPoolStatusBadge(rt.nodeLabels, t)}
                            </span>
                            <small
                              style={{
                                fontSize: '12px',
                                opacity: 0.6,
                                fontFamily: 'monospace',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={rt.runtimeId}
                            >
                              {rt.runtimeId}
                            </small>
                          </div>
                        </label>
                      );
                    })}
                  {runtimes.filter(
                    (rt) =>
                      rt.provider === selectedIntegrationAgent.runtimeProvider,
                  ).length === 0 ? (
                    <small>
                      {t(
                        'No compatible Runtimes are currently assigned to this workspace.',
                      )}
                    </small>
                  ) : null}
                </div>
                <div
                  style={{
                    marginTop: '14px',
                    paddingTop: '12px',
                    borderTop: '1px solid var(--border, #e4e4e7)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '8px',
                    }}
                  >
                    <div>
                      <strong style={{ display: 'block', fontSize: '13px' }}>
                        {t('Preload Git repositories')}
                      </strong>
                      <small style={{ opacity: 0.75 }}>
                        {t(
                          'Auto-checked out via steer-proxy pool on container start and written to AGENTS.md.',
                        )}
                      </small>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setIntegrationPreloadRepos((prev) => [
                          ...prev,
                          { repo: '', branch: '', subdir: '' },
                        ])
                      }
                    >
                      {t('+ Add repo')}
                    </Button>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    {integrationPreloadRepos.map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1.4fr 1fr 1fr auto',
                          gap: '6px',
                          alignItems: 'center',
                        }}
                      >
                        <input
                          value={item.repo}
                          placeholder="code.byted.org/storage/bytestore"
                          onChange={(e) => {
                            const val = e.target.value;
                            setIntegrationPreloadRepos((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, repo: val } : row,
                              ),
                            );
                          }}
                        />
                        <input
                          value={item.branch || ''}
                          placeholder="dev-v2.3.1"
                          onChange={(e) => {
                            const val = e.target.value;
                            setIntegrationPreloadRepos((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, branch: val } : row,
                              ),
                            );
                          }}
                        />
                        <input
                          value={item.subdir || ''}
                          placeholder="subdir (optional)"
                          onChange={(e) => {
                            const val = e.target.value;
                            setIntegrationPreloadRepos((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, subdir: val } : row,
                              ),
                            );
                          }}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setIntegrationPreloadRepos((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                        >
                          ×
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
                <div
                  style={{
                    marginTop: '14px',
                    paddingTop: '12px',
                    borderTop: '1px solid var(--border, #e4e4e7)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '6px',
                    }}
                  >
                    <div>
                      <strong style={{ display: 'block', fontSize: '13px' }}>
                        {t('Pool node setup command')}
                      </strong>
                      <small style={{ opacity: 0.75 }}>
                        {t(
                          'Run on each pool machine to auto-install Docker, relay-node (with embedded sandbox proxy), and steer-task image.',
                        )}
                      </small>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!poolNodeHMACSecret}
                      onClick={() => {
                        const origin =
                          typeof window !== 'undefined'
                            ? window.location.origin
                            : '';
                        const base = `${origin}/api/v1/pool-node`;
                        const cmd = `curl -fsSL ${base}/install.sh | STEER_BUNDLE_URL="${base}" STEER_PROXY_HMAC_SECRET="${poolNodeHMACSecret}" bash -s -- --provider all`;
                        void navigator.clipboard.writeText(cmd);
                        onNotice(t('Copied pool node install command.'));
                      }}
                    >
                      {t('Copy command')}
                    </Button>
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      padding: '8px 10px',
                      borderRadius: '6px',
                      background: 'rgba(0, 0, 0, 0.04)',
                      fontSize: '11px',
                      lineHeight: 1.45,
                      overflowX: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-all',
                    }}
                  >
                    {`curl -fsSL ${
                      typeof window !== 'undefined'
                        ? window.location.origin
                        : ''
                    }/api/v1/pool-node/install.sh | STEER_BUNDLE_URL="${
                      typeof window !== 'undefined'
                        ? window.location.origin
                        : ''
                    }/api/v1/pool-node" STEER_PROXY_HMAC_SECRET="${
                      poolNodeHMACSecret || 'loading...'
                    }" bash -s -- --provider all`}
                  </pre>
                </div>
              </section>
            ) : null}
            <label
              className="ws-integration-enabled"
              aria-label={t('Stream replies')}
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: '10px',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={integrationStreamReplies}
                style={{
                  width: '16px',
                  height: '16px',
                  marginTop: '2px',
                  flexShrink: 0,
                  cursor: 'pointer',
                }}
                onChange={(event) =>
                  setIntegrationStreamReplies(event.target.checked)
                }
              />
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <strong>{t('Stream replies')}</strong>
                <small>
                  {t(
                    'Off by default. Send the complete reply when the task finishes.',
                  )}
                </small>
              </span>
            </label>
            <label
              className="ws-integration-enabled"
              aria-label={t('Enable after saving')}
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: '10px',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={integrationEnabled}
                style={{
                  width: '16px',
                  height: '16px',
                  marginTop: '2px',
                  flexShrink: 0,
                  cursor: 'pointer',
                }}
                onChange={(event) =>
                  setIntegrationEnabled(event.target.checked)
                }
              />
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <strong>{t('Enable after saving')}</strong>
                <small>
                  {t('Start the bot connection immediately after saving.')}
                </small>
              </span>
            </label>
            <details className="ws-integration-guide">
              <summary>
                <span>
                  <strong>{t('Required Feishu setup')}</strong>
                  <small>
                    {t('View the three required configuration steps.')}
                  </small>
                </span>
                <ChevronDown aria-hidden="true" />
              </summary>
              <ol>
                <li>
                  {t('Enable Bot capability in the Feishu developer console.')}
                </li>
                <li>
                  {t(
                    'Grant private-message, group mention, send-as-bot, and message read permissions.',
                  )}
                </li>
                <li>
                  {t(
                    'Subscribe to im.message.receive_v1 using long connection mode, then publish the app.',
                  )}
                </li>
              </ol>
            </details>
            </div>
            <div
              className="ws-form-actions"
              style={{
                flexShrink: 0,
                paddingTop: '12px',
                marginTop: '8px',
                borderTop: '1px solid var(--border, #e4e4e7)',
              }}
            >
              <button type="button" onClick={() => setIntegrationDialog(false)}>
                {t('Cancel')}
              </button>
              <button
                type="submit"
                disabled={
                  integrationSaving ||
                  !integrationName.trim() ||
                  !integrationAppID.trim() ||
                  !integrationAgentID ||
                  (integrationUsesSecret &&
                    !hasSavedIntegrationSecret &&
                    !integrationSecret.trim())
                }
              >
                {integrationSaving ? t('Saving…') : t('Save')}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(deletingIntegration)}
        onOpenChange={(open) => !open && setDeletingIntegration(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('Delete Feishu integration?')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'The bot will disconnect immediately. Existing Steer conversations will be kept.',
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={integrationSaving}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={integrationSaving}
              onClick={(event) => {
                event.preventDefault();
                void removeIntegration();
              }}
            >
              {integrationSaving ? t('Deleting…') : t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={apiKeyDialog}
        onOpenChange={(open) => {
          setAPIKeyDialog(open);
          if (!open) {
            setAPIKeyName('');
            setGeneratedToken('');
          }
        }}
      >
        <DialogContent className="ws-workspace-dialog ws-api-key-dialog">
          <DialogTitle>
            {generatedToken ? t('API key ready') : t('Generate API key')}
          </DialogTitle>
          <DialogDescription>
            {generatedToken
              ? t('Copy this key now. You will not be able to see it again.')
              : t(
                  'This key can submit, read, and cancel tasks in this workspace.',
                )}
          </DialogDescription>
          {generatedToken ? (
            <div className="ws-api-key-token-panel">
              <code>{generatedToken}</code>
              <Button
                onClick={() => {
                  void navigator.clipboard.writeText(generatedToken);
                  onNotice(t('API key copied.'));
                }}
              >
                <Copy aria-hidden="true" />
                {t('Copy API key')}
              </Button>
            </div>
          ) : (
            <form onSubmit={(event) => void createAPIKey(event)}>
              <label>
                {t('Name')}
                <input
                  maxLength={80}
                  value={apiKeyName}
                  onChange={(event) => setAPIKeyName(event.target.value)}
                  placeholder={t('For example: Local automation')}
                />
              </label>
              <p className="ws-field-note">
                {t('Permissions: read, submit, and cancel Agent tasks.')}
              </p>
              <div className="ws-form-actions">
                <button type="button" onClick={() => setAPIKeyDialog(false)}>
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!apiKeyName.trim() || creatingAPIKey}
                >
                  {creatingAPIKey ? t('Generating…') : t('Generate')}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(revokingAPIKey)}
        onOpenChange={(open) => !open && setRevokingAPIKey(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Revoke API key?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'Any integration using this key will immediately lose access.',
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={apiKeyActionPending}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={apiKeyActionPending}
              onClick={(event) => {
                event.preventDefault();
                void revokeAPIKey();
              }}
            >
              {apiKeyActionPending ? t('Revoking…') : t('Revoke')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ProjectDialog({
  open,
  creating,
  error,
  nodes,
  project,
  defaultRuntimeId,
  onOpen,
  onSubmit,
}: {
  open: boolean;
  creating: boolean;
  error: string;
  nodes: RelayNode[];
  project: ProjectRecord | null;
  defaultRuntimeId: string;
  onOpen: (open: boolean) => void;
  onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}) {
  const [projectType, setProjectType] = useState<'local' | 'git'>(
    project?.workspaceKind === 'git' ? 'git' : 'local',
  );
  const [projectRuntimeId, setProjectRuntimeId] = useState(
    project?.nodeId ||
      nodes.find((node) =>
        node.runtimes?.some(
          (runtime) => runtime.id === (project?.runtimeId || defaultRuntimeId),
        ),
      )?.id ||
      nodes[0]?.id ||
      '',
  );
  const selectedNode = nodes.find((node) => node.id === projectRuntimeId);
  const projectRuntimeLabel = selectedNode?.labels?.name || selectedNode?.id;
  return (
    <Dialog open={open} onOpenChange={(value) => !creating && onOpen(value)}>
      <DialogContent className="ws-agent-dialog ws-project-dialog">
        <DialogTitle>{project ? 'Edit Project' : 'Add Project'}</DialogTitle>
        <DialogDescription>
          {project
            ? 'Update the Project name or execution location.'
            : 'Use a directory on one machine, or let Relay prepare an isolated Git worktree for each conversation.'}
        </DialogDescription>
        <form
          key={`${project?.id || 'new'}:${project?.updatedAt || ''}`}
          onSubmit={onSubmit}
        >
          <input type="hidden" name="projectType" value={projectType} />
          <div
            className="ws-project-type"
            role="tablist"
            aria-label="Project source"
          >
            <button
              type="button"
              role="tab"
              aria-selected={projectType === 'local'}
              onClick={() => setProjectType('local')}
            >
              <Folder />
              <span>
                <strong>Existing directory</strong>
                <small>Work in place on one machine</small>
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={projectType === 'git'}
              onClick={() => setProjectType('git')}
            >
              <GitBranch />
              <span>
                <strong>Git repository</strong>
                <small>Managed, isolated worktree</small>
              </span>
            </button>
          </div>
          <label>
            Name
            <input
              name="name"
              defaultValue={project?.name || ''}
              autoComplete="off"
              placeholder="e.g. Relay"
              required
            />
          </label>
          {projectType === 'local' ? (
            <>
              <div className="ws-form-field">
                <span>Machine location</span>
                <Select
                  key={defaultRuntimeId}
                  name="nodeId"
                  value={projectRuntimeId}
                  onValueChange={(value) =>
                    setProjectRuntimeId(value == null ? '' : String(value))
                  }
                  required
                >
                  <SelectTrigger
                    className="ws-form-select"
                    aria-label="Machine location"
                  >
                    {projectRuntimeLabel || 'Select a machine'}
                  </SelectTrigger>
                  <SelectContent className="ws-select-popup">
                    {nodes.length ? (
                      nodes.map((node) => (
                        <SelectItem key={node.id} value={node.id}>
                          {node.labels?.name || node.id}
                        </SelectItem>
                      ))
                    ) : (
                      <SelectItem value="__unavailable" disabled>
                        No machine available
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <label>
                Directory path
                <input
                  name="path"
                  defaultValue={
                    project?.workspaceKind === 'local'
                      ? project.workspaceSource
                      : ''
                  }
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. /home/dev/projects/relay"
                  required
                />
              </label>
              <p className="ws-field-note">
                Runs modify this directory directly. Use any Runtime on this
                machine that is assigned to the workspace.
              </p>
            </>
          ) : (
            <>
              <label>
                Repository URL
                <input
                  name="repositoryUrl"
                  defaultValue={
                    project?.workspaceKind === 'git'
                      ? project.workspaceSource
                      : ''
                  }
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. git@github.com:acme/project.git"
                  required
                />
              </label>
              <label>
                Default branch or ref
                <input
                  name="ref"
                  autoComplete="off"
                  defaultValue={project?.workspaceRef || ''}
                  placeholder="HEAD"
                />
              </label>
              <label>
                Subdirectory <small>Optional</small>
                <input
                  name="subdir"
                  defaultValue={project?.workspaceSubdir || ''}
                  autoComplete="off"
                  placeholder="e.g. apps/web"
                />
              </label>
              <p className="ws-field-note ws-project-worktree-note">
                Relay keeps one Git mirror per Runtime and gives each
                conversation a reusable worktree. An Agent on the selected
                machine is required for the first version.
              </p>
            </>
          )}
          {error && (
            <p className="ws-form-error" role="alert">
              {error}
            </p>
          )}
          <div className="ws-form-actions">
            <button
              type="button"
              disabled={creating}
              onClick={() => onOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" disabled={creating}>
              {creating
                ? project
                  ? 'Saving…'
                  : 'Adding…'
                : project
                  ? 'Save changes'
                  : 'Add Project'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AgentDialog({
  open,
  creating,
  error,
  agent,
  runtime,
  model,
  choices,
  skills,
  selectedSkillIDs,
  selectedChoice,
  onOpen,
  onRuntime,
  onModel,
  onSubmit,
}: {
  open: boolean;
  creating: boolean;
  error: string;
  agent: AgentItem | null;
  runtime: string;
  model: string;
  choices: RuntimeChoice[];
  skills: SkillRecord[];
  selectedSkillIDs: string[];
  selectedChoice?: RuntimeChoice;
  onOpen: (open: boolean) => void;
  onRuntime: (value: string) => void;
  onModel: (value: string) => void;
  onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}) {
  const { t } = useI18n();
  const models = [
    'Runtime default',
    ...new Set([
      ...(model !== 'Runtime default' ? [model] : []),
      ...(selectedChoice?.defaultModel ? [selectedChoice.defaultModel] : []),
      ...(selectedChoice?.models || []),
    ]),
  ];
  return (
    <Dialog open={open} onOpenChange={(value) => !creating && onOpen(value)}>
      <DialogContent className="ws-agent-dialog">
        <DialogTitle>{agent ? t('Edit Agent') : t('Create Agent')}</DialogTitle>
        <DialogDescription>
          {agent
            ? 'Update this Agent’s behavior and execution Runtime.'
            : 'Define reusable behavior and choose where Relay may run it.'}
        </DialogDescription>
        <form onSubmit={onSubmit}>
          <label>
            Name
            <input
              name="name"
              defaultValue={agent?.name || ''}
              autoComplete="off"
              placeholder="e.g. Security Reviewer"
              required
            />
          </label>
          <label>
            Role
            <input
              name="role"
              defaultValue={agent?.role || ''}
              autoComplete="off"
              placeholder="What should this Agent handle?"
            />
          </label>
          <div className="ws-form-field">
            <span>Runtime</span>
            <Select
              value={runtime}
              onValueChange={(value) => onRuntime(value ?? '')}
            >
              <SelectTrigger
                className="ws-form-select"
                aria-label="Agent Runtime"
              >
                {selectedChoice?.label || 'No Runtime available'}
              </SelectTrigger>
              <SelectContent className="ws-select-popup">
                {choices.map((choice) => (
                  <SelectItem
                    key={choice.value}
                    value={choice.value}
                    disabled={choice.unavailable}
                  >
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="ws-form-field">
            <span>Model</span>
            <Select
              value={model}
              onValueChange={(value) => onModel(value ?? 'Runtime default')}
            >
              <SelectTrigger
                className="ws-form-select"
                aria-label="Agent model"
              >
                {model}
              </SelectTrigger>
              <SelectContent className="ws-select-popup">
                {models.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label>
            Instructions
            <textarea
              name="instructions"
              defaultValue={agent?.instructions || ''}
              placeholder="Role, constraints, and output preferences…"
            />
          </label>
          {!!skills.length && (
            <AgentSkillPicker
              skills={skills}
              initialSelectedIDs={selectedSkillIDs}
            />
          )}
          {error && (
            <p className="ws-form-error" role="alert">
              {error}
            </p>
          )}
          <div className="ws-form-actions">
            <button
              type="button"
              disabled={creating}
              onClick={() => onOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" disabled={creating}>
              {creating
                ? agent
                  ? 'Saving…'
                  : 'Creating…'
                : agent
                  ? t('Save changes')
                  : t('Create Agent')}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RuntimeDialog({
  open,
  connected,
  error,
  discoveryError,
  publicURL,
  nodes,
  selectedRuntimeIDs,
  discovering,
  claiming,
  enrollmentToken,
  enrollmentInstallURL,
  enrollmentNodeID,
  onOpen,
  onURL,
  onRefresh,
  onSelect,
  onClaim,
  onCreateEnrollment,
  onRemoveNode,
}: {
  open: boolean;
  connected: boolean;
  error: string;
  discoveryError: string;
  publicURL: string;
  nodes: RelayNode[];
  selectedRuntimeIDs: string[];
  discovering: boolean;
  claiming: boolean;
  enrollmentToken: string;
  enrollmentInstallURL: string;
  enrollmentNodeID: string;
  onOpen: (open: boolean) => void;
  onURL: (value: string) => void;
  onRefresh: () => void;
  onSelect: (runtimeIDs: string[]) => void;
  onClaim: () => void;
  onCreateEnrollment: () => Promise<void>;
  onRemoveNode: (node: RelayNode) => void;
}) {
  const { t, language } = useI18n();
  const [commandCopied, setCommandCopied] = useState(false);
  const [creatingEnrollment, setCreatingEnrollment] = useState(false);
  const [editingPublicURL, setEditingPublicURL] = useState(false);
  const [publicURLDraft, setPublicURLDraft] = useState(publicURL);
  const [nodeView, setNodeView] = useState<'installed' | 'existing'>(
    'installed',
  );
  const refreshRef = useRef(onRefresh);
  const discoveringRef = useRef(discovering);
  const shellQuote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;
  const command = enrollmentInstallURL
    ? `curl -fsSL ${shellQuote(enrollmentInstallURL)} | sh`
    : '';
  const installedNode = enrollmentNodeID
    ? nodes.find((node) => node.id === enrollmentNodeID)
    : undefined;
  const installedNodeReady =
    installedNode?.state === 'online' &&
    Boolean(installedNode.runtimes?.length);
  const existingNodes = nodes.filter((node) => node.id !== enrollmentNodeID);

  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    discoveringRef.current = discovering;
  }, [discovering]);

  useEffect(() => {
    if (
      !open ||
      nodeView !== 'installed' ||
      !enrollmentNodeID ||
      installedNodeReady
    )
      return;
    const refreshIfIdle = () => {
      if (!discoveringRef.current) refreshRef.current();
    };
    refreshIfIdle();
    const interval = window.setInterval(refreshIfIdle, 4_000);
    return () => window.clearInterval(interval);
  }, [enrollmentNodeID, installedNodeReady, nodeView, open]);

  async function copyInstallCommand() {
    const copied = await writeClipboard(command);
    if (!copied) return;
    setCommandCopied(true);
    window.setTimeout(() => setCommandCopied(false), 1600);
  }

  async function createEnrollment() {
    if (creatingEnrollment) return;
    setCreatingEnrollment(true);
    try {
      await onCreateEnrollment();
    } finally {
      setCreatingEnrollment(false);
    }
  }

  function savePublicURL() {
    const nextURL = publicURLDraft.trim();
    if (nextURL) onURL(nextURL);
    setEditingPublicURL(false);
  }

  function toggleRuntime(runtimeID: string) {
    const selectedNode = nodes.find((node) =>
      node.runtimes?.some((runtime) => runtime.id === runtimeID),
    );
    onSelect(
      selectedRuntimeIDs.includes(runtimeID)
        ? selectedRuntimeIDs.filter((id) => id !== runtimeID)
        : [
            ...selectedRuntimeIDs.filter((id) =>
              selectedNode?.runtimes?.some((runtime) => runtime.id === id),
            ),
            runtimeID,
          ],
    );
  }

  function renderNodes(displayNodes: RelayNode[]) {
    return (
      <div className="ws-runtime-discovery-list">
        {displayNodes.map((node) => (
          <section key={node.id}>
            <header>
              <Server aria-hidden="true" />
              <strong>{node.labels?.name || node.id}</strong>
              <small>{node.state || 'unknown'}</small>
              {node.state === 'online' &&
                renderPoolStatusBadge(node.labels, t)}
              {node.state === 'offline' && (
                <button
                  type="button"
                  className="ws-runtime-remove-node"
                  onClick={() => onRemoveNode(node)}
                  aria-label={t('Remove offline Relay Node')}
                  title={t('Remove offline Relay Node')}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              )}
            </header>
            <div>
              {(node.runtimes ?? []).map((runtime) => (
                <label key={runtime.id}>
                  <input
                    type="checkbox"
                    checked={selectedRuntimeIDs.includes(runtime.id)}
                    disabled={claiming}
                    onChange={() => toggleRuntime(runtime.id)}
                  />
                  <span>
                    <strong>{t(runtimeProviderName(runtime.provider))}</strong>
                    <small>{runtime.id}</small>
                  </span>
                  {runtime.version && <em>{runtime.version}</em>}
                </label>
              ))}
              {!node.runtimes?.length && (
                <p className="ws-runtime-node-empty">
                  {node.state === 'online'
                    ? t('No Runtime CLI was discovered on this Node.')
                    : t(
                        'This Node is offline. Check the Relay Node service and refresh.',
                      )}
                </p>
              )}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpen}>
      <DialogContent className="ws-runtime-dialog">
        {nodeView === 'existing' && (
          <button
            type="button"
            className="ws-runtime-back"
            onClick={() => {
              onSelect([]);
              setNodeView('installed');
            }}
          >
            <ChevronLeft aria-hidden="true" />
            <span>{t('Back to adding a Runtime')}</span>
          </button>
        )}
        <DialogTitle>
          {nodeView === 'existing'
            ? t('Choose an existing Node')
            : t('Add Runtime')}
        </DialogTitle>
        <DialogDescription>
          {nodeView === 'existing'
            ? t(
                'Choose Runtime instances from Relay Nodes owned by your account.',
              )
            : t(
                'Connect a local or remote machine to Relay. Installed Runtime CLIs are discovered automatically.',
              )}
        </DialogDescription>
        {nodeView === 'installed' ? (
          <div className="ws-runtime-onboarding">
            <div
              className={`ws-runtime-connection ${connected ? 'is-connected' : ''}`}
            >
              <span className="ws-runtime-status-dot" />
              <strong>
                {connected ? t('Relay connected') : t('Relay not connected')}
              </strong>
              <small>{error || t('Steer Server can reach Relay.')}</small>
            </div>
            <section className="ws-runtime-step">
              <span>1</span>
              <div>
                <h3>{t('Public Relay address')}</h3>
                {editingPublicURL ? (
                  <div className="ws-runtime-address-editor">
                    <input
                      value={publicURLDraft}
                      onChange={(event) =>
                        setPublicURLDraft(event.target.value)
                      }
                      aria-label="Public Relay Server URL"
                      spellCheck={false}
                    />
                    <button type="button" onClick={savePublicURL}>
                      {t('Save')}
                    </button>
                  </div>
                ) : (
                  <div className="ws-runtime-address-summary">
                    <code>{publicURL}</code>
                    <button
                      type="button"
                      onClick={() => {
                        setPublicURLDraft(publicURL);
                        setEditingPublicURL(true);
                      }}
                    >
                      {t('Edit')}
                    </button>
                  </div>
                )}
              </div>
            </section>
            <section className="ws-runtime-step">
              <span>2</span>
              <div>
                <h3>{t('Install a new Relay Node')}</h3>
                <p className="ws-runtime-install-description">
                  {t(
                    'Install once on the machine where Codex, Trae, Qoder, QwenWork, or another Runtime is available,',
                  )}
                  {language === 'en' ? ' ' : ''}
                  <span>
                    {t('Already have a Relay Node?')}
                    {language === 'en' ? ' ' : ''}
                    <button
                      type="button"
                      onClick={() => {
                        onSelect([]);
                        setNodeView('existing');
                      }}
                    >
                      <span>{t('Choose an existing Node')}</span>
                    </button>
                  </span>
                </p>
                <div
                  className={`ws-runtime-command-reveal ${enrollmentToken ? 'is-revealed' : ''}`}
                >
                  <div className="ws-runtime-command-content">
                    <pre>
                      <code>
                        {command ||
                          'curl -fsSL https://steer.example.com/…/install.sh | sh'}
                      </code>
                    </pre>
                    <button
                      type="button"
                      aria-label={
                        commandCopied
                          ? t('Relay Node install command copied')
                          : t('Copy Relay Node install command')
                      }
                      title={commandCopied ? t('Copied') : t('Copy command')}
                      className={commandCopied ? 'is-copied' : undefined}
                      onClick={() => void copyInstallCommand()}
                      disabled={!enrollmentToken}
                    >
                      {commandCopied ? <Check /> : <Copy />}
                    </button>
                  </div>
                  {!enrollmentToken && (
                    <button
                      type="button"
                      className="ws-runtime-command-cover"
                      disabled={creatingEnrollment}
                      onClick={() => void createEnrollment()}
                    >
                      <span>
                        {creatingEnrollment
                          ? t('Generating installation command…')
                          : t('Click to generate installation command')}
                      </span>
                    </button>
                  )}
                </div>
                <div className="ws-runtime-command-meta">
                  <small>
                    {enrollmentToken
                      ? t(
                          'This one-time enrollment token expires in 15 minutes.',
                        )
                      : t(
                          'The one-time enrollment token expires 15 minutes after it is generated.',
                        )}
                  </small>
                  <a
                    href="https://github.com/KDF5000/relay#deployment"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('Relay deployment guide')} <ExternalLink />
                  </a>
                </div>
                {!enrollmentToken && discoveryError && (
                  <p className="ws-form-error" role="alert">
                    {discoveryError}
                  </p>
                )}
              </div>
            </section>
            <section
              className={`ws-runtime-step ws-runtime-detection ${enrollmentToken ? 'is-active' : ''}`}
            >
              <span>3</span>
              <div>
                {!enrollmentToken ? (
                  <div className="ws-runtime-detection-pending">
                    <div>
                      <h3>{t('Detect the new Node')}</h3>
                      <p>
                        {t(
                          'Detection starts automatically after the installation command is generated.',
                        )}
                      </p>
                    </div>
                    <small>{t('Waiting for command')}</small>
                  </div>
                ) : (
                  <>
                    <div className="ws-runtime-discovery-heading">
                      <div>
                        <h3>{t('Detect the new Node')}</h3>
                        <p>
                          {t(
                            'Run the installation command. The new machine will appear here automatically.',
                          )}
                        </p>
                      </div>
                    </div>
                    {discoveryError && (
                      <p className="ws-form-error" role="alert">
                        {discoveryError}
                      </p>
                    )}
                    {!installedNode && !discoveryError && (
                      <div className="ws-runtime-empty">
                        {t('Waiting for the installed Node to connect…')}
                      </div>
                    )}
                    {installedNode && renderNodes([installedNode])}
                  </>
                )}
              </div>
            </section>
          </div>
        ) : (
          <div className="ws-runtime-existing">
            <div className="ws-runtime-existing-toolbar">
              <strong>{t('Available Relay Nodes')}</strong>
              <button
                type="button"
                onClick={onRefresh}
                disabled={discovering || claiming}
                aria-busy={discovering}
              >
                <RefreshCw className={discovering ? 'is-spinning' : ''} />
                {t('Refresh')}
              </button>
            </div>
            {discoveryError && (
              <p className="ws-form-error" role="alert">
                {discoveryError}
              </p>
            )}
            {!discoveryError && existingNodes.length === 0 && (
              <div className="ws-runtime-empty">
                {discovering
                  ? t('Refreshing…')
                  : t('No other Relay Nodes are available for this account.')}
              </div>
            )}
            {existingNodes.length > 0 && renderNodes(existingNodes)}
          </div>
        )}
        <div className="ws-form-actions ws-runtime-actions">
          <button type="button" onClick={() => onOpen(false)}>
            {t('Close')}
          </button>
          <button
            type="button"
            onClick={onClaim}
            disabled={!selectedRuntimeIDs.length || claiming}
          >
            {claiming
              ? t('Adding…')
              : `${t('Add to workspace')}${selectedRuntimeIDs.length ? ` · ${selectedRuntimeIDs.length}` : ''}`}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
function PageIntro({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <header className="ws-page-intro">
      <div>
        <span>{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </header>
  );
}
function Empty({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="ws-empty">
      {icon}
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
function formatDate(value?: string) {
  if (!value) return 'Unknown date';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
}

function formatMessageTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
}

function isTerminalStatus(status?: string) {
  return ['succeeded', 'failed', 'cancelled'].includes(status || '');
}

function formatElapsed(start?: string, end?: string, now = Date.now()) {
  const startedAt = start ? new Date(start).getTime() : Number.NaN;
  const endedAt = end ? new Date(end).getTime() : now;
  if (
    !Number.isFinite(startedAt) ||
    !Number.isFinite(endedAt) ||
    endedAt < startedAt
  )
    return '';
  const totalSeconds = Math.max(1, Math.round((endedAt - startedAt) / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function responseStatusLabel(message: ChatMessage, now: number) {
  const terminal = isTerminalStatus(message.status);
  const start = message.runStartedAt || message.createdAt;
  const elapsed = terminal
    ? message.runCompletedAt && formatElapsed(start, message.runCompletedAt)
    : formatElapsed(start, undefined, now) || 'a moment';
  if (!terminal && message.approvals?.length)
    return `Waiting for approval · ${elapsed}`;
  if (message.status === 'succeeded')
    return elapsed ? `Completed in ${elapsed}` : 'Completed';
  if (message.status === 'failed')
    return elapsed ? `Failed after ${elapsed}` : 'Failed';
  if (message.status === 'cancelled')
    return elapsed ? `Stopped after ${elapsed}` : 'Stopped';
  return `Working for ${elapsed}`;
}

function runActivityLog(
  events?: RelayEvent[] | null,
  excludeFinalMessage = false,
) {
  const activities: ProcessActivity[] = [];
  const streamedAgentMessages = runtimeAgentMessages(events);
  const streamedMessageByEndSequence = new Map(
    streamedAgentMessages.map((message) => [message.endSequence, message]),
  );
  const finalStreamedMessageID = excludeFinalMessage
    ? streamedAgentMessages.at(-1)?.id
    : undefined;
  const completedMessages = (events || []).filter(
    (event) =>
      event.type === 'assistant.message.completed' &&
      typeof event.data?.text === 'string' &&
      event.data.text.trim(),
  );
  const finalMessageSequences = new Set<number>();
  if (excludeFinalMessage) {
    if (events?.some((event) => event.type === 'runtime.claude.result')) {
      for (const event of completedMessages) {
        if (event.data?.phase === 'final_answer')
          finalMessageSequences.add(event.sequence);
      }
    }
    const lastCompleted = completedMessages.at(-1);
    if (!finalMessageSequences.size && lastCompleted)
      finalMessageSequences.add(lastCompleted.sequence);
  }
  const reasoningUpdates = runtimeReasoningUpdates(events);
  const reasoningByEndSequence = new Map(
    reasoningUpdates.map((update) => [update.endSequence, update]),
  );
  const hasPreparedWorkspaceEvent = (events || []).some(
    (event) => event.type.toLowerCase() === 'workspace.prepared',
  );
  const add = (
    id: string,
    label: string,
    detail?: unknown,
    kind: 'stage' | 'update' | 'action' | 'action-active' = 'stage',
  ) => {
    const normalizedDetail =
      typeof detail === 'string'
        ? kind === 'update'
          ? detail.trim().slice(0, 12000)
          : detail.replace(/\s+/g, ' ').trim().slice(0, 600)
        : '';
    const key = `${label}:${normalizedDetail}`;
    if (
      kind !== 'action' &&
      kind !== 'action-active' &&
      activities.some((item) => `${item.label}:${item.detail || ''}` === key)
    )
      return;
    activities.push({
      id,
      label,
      ...(normalizedDetail ? { detail: normalizedDetail } : {}),
      kind,
    });
  };

  for (const event of withRuntimeToolEvents(events)) {
    const eventType = event.type.toLowerCase();
    const data = event.data || {};
    const item =
      data.item && typeof data.item === 'object'
        ? (data.item as Record<string, unknown>)
        : {};
    const itemType = (typeof item.type === 'string' ? item.type : '')
      .toLowerCase()
      .replace(/[^a-z]/g, '');
    const id = `${event.sequence}:${typeof item.id === 'string' ? item.id : ''}`;

    if (eventType === 'attempt.queued') add(id, 'Queued for a Runtime');
    else if (eventType === 'attempt.leased')
      add(id, 'Runtime reserved', data.node_id);
    else if (eventType === 'attempt.started') add(id, 'Execution started');
    else if (eventType === 'workspace.preparing')
      add(
        id,
        data.kind === 'git'
          ? 'Preparing Git workspace'
          : 'Preparing the workspace',
      );
    else if (eventType === 'workspace.prepared')
      add(
        id,
        data.kind === 'git' ? 'Git worktree ready' : 'Workspace ready',
        data.work_dir,
      );
    else if (eventType.includes('runtime') && eventType.endsWith('.started'))
      add(id, 'Runtime started', event.type.split('.')[1]);
    else if (eventType.endsWith('hook.completed') && !hasPreparedWorkspaceEvent)
      add(id, 'Workspace prepared');
    else if (reasoningByEndSequence.has(event.sequence)) {
      const update = reasoningByEndSequence.get(event.sequence);
      if (update)
        add(
          `analysis-${update.id}`,
          update.complete ? 'Analysis' : 'Analyzing',
          update.summary,
          'update',
        );
    } else if (
      eventType.endsWith('item.started') ||
      eventType.endsWith('item.completed')
    ) {
      if (item.status === 'failed')
        add(
          id,
          itemType.includes('command')
            ? 'Command failed'
            : itemType.includes('filechange')
              ? 'File update failed'
              : itemType.includes('search')
                ? 'Search failed'
                : 'Tool failed',
          item.command || item.path || item.query || item.name,
          'action',
        );
      else if (itemType.includes('command'))
        add(
          id,
          eventType.endsWith('item.completed')
            ? 'Ran a command'
            : 'Running a command',
          commandActivityDetail(item),
          eventType.endsWith('item.completed') ? 'action' : 'action-active',
        );
      else if (itemType.includes('filechange') || itemType.includes('edit'))
        add(
          id,
          eventType.endsWith('item.completed')
            ? 'Updated files'
            : 'Updating files',
          item.path || item.filePath,
          eventType.endsWith('item.completed') ? 'action' : 'action-active',
        );
      else if (itemType.includes('websearch') || itemType.includes('search'))
        add(
          id,
          eventType.endsWith('item.completed')
            ? 'Searched for information'
            : 'Searching for information',
          item.query,
          eventType.endsWith('item.completed') ? 'action' : 'action-active',
        );
      else if (itemType.includes('mcp') || itemType.includes('tool'))
        add(
          id,
          eventType.endsWith('item.completed') ? 'Used a tool' : 'Using a tool',
          item.name || item.toolName,
          eventType.endsWith('item.completed') ? 'action' : 'action-active',
        );
    } else if (
      eventType === 'assistant.message.completed' &&
      !finalMessageSequences.has(event.sequence)
    ) {
      add(id, 'Agent update', data.text, 'update');
    } else if (streamedMessageByEndSequence.has(event.sequence)) {
      const message = streamedMessageByEndSequence.get(event.sequence);
      if (message && message.id !== finalStreamedMessageID)
        add(`agent-${message.id}`, 'Agent update', message.text, 'update');
    } else if (eventType.includes('run.succeeded')) add(id, 'Run completed');
    else if (eventType.includes('run.failed')) add(id, 'Run failed');
    else if (eventType.includes('run.cancelled')) add(id, 'Run stopped');
  }

  return compactProcessActivities(activities);
}

function commandActivityDetail(item: Record<string, unknown>) {
  const command =
    typeof item.command === 'string'
      ? item.command
      : typeof item.commandLine === 'string'
        ? item.commandLine
        : '';
  if (!/^(read|write|edit)$/i.test(command)) return command;

  const action = Array.isArray(item.commandActions)
    ? item.commandActions.find(
        (candidate): candidate is Record<string, unknown> =>
          Boolean(candidate) && typeof candidate === 'object',
      )
    : undefined;
  const target =
    typeof action?.path === 'string'
      ? action.path
      : typeof action?.name === 'string'
        ? action.name
        : '';
  return target ? `${command} ${target}` : command;
}

function compactProcessActivities(items: ProcessActivity[]) {
  const compacted: ProcessActivity[] = [];
  let actions: ProcessActivity[] = [];

  const flushActions = () => {
    if (!actions.length) return;
    const completed = actions.filter((item) => item.kind === 'action');
    const completedKeys = new Set(
      completed.map(
        (item) => `${actionFamily(item.label)}:${item.detail || ''}`,
      ),
    );
    const active = [...actions]
      .reverse()
      .find(
        (item) =>
          item.kind === 'action-active' &&
          !completedKeys.has(
            `${actionFamily(item.label)}:${item.detail || ''}`,
          ),
      );

    if (completed.length) {
      compacted.push({
        id: `actions-${completed[0].id}-${completed.at(-1)?.id}`,
        label: summarizeCompletedActions(completed),
        kind: 'action',
        children: completed,
      });
    }
    if (active) compacted.push(active);
    actions = [];
  };

  for (const item of items) {
    if (item.kind === 'action' || item.kind === 'action-active') {
      actions.push(item);
      continue;
    }
    flushActions();
    compacted.push(item);
  }
  flushActions();
  return compacted;
}

function actionFamily(label: string) {
  const normalized = label.toLowerCase();
  if (normalized.includes('command')) return 'command';
  if (normalized.includes('file')) return 'file';
  if (normalized.includes('search')) return 'search';
  return 'tool';
}

function summarizeCompletedActions(items: ProcessActivity[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const family = actionFamily(item.label);
    counts.set(family, (counts.get(family) || 0) + 1);
  }
  const summaries: string[] = [];
  const commands = counts.get('command') || 0;
  const files = counts.get('file') || 0;
  const searches = counts.get('search') || 0;
  const tools = counts.get('tool') || 0;
  if (commands)
    summaries.push(
      commands === 1 ? 'Ran a command' : `Ran ${commands} commands`,
    );
  if (files)
    summaries.push(
      files === 1 ? 'Updated files' : `Updated files ${files} times`,
    );
  if (searches)
    summaries.push(
      searches === 1
        ? 'Searched for information'
        : `Searched ${searches} times`,
    );
  if (tools)
    summaries.push(tools === 1 ? 'Used a tool' : `Used ${tools} tools`);
  return summaries.join(' · ');
}

function runtimeAgentMessages(events?: RelayEvent[] | null) {
  const messages = new Map<
    string,
    { id: string; text: string; startSequence: number; endSequence: number }
  >();
  for (const event of currentTurnEvents(events)) {
    if (!event.type.toLowerCase().includes('.item.agentmessage.delta'))
      continue;
    const itemID =
      typeof event.data?.itemId === 'string'
        ? event.data.itemId
        : typeof event.data?.item_id === 'string'
          ? event.data.item_id
          : '';
    const delta = typeof event.data?.delta === 'string' ? event.data.delta : '';
    if (!itemID || !delta) continue;
    const current = messages.get(itemID);
    messages.set(itemID, {
      id: itemID,
      text: `${current?.text || ''}${delta}`,
      startSequence: current?.startSequence ?? event.sequence,
      endSequence: event.sequence,
    });
  }
  return [...messages.values()];
}

function runtimeReasoningUpdates(events?: RelayEvent[] | null) {
  const updates = new Map<
    string,
    {
      id: string;
      text: string;
      startSequence: number;
      endSequence: number;
      complete: boolean;
    }
  >();
  const completed = new Set<string>();

  for (const event of currentTurnEvents(events)) {
    const eventType = event.type.toLowerCase();
    const data = event.data || {};
    const item =
      data.item && typeof data.item === 'object'
        ? (data.item as Record<string, unknown>)
        : {};
    const itemID =
      typeof data.itemId === 'string'
        ? data.itemId
        : typeof data.item_id === 'string'
          ? data.item_id
          : typeof item.id === 'string'
            ? item.id
            : '';

    if (
      eventType.endsWith('item.completed') &&
      typeof item.type === 'string' &&
      item.type.toLowerCase() === 'reasoning' &&
      itemID
    ) {
      completed.add(itemID);
      const current = updates.get(itemID);
      if (current)
        updates.set(itemID, {
          ...current,
          endSequence: event.sequence,
          complete: true,
        });
      continue;
    }

    if (!eventType.includes('.item.reasoning.textdelta')) continue;
    const delta = typeof data.delta === 'string' ? data.delta : '';
    if (!itemID || !delta) continue;
    const current = updates.get(itemID);
    updates.set(itemID, {
      id: itemID,
      text: `${current?.text || ''}${delta}`,
      startSequence: current?.startSequence ?? event.sequence,
      endSequence: event.sequence,
      complete: completed.has(itemID),
    });
  }

  return [...updates.values()].map((update) => ({
    id: update.id,
    startSequence: update.startSequence,
    endSequence: update.endSequence,
    complete: update.complete,
    signalsFinalResponse: signalsFinalResponse(update.text),
    summary: reasoningSummary(update.text),
  }));
}

function liveFinalContent(events?: RelayEvent[] | null) {
  const latestMessage = runtimeAgentMessages(events).at(-1);
  if (!latestMessage) return '';

  const precedingAnalysis = runtimeReasoningUpdates(events)
    .filter((update) => update.endSequence < latestMessage.startSequence)
    .at(-1);

  return precedingAnalysis?.signalsFinalResponse ? latestMessage.text : '';
}

function signalsFinalResponse(text: string) {
  const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
  const conclusion = normalized.slice(-360);
  return /(?:i (?:already )?have enough (?:info|information|context)|(?:let me|i(?:'ll| will)|ready to) (?:now )?(?:give|provide|write|compose|respond|answer|summarize)|(?:final|concise|complete|detailed) (?:answer|response|reply|summary|introduction)|(?:准备|开始)(?:给出|输出|回复|回答|总结)|最终(?:回答|答复|回复|总结))/.test(
    conclusion,
  );
}

function reasoningSummary(text: string) {
  const normalized = text.replace(/\s+/g, ' ').toLowerCase();
  if (signalsFinalResponse(text)) return 'Preparing the final response.';
  if (/test|build|lint|typecheck|verif/.test(normalized))
    return 'Checking build, test, and verification status.';
  if (/relay|runtime|event|stream/.test(normalized))
    return 'Reviewing the Relay execution path and Runtime events.';
  if (/database|store|data flow|migration|postgres/.test(normalized))
    return 'Tracing the application data flow and persistence layer.';
  if (/ui|frontend|page|component|css|layout/.test(normalized))
    return 'Reviewing the relevant interface implementation.';
  if (
    /project structure|codebase|architecture|key files|repository/.test(
      normalized,
    )
  )
    return 'Reviewing the project structure and key files.';
  if (/read|file|directory|folder/.test(normalized))
    return 'Inspecting relevant files and directories.';
  return 'Working through the next step.';
}

async function writeClipboard(content: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(content);
      return true;
    } catch {
      // HTTP deployments and restricted browser contexts can reject the
      // asynchronous Clipboard API. Fall through to the selection-based copy.
    }
  }

  const activeElement = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = content;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  Object.assign(textarea.style, {
    position: 'fixed',
    top: '0',
    left: '-9999px',
    width: '1px',
    height: '1px',
    opacity: '0',
    pointerEvents: 'none',
  });
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);

  let copied = false;
  try {
    const legacyCopy = Reflect.get(document, 'execCommand') as
      | ((command: string) => boolean)
      | undefined;
    copied = legacyCopy?.call(document, 'copy') ?? false;
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    if (activeElement instanceof HTMLElement) activeElement.focus();
  }

  return copied;
}

function downloadText(content: string, fileName: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: 'text/markdown;charset=utf-8' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function formValue(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}
