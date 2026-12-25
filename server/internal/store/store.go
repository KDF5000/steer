package store

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

var (
	ErrNotFound   = errors.New("not found")
	ErrConflict   = errors.New("conflict")
	ErrAgentInUse = errors.New("agent is still used by a conversation, integration, or workspace setting")
)

type Store struct{ pool *pgxpool.Pool }

type Agent struct {
	Shared          bool      `json:"shared,omitempty"`
	ID              string    `json:"id"`
	WorkspaceID     string    `json:"workspaceId"`
	Name            string    `json:"name"`
	Role            string    `json:"role"`
	Instructions    string    `json:"instructions"`
	RuntimeProvider string    `json:"runtimeProvider"`
	RuntimeID       *string   `json:"runtimeId"`
	Model           *string   `json:"model"`
	WorkspaceKind   *string   `json:"workspaceKind"`
	WorkspaceSource *string   `json:"workspaceSource"`
	WorkspaceRef    *string   `json:"workspaceRef"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

type WorkspaceSettings struct {
	WorkspaceID       string  `json:"workspaceId"`
	SystemAgentID     *string `json:"systemAgentId"`
	InterfaceLanguage string  `json:"interfaceLanguage"`
	AIOutputLanguage  string  `json:"aiOutputLanguage"`
}

type Project struct {
	SharedSourceProjectID   *string    `json:"sharedSourceProjectId,omitempty"`
	SharedSourceWorkspaceID *string    `json:"-"`
	SharedAgentGrantIDs     []string   `json:"sharedAgentGrantIds,omitempty"`
	SharedAgentAccess       *string    `json:"sharedAgentAccess,omitempty"`
	SharedAgentGrantID      *string    `json:"sharedAgentGrantId,omitempty"`
	ID                      string     `json:"id"`
	WorkspaceID             string     `json:"workspaceId"`
	Name                    string     `json:"name"`
	WorkspaceKind           string     `json:"workspaceKind"`
	WorkspaceSource         string     `json:"workspaceSource"`
	WorkspaceRef            *string    `json:"workspaceRef"`
	WorkspaceSubdir         *string    `json:"workspaceSubdir"`
	ExecutionMode           string     `json:"executionMode"`
	RuntimeID               *string    `json:"runtimeId"`
	NodeID                  *string    `json:"nodeId"`
	DeletedAt               *time.Time `json:"deletedAt"`
	CreatedAt               time.Time  `json:"createdAt"`
	UpdatedAt               time.Time  `json:"updatedAt"`
}

type Session struct {
	CoordinationOwned    bool         `json:"coordinationOwned,omitempty"`
	Assignments          []Assignment `json:"assignments,omitempty"`
	AutoApprove          bool         `json:"autoApprove"`
	ReasoningEffort      *string      `json:"reasoningEffort"`
	ModelOverride        *string      `json:"modelOverride"`
	LastMessageAt        time.Time    `json:"lastMessageAt"`
	Pinned               bool         `json:"pinned"`
	Archived             bool         `json:"archived"`
	SharedAgentAccess    *string      `json:"sharedAgentAccess,omitempty"`
	SharedAgentGrantID   *string      `json:"sharedAgentGrantId,omitempty"`
	ParentConversationID *string      `json:"parentConversationId,omitempty"`
	ID                   string       `json:"id"`
	WorkspaceID          string       `json:"workspaceId"`
	Title                string       `json:"title"`
	AgentID              string       `json:"agentId"`
	ProjectID            *string      `json:"projectId"`
	ExecutionRuntimeID   *string      `json:"executionRuntimeId"`
	WorkspaceKey         *string      `json:"workspaceKey"`
	WorkspaceKind        *string      `json:"workspaceKind"`
	WorkspaceSource      *string      `json:"workspaceSource"`
	WorkspaceRef         *string      `json:"workspaceRef"`
	WorkspaceSubdir      *string      `json:"workspaceSubdir"`
	ExecutionMode        *string      `json:"executionMode"`
	CreatedAt            time.Time    `json:"createdAt"`
	UpdatedAt            time.Time    `json:"updatedAt"`
}

func scanProject(row pgx.Row) (Project, error) {
	var project Project
	err := row.Scan(&project.ID, &project.WorkspaceID, &project.Name, &project.WorkspaceKind, &project.WorkspaceSource, &project.WorkspaceRef, &project.WorkspaceSubdir, &project.ExecutionMode, &project.RuntimeID, &project.NodeID, &project.SharedAgentGrantID, &project.DeletedAt, &project.CreatedAt, &project.UpdatedAt, &project.SharedAgentAccess, &project.SharedSourceProjectID, &project.SharedSourceWorkspaceID, &project.SharedAgentGrantIDs)
	return project, err
}

const projectGrantFilter = `g.kind='agent' AND g.project_id=projects.shared_source_project_id AND g.workspace_id=projects.shared_source_workspace_id AND g.recipient_user_id=(SELECT owner_user_id FROM workspaces WHERE id=projects.workspace_id)`
const projectColumns = `id,workspace_id,name,workspace_kind,workspace_source,workspace_ref,workspace_subdir,execution_mode,runtime_id,node_id,shared_agent_grant_id,deleted_at,created_at,updated_at,
 CASE WHEN shared_source_project_id IS NULL THEN NULL
 WHEN EXISTS(SELECT 1 FROM resource_shares g WHERE ` + projectGrantFilter + ` AND g.status='accepted') THEN 'accepted' ELSE 'revoked' END,
 shared_source_project_id,shared_source_workspace_id,
 ARRAY(SELECT g.id FROM resource_shares g WHERE ` + projectGrantFilter + ` ORDER BY g.id)`

func (s *Store) Projects(ctx context.Context, wid string) ([]Project, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+projectColumns+` FROM projects WHERE workspace_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC`, wid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	projects := []Project{}
	for rows.Next() {
		project, err := scanProject(rows)
		if err != nil {
			return nil, err
		}
		projects = append(projects, project)
	}
	return projects, rows.Err()
}

func (s *Store) Project(ctx context.Context, wid, id string) (Project, error) {
	project, err := scanProject(s.pool.QueryRow(ctx, `SELECT `+projectColumns+` FROM projects WHERE workspace_id=$1 AND id=$2`, wid, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return project, err
}

func (s *Store) CreateProject(ctx context.Context, wid string, project Project) (Project, error) {
	project.ID = uuid.NewString()
	project.WorkspaceID = wid
	return scanProject(s.pool.QueryRow(ctx, `INSERT INTO projects(id,workspace_id,name,workspace_kind,workspace_source,workspace_ref,workspace_subdir,execution_mode,runtime_id,node_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING `+projectColumns,
		project.ID, project.WorkspaceID, project.Name, project.WorkspaceKind, project.WorkspaceSource, project.WorkspaceRef, project.WorkspaceSubdir, project.ExecutionMode, project.RuntimeID, project.NodeID))
}

func (s *Store) UpdateProject(ctx context.Context, wid, id string, project Project) (Project, error) {
	updated, err := scanProject(s.pool.QueryRow(ctx, `UPDATE projects SET name=$3,workspace_kind=$4,workspace_source=$5,workspace_ref=$6,workspace_subdir=$7,execution_mode=$8,runtime_id=$9,node_id=$10,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL AND shared_source_project_id IS NULL RETURNING `+projectColumns,
		wid, id, project.Name, project.WorkspaceKind, project.WorkspaceSource, project.WorkspaceRef, project.WorkspaceSubdir, project.ExecutionMode, project.RuntimeID, project.NodeID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return updated, nil
}

func (s *Store) DeleteProject(ctx context.Context, wid, id string) (Project, error) {
	project, err := scanProject(s.pool.QueryRow(ctx, `UPDATE projects SET deleted_at=now(),updated_at=now() WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING `+projectColumns, wid, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return project, err
}

// MessageContext snapshots authorship and the selected quotation for a turn.
type MessageContext struct {
	CoordinationWatch    bool              `json:"coordinationWatch,omitempty"`
	CoordinationReport   bool              `json:"coordinationReport,omitempty"`
	Assignments          []Assignment      `json:"assignments,omitempty"`
	ReasoningEffort      *string           `json:"reasoningEffort,omitempty"`
	Model                string            `json:"model,omitempty"`
	ModelOverride        *string           `json:"modelOverride,omitempty"`
	UserID               string            `json:"userId,omitempty"`
	UserName             string            `json:"userName,omitempty"`
	SeenDelegationIDs    []string          `json:"seenDelegationIds,omitempty"`
	DelegationSessionID  string            `json:"delegationSessionId,omitempty"`
	ParentConversationID string            `json:"parentConversationId,omitempty"`
	TaskID               string            `json:"taskId,omitempty"`
	AgentID              string            `json:"agentId"`
	AgentName            string            `json:"agentName"`
	OwnerAgentID         string            `json:"ownerAgentId"`
	Delegated            bool              `json:"delegated,omitempty"`
	Reference            *MessageReference `json:"reference,omitempty"`
}
type MessageReference struct {
	MessageID string `json:"messageId"`
	AgentName string `json:"agentName"`
	Content   string `json:"content"`
}

type Message struct {
	RunStartedAt   *time.Time          `json:"runStartedAt,omitempty"`
	RunCompletedAt *time.Time          `json:"runCompletedAt,omitempty"`
	ID             string              `json:"id"`
	WorkspaceID    string              `json:"workspaceId"`
	SessionID      string              `json:"sessionId"`
	Role           string              `json:"role"`
	Content        string              `json:"content"`
	Status         string              `json:"status"`
	RelayRunID     *string             `json:"relayRunId"`
	Error          *string             `json:"error"`
	CreatedAt      time.Time           `json:"createdAt"`
	UpdatedAt      time.Time           `json:"updatedAt"`
	Attachments    []MessageAttachment `json:"attachments,omitempty"`
	Context        *MessageContext     `json:"context,omitempty"`
}

type MessageAttachment struct {
	ID          string    `json:"id"`
	MessageID   string    `json:"messageId"`
	Name        string    `json:"name"`
	ContentType string    `json:"contentType"`
	Size        int64     `json:"size"`
	Content     []byte    `json:"-"`
	CreatedAt   time.Time `json:"createdAt"`
}

type Artifact struct {
	ID              string    `json:"id"`
	WorkspaceID     string    `json:"workspaceId"`
	RelayArtifactID *string   `json:"relayArtifactId"`
	RelayRunID      string    `json:"relayRunId"`
	Name            string    `json:"name"`
	Type            string    `json:"type"`
	Ref             string    `json:"ref"`
	ContentType     *string   `json:"contentType"`
	Size            *int64    `json:"size"`
	State           string    `json:"state"`
	CreatedAt       time.Time `json:"createdAt"`
}

type RunLink struct {
	RelayRunID     string     `json:"runId"`
	WorkspaceID    string     `json:"-"`
	Purpose        string     `json:"purpose"`
	SessionID      *string    `json:"sessionId"`
	AgentID        string     `json:"agentId"`
	Status         string     `json:"status"`
	Summary        *string    `json:"summary"`
	Error          *string    `json:"error"`
	AcknowledgedAt *time.Time `json:"acknowledgedAt"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}

type Task struct {
	Coordination         *CoordinationTurn `json:"-"`
	CreatedForParent     string            `json:"-"`
	ChildTitle           string            `json:"-"`
	ParentConversationID *string           `json:"parentConversationId,omitempty"`
	DelegationSession    *Session          `json:"-"`
	MessageContext       *MessageContext   `json:"-"`
	ID                   string            `json:"id"`
	WorkspaceID          string            `json:"-"`
	ConversationID       string            `json:"conversationId"`
	RelayRunID           string            `json:"runId"`
	AgentID              string            `json:"agentId"`
	UserMessageID        string            `json:"userMessageId"`
	AssistantMessageID   string            `json:"assistantMessageId"`
	Source               string            `json:"source"`
	IdempotencyKey       *string           `json:"-"`
	Status               string            `json:"status"`
	Result               *string           `json:"result"`
	Error                *string           `json:"error"`
	Metadata             json.RawMessage   `json:"metadata"`
	CreatedAt            time.Time         `json:"createdAt"`
	UpdatedAt            time.Time         `json:"updatedAt"`
	StartedAt            *time.Time        `json:"startedAt"`
	CompletedAt          *time.Time        `json:"completedAt"`
}

var ErrConversationBusy = errors.New("conversation already has an active task")

type SharedConversation struct {
	ID              string          `json:"id"`
	WorkspaceID     string          `json:"-"`
	SessionID       string          `json:"-"`
	MessageID       *string         `json:"-"`
	TokenHash       string          `json:"-"`
	Snapshot        json.RawMessage `json:"snapshot"`
	CreatedByUserID *string         `json:"-"`
	CreatedAt       time.Time       `json:"createdAt"`
}

func Open(ctx context.Context, databaseURL string) (*Store, error) {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return nil, fmt.Errorf("open postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	return &Store{pool: pool}, nil
}

func (s *Store) Close() { s.pool.Close() }

func (s *Store) Migrate(ctx context.Context) error {
	entries, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		return err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		version := strings.TrimSuffix(entry.Name(), ".sql")
		var applied bool
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version=$1)`, version).Scan(&applied)
		if applied {
			continue
		}
		body, err := migrationFiles.ReadFile("migrations/" + entry.Name())
		if err != nil {
			return err
		}
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, string(body)); err == nil {
			_, err = tx.Exec(ctx, `INSERT INTO schema_migrations(version) VALUES ($1)`, version)
		}
		if err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("migration %s: %w", version, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) EnsureWorkspace(ctx context.Context, id, name string) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO workspaces(id,name) VALUES($1,$2) ON CONFLICT(id) DO NOTHING`, id, name)
	return err
}

func scanAgent(row pgx.Row) (Agent, error) {
	var a Agent
	err := row.Scan(&a.ID, &a.WorkspaceID, &a.Name, &a.Role, &a.Instructions, &a.RuntimeProvider, &a.RuntimeID, &a.Model, &a.WorkspaceKind, &a.WorkspaceSource, &a.WorkspaceRef, &a.CreatedAt, &a.UpdatedAt)
	return a, err
}

const agentColumns = `id,workspace_id,name,role,instructions,runtime_provider,runtime_id,model,workspace_kind,workspace_source,workspace_ref,created_at,updated_at`

func (s *Store) Agents(ctx context.Context, workspaceID string) ([]Agent, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+agentColumns+` FROM agents WHERE workspace_id=$1 ORDER BY created_at`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Agent{}
	for rows.Next() {
		a, err := scanAgent(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, a)
	}
	return result, rows.Err()
}

func (s *Store) Agent(ctx context.Context, workspaceID, id string) (Agent, error) {
	a, err := scanAgent(s.pool.QueryRow(ctx, `SELECT `+agentColumns+` FROM agents WHERE workspace_id=$1 AND id=$2`, workspaceID, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Agent{}, ErrNotFound
	}
	return a, err
}

func (s *Store) CreateAgent(ctx context.Context, workspaceID string, a Agent) (Agent, error) {
	a.ID = uuid.NewString()
	a.WorkspaceID = workspaceID
	return scanAgent(s.pool.QueryRow(ctx, `INSERT INTO agents(id,workspace_id,name,role,instructions,runtime_provider,runtime_id,model,workspace_kind,workspace_source,workspace_ref) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING `+agentColumns,
		a.ID, a.WorkspaceID, a.Name, a.Role, a.Instructions, a.RuntimeProvider, a.RuntimeID, a.Model, a.WorkspaceKind, a.WorkspaceSource, a.WorkspaceRef))
}

func (s *Store) UpdateAgent(ctx context.Context, workspaceID, id string, a Agent) (Agent, error) {
	updated, err := scanAgent(s.pool.QueryRow(ctx, `UPDATE agents SET name=$3,role=$4,instructions=$5,runtime_provider=$6,runtime_id=$7,model=$8,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING `+agentColumns,
		workspaceID, id, a.Name, a.Role, a.Instructions, a.RuntimeProvider, a.RuntimeID, a.Model))
	if errors.Is(err, pgx.ErrNoRows) {
		return Agent{}, ErrNotFound
	}
	return updated, err
}

func (s *Store) DeleteAgent(ctx context.Context, workspaceID, id string) (Agent, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Agent{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var referenced bool
	if err := tx.QueryRow(ctx, `SELECT
		EXISTS(SELECT 1 FROM chat_sessions WHERE workspace_id=$1 AND agent_id=$2)
		OR EXISTS(SELECT 1 FROM workspace_integrations WHERE workspace_id=$1 AND agent_id=$2)
		OR EXISTS(SELECT 1 FROM workspace_settings WHERE workspace_id=$1 AND system_agent_id=$2)
	`, workspaceID, id).Scan(&referenced); err != nil {
		return Agent{}, err
	}
	if referenced {
		return Agent{}, ErrAgentInUse
	}
	if _, err := tx.Exec(ctx, `DELETE FROM agent_skills WHERE workspace_id=$1 AND agent_id=$2`, workspaceID, id); err != nil {
		return Agent{}, err
	}
	deleted, err := scanAgent(tx.QueryRow(ctx, `DELETE FROM agents WHERE workspace_id=$1 AND id=$2 RETURNING `+agentColumns, workspaceID, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Agent{}, ErrNotFound
	}
	if err != nil {
		return Agent{}, err
	}
	return deleted, tx.Commit(ctx)
}

func (s *Store) WorkspaceSettings(ctx context.Context, workspaceID string) (WorkspaceSettings, error) {
	settings := WorkspaceSettings{WorkspaceID: workspaceID, InterfaceLanguage: "auto", AIOutputLanguage: "auto"}
	err := s.pool.QueryRow(ctx, `SELECT system_agent_id,interface_language,language FROM workspace_settings WHERE workspace_id=$1`, workspaceID).Scan(&settings.SystemAgentID, &settings.InterfaceLanguage, &settings.AIOutputLanguage)
	if errors.Is(err, pgx.ErrNoRows) {
		return settings, nil
	}
	return settings, err
}

func (s *Store) SetWorkspaceSettings(ctx context.Context, workspaceID string, agentID *string, interfaceLanguage, aiOutputLanguage string) (WorkspaceSettings, error) {
	if agentID != nil {
		if _, err := s.Agent(ctx, workspaceID, *agentID); err != nil {
			return WorkspaceSettings{}, err
		}
	}
	settings := WorkspaceSettings{WorkspaceID: workspaceID, SystemAgentID: agentID, InterfaceLanguage: interfaceLanguage, AIOutputLanguage: aiOutputLanguage}
	err := s.pool.QueryRow(ctx, `INSERT INTO workspace_settings(workspace_id,system_agent_id,interface_language,language) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id) DO UPDATE SET system_agent_id=EXCLUDED.system_agent_id,interface_language=EXCLUDED.interface_language,language=EXCLUDED.language,updated_at=now() RETURNING system_agent_id,interface_language,language`, workspaceID, agentID, interfaceLanguage, aiOutputLanguage).Scan(&settings.SystemAgentID, &settings.InterfaceLanguage, &settings.AIOutputLanguage)
	return settings, err
}

func (s *Store) Sessions(ctx context.Context, wid string) ([]Session, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+sessionColumns+` FROM chat_sessions WHERE workspace_id=$1 ORDER BY pinned DESC,last_message_at DESC,created_at DESC,id`, wid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		var x Session
		if err := scanSessionFields(rows, &x); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func (s *Store) Session(ctx context.Context, wid, id string) (Session, error) {
	var x Session
	err := scanSessionFields(s.pool.QueryRow(ctx, `SELECT `+sessionColumns+` FROM chat_sessions WHERE workspace_id=$1 AND id=$2`, wid, id), &x)
	if errors.Is(err, pgx.ErrNoRows) {
		return Session{}, ErrNotFound
	}
	return x, err
}

// PendingDeletionRun can have a stale local status when the last viewer left.
type PendingDeletionRun struct{ RunID string }

func (e *PendingDeletionRun) Error() string { return ErrConversationBusy.Error() }
func (e *PendingDeletionRun) Unwrap() error { return ErrConversationBusy }

var ErrDeletionScopeChanged = errors.New("conversation deletion scope changed")

func (s *Store) DeleteSession(ctx context.Context, wid, id string, confirmedChildren ...string) (Session, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback(ctx)
	// The dispatch worker holds the same parent lock while creating a child;
	// direct submissions hold the target session lock through task persistence.
	lock := func(id string) error {
		var ok bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock(hashtextextended($1,0))`, wid+":"+id).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrConversationBusy
		}
		return nil
	}
	if err := lock(id); err != nil {
		return Session{}, err
	}
	var deleted Session
	if err := scanSessionFields(tx.QueryRow(ctx, `SELECT `+sessionColumns+` FROM chat_sessions WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, wid, id), &deleted); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, ErrNotFound
		}
		return Session{}, err
	}
	rows, err := tx.Query(ctx, `SELECT id FROM chat_sessions WHERE workspace_id=$1 AND parent_conversation_id=$2 AND `+coordinationOwned+` ORDER BY id`, wid, id)
	if err != nil {
		return Session{}, err
	}
	children, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return Session{}, err
	}
	sort.Strings(confirmedChildren)
	if !slices.Equal(confirmedChildren, children) {
		return Session{}, ErrDeletionScopeChanged
	}
	for _, child := range children {
		if err := lock(child); err != nil {
			return Session{}, err
		}
	}
	ids := append(children, id)
	var runID string
	err = tx.QueryRow(ctx, `SELECT relay_run_id FROM tasks WHERE workspace_id=$1 AND conversation_id=ANY($2) AND status NOT IN ('succeeded','failed','cancelled') LIMIT 1`, wid, ids).Scan(&runID)
	if err == nil {
		return Session{}, &PendingDeletionRun{RunID: runID}
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Session{}, err
	}
	var busy bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM coordination_turns c JOIN tasks t ON t.id=c.task_id WHERE t.workspace_id=$1 AND c.phase IN ('decision','children') AND (t.conversation_id=ANY($2) OR EXISTS(SELECT 1 FROM coordination_assignments a WHERE a.turn_id=c.task_id AND a.session_id=ANY($2) AND a.completed_at IS NULL)))`, wid, ids).Scan(&busy); err != nil {
		return Session{}, err
	}
	if busy {
		return Session{}, ErrConversationBusy
	}
	for _, stmt := range []string{
		`DELETE FROM artifacts WHERE workspace_id=$1 AND relay_run_id IN (SELECT relay_run_id FROM run_links WHERE workspace_id=$1 AND session_id=ANY($2))`,
		`DELETE FROM tasks WHERE workspace_id=$1 AND conversation_id=ANY($2)`,
		`DELETE FROM message_attachments WHERE workspace_id=$1 AND session_id=ANY($2)`,
		`DELETE FROM messages WHERE workspace_id=$1 AND session_id=ANY($2)`,
		`DELETE FROM run_links WHERE workspace_id=$1 AND session_id=ANY($2)`,
		`DELETE FROM chat_sessions WHERE workspace_id=$1 AND id=ANY($2)`,
	} {
		if _, err := tx.Exec(ctx, stmt, wid, ids); err != nil {
			return Session{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Session{}, err
	}
	return deleted, nil
}

func (s *Store) AgentReplyContentsForRun(ctx context.Context, wid, runID string) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT content FROM messages WHERE workspace_id=$1 AND relay_run_id=$2 AND role='agent'`, wid, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	contents := []string{}
	for rows.Next() {
		var content string
		if err := rows.Scan(&content); err != nil {
			return nil, err
		}
		contents = append(contents, content)
	}
	return contents, rows.Err()
}

// Execution timestamps come from Relay usage snapshots, with task times for older runs.
const messagesWithRunTimingSQL = `SELECT m.id,m.workspace_id,m.session_id,m.role,m.content,m.status,m.relay_run_id,m.error,m.created_at,m.updated_at,m.context,
 COALESCE(u.started_at,t.started_at),
 COALESCE(CASE WHEN u.synced THEN u.completed_at END,t.completed_at)
 FROM messages m
 LEFT JOIN run_usage u ON u.workspace_id=m.workspace_id AND u.relay_run_id=m.relay_run_id
 LEFT JOIN tasks t ON t.workspace_id=m.workspace_id AND t.relay_run_id=m.relay_run_id
`

func (s *Store) Messages(ctx context.Context, wid, sessionID string) ([]Message, error) {
	rows, err := s.pool.Query(ctx, messagesWithRunTimingSQL+`WHERE m.workspace_id=$1 AND m.session_id=$2 ORDER BY m.created_at, CASE m.role WHEN 'user' THEN 0 ELSE 1 END, m.id`, wid, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	for rows.Next() {
		var x Message
		if err := rows.Scan(&x.ID, &x.WorkspaceID, &x.SessionID, &x.Role, &x.Content, &x.Status, &x.RelayRunID, &x.Error, &x.CreatedAt, &x.UpdatedAt, &x.Context, &x.RunStartedAt, &x.RunCompletedAt); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	attachmentRows, err := s.pool.Query(ctx, `SELECT id,message_id,name,content_type,size,created_at FROM message_attachments WHERE workspace_id=$1 AND session_id=$2 ORDER BY created_at,id`, wid, sessionID)
	if err != nil {
		return nil, err
	}
	defer attachmentRows.Close()
	byMessage := make(map[string][]MessageAttachment)
	for attachmentRows.Next() {
		var item MessageAttachment
		if err := attachmentRows.Scan(&item.ID, &item.MessageID, &item.Name, &item.ContentType, &item.Size, &item.CreatedAt); err != nil {
			return nil, err
		}
		byMessage[item.MessageID] = append(byMessage[item.MessageID], item)
	}
	if err := attachmentRows.Err(); err != nil {
		return nil, err
	}
	for index := range out {
		out[index].Attachments = byMessage[out[index].ID]
	}
	return out, nil
}

func (s *Store) Message(ctx context.Context, wid, id string) (Message, error) {
	var item Message
	err := s.pool.QueryRow(ctx, messagesWithRunTimingSQL+`WHERE m.workspace_id=$1 AND m.id=$2`, wid, id).Scan(
		&item.ID, &item.WorkspaceID, &item.SessionID, &item.Role, &item.Content, &item.Status, &item.RelayRunID, &item.Error, &item.CreatedAt, &item.UpdatedAt, &item.Context, &item.RunStartedAt, &item.RunCompletedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Message{}, ErrNotFound
	}
	return item, err
}

func (s *Store) CreateSharedConversation(ctx context.Context, share SharedConversation) error {
	share.ID = uuid.NewString()
	_, err := s.pool.Exec(ctx, `INSERT INTO shared_conversations(id,workspace_id,session_id,message_id,token_hash,snapshot,created_by_user_id) VALUES($1,$2,$3,$4,$5,$6,$7)`,
		share.ID, share.WorkspaceID, share.SessionID, share.MessageID, share.TokenHash, share.Snapshot, share.CreatedByUserID)
	return err
}

func (s *Store) SharedConversationByToken(ctx context.Context, hash string) (SharedConversation, error) {
	var share SharedConversation
	err := s.pool.QueryRow(ctx, `SELECT id,workspace_id,session_id,message_id,token_hash,snapshot,created_by_user_id,created_at FROM shared_conversations WHERE token_hash=$1`, hash).Scan(
		&share.ID, &share.WorkspaceID, &share.SessionID, &share.MessageID, &share.TokenHash, &share.Snapshot, &share.CreatedByUserID, &share.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return SharedConversation{}, ErrNotFound
	}
	return share, err
}

// Manual delegation also uses parent_conversation_id. Only a matching creation
// assignment grants ownership; reuse and historical orphans never do.
const coordinationOwned = `(parent_conversation_id IS NOT NULL AND EXISTS (
 SELECT 1 FROM coordination_assignments a JOIN tasks t ON t.id=a.turn_id
 WHERE a.session_id=chat_sessions.id AND a.is_new AND t.workspace_id=chat_sessions.workspace_id
 AND t.conversation_id=chat_sessions.parent_conversation_id))`

const sessionColumns = coordinationOwned + `,auto_approve,reasoning_effort,model_override,id,workspace_id,title,agent_id,project_id,execution_runtime_id,workspace_key,workspace_kind,workspace_source,workspace_ref,workspace_subdir,execution_mode,parent_conversation_id,shared_agent_grant_id,created_at,updated_at,pinned,archived,CASE WHEN shared_agent_grant_id IS NULL THEN NULL ELSE COALESCE((SELECT status FROM resource_shares WHERE id=chat_sessions.shared_agent_grant_id),'unavailable') END,COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.workspace_id=chat_sessions.workspace_id AND m.session_id=chat_sessions.id),created_at) AS last_message_at`

type rowScanner interface {
	Scan(...any) error
}

func scanSessionFields(row rowScanner, x *Session) error {
	return row.Scan(&x.CoordinationOwned, &x.AutoApprove, &x.ReasoningEffort, &x.ModelOverride, &x.ID, &x.WorkspaceID, &x.Title, &x.AgentID, &x.ProjectID, &x.ExecutionRuntimeID, &x.WorkspaceKey, &x.WorkspaceKind, &x.WorkspaceSource, &x.WorkspaceRef, &x.WorkspaceSubdir, &x.ExecutionMode, &x.ParentConversationID, &x.SharedAgentGrantID, &x.CreatedAt, &x.UpdatedAt, &x.Pinned, &x.Archived, &x.SharedAgentAccess, &x.LastMessageAt)
}

func (s *Store) EnsureSession(ctx context.Context, wid, sessionID, title, agentID string, projectID, executionRuntimeID, workspaceKey *string, project *Project) (Session, error) {
	var workspaceKind, workspaceSource, workspaceRef, workspaceSubdir, executionMode *string
	if project != nil {
		workspaceKind = &project.WorkspaceKind
		workspaceSource = &project.WorkspaceSource
		workspaceRef = project.WorkspaceRef
		workspaceSubdir = project.WorkspaceSubdir
		executionMode = &project.ExecutionMode
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO chat_sessions(id,workspace_id,title,agent_id,project_id,execution_runtime_id,workspace_key,workspace_kind,workspace_source,workspace_ref,workspace_subdir,execution_mode) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		ON CONFLICT(id) DO UPDATE SET
			title=CASE WHEN chat_sessions.shared_agent_grant_id IS NOT NULL
				AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.session_id=chat_sessions.id)
				THEN EXCLUDED.title ELSE chat_sessions.title END,
			execution_runtime_id=COALESCE(chat_sessions.execution_runtime_id, EXCLUDED.execution_runtime_id),
			workspace_key=COALESCE(chat_sessions.workspace_key, EXCLUDED.workspace_key),
			workspace_kind=COALESCE(chat_sessions.workspace_kind, EXCLUDED.workspace_kind),
			workspace_source=COALESCE(chat_sessions.workspace_source, EXCLUDED.workspace_source),
			workspace_ref=COALESCE(chat_sessions.workspace_ref, EXCLUDED.workspace_ref),
			workspace_subdir=COALESCE(chat_sessions.workspace_subdir, EXCLUDED.workspace_subdir),
			execution_mode=COALESCE(chat_sessions.execution_mode, EXCLUDED.execution_mode)
		WHERE chat_sessions.workspace_id=EXCLUDED.workspace_id`, sessionID, wid, title, agentID, projectID, executionRuntimeID, workspaceKey, workspaceKind, workspaceSource, workspaceRef, workspaceSubdir, executionMode)
	if err != nil {
		return Session{}, err
	}
	var x Session
	err = scanSessionFields(s.pool.QueryRow(ctx, `SELECT `+sessionColumns+` FROM chat_sessions WHERE workspace_id=$1 AND id=$2`, wid, sessionID), &x)
	if errors.Is(err, pgx.ErrNoRows) {
		return Session{}, ErrNotFound
	}
	return x, err
}

func (s *Store) UpdateSessionSharedGrant(ctx context.Context, wid, sessionID, grantID string) error {
	cmd, err := s.pool.Exec(ctx, `UPDATE chat_sessions SET shared_agent_grant_id=$3 WHERE workspace_id=$1 AND id=$2`, wid, sessionID, grantID)
	if err == nil && cmd.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// UpdateSessionAgent records the Agent selected for the next turn. Runtime and
// workspace placement remain pinned independently on the Session.
func (s *Store) UpdateSessionAgent(ctx context.Context, wid, sessionID, agentID string) error {
	command, err := s.pool.Exec(ctx, `UPDATE chat_sessions SET reasoning_effort=CASE WHEN agent_id=$3 THEN reasoning_effort ELSE NULL END,model_override=CASE WHEN agent_id=$3 THEN model_override ELSE NULL END,agent_id=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2`, wid, sessionID, agentID)
	if err != nil {
		return err
	}
	if command.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateSessionRuntime changes the execution Runtime pinned on a Session. This
// is used for directory Projects, where the Project's Runtime is the
// authoritative execution location and a later Project edit must move the
// conversation along with it.
func (s *Store) UpdateSessionRuntime(ctx context.Context, wid, sessionID, runtimeID string) error {
	command, err := s.pool.Exec(ctx, `UPDATE chat_sessions SET execution_runtime_id=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2`, wid, sessionID, runtimeID)
	if err != nil {
		return err
	}
	if command.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) SaveChatRun(ctx context.Context, wid, sessionID, agentID, prompt, runID, status string, attachments ...MessageAttachment) (Message, Message, error) {
	return s.saveChatRun(ctx, wid, sessionID, agentID, prompt, runID, status, nil, attachments...)
}

// SaveTaskRun atomically links the Relay run, chat messages, and API task so
// every execution has one durable projection regardless of its caller.
func (s *Store) SaveTaskRun(ctx context.Context, wid, sessionID, agentID, prompt, runID, status string, task Task, attachments ...MessageAttachment) (Message, Message, Task, error) {
	if task.ID == "" {
		task.ID = uuid.NewString()
	}
	user, assistant, err := s.saveChatRun(ctx, wid, sessionID, agentID, prompt, runID, status, &task, attachments...)
	if err != nil {
		return Message{}, Message{}, Task{}, err
	}
	created, err := s.Task(ctx, wid, task.ID)
	if err != nil {
		return Message{}, Message{}, Task{}, err
	}
	return user, assistant, created, nil
}

func (s *Store) saveChatRun(ctx context.Context, wid, sessionID, agentID, prompt, runID, status string, task *Task, attachments ...MessageAttachment) (Message, Message, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Message{}, Message{}, err
	}
	defer tx.Rollback(ctx)
	if task != nil && task.DelegationSession != nil {
		child := task.DelegationSession
		_, err = tx.Exec(ctx, `INSERT INTO chat_sessions(id,workspace_id,title,agent_id,project_id,execution_runtime_id,workspace_key,workspace_kind,workspace_source,workspace_ref,workspace_subdir,execution_mode,parent_conversation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, child.ID, wid, child.Title, child.AgentID, child.ProjectID, child.ExecutionRuntimeID, child.WorkspaceKey, child.WorkspaceKind, child.WorkspaceSource, child.WorkspaceRef, child.WorkspaceSubdir, child.ExecutionMode, child.ParentConversationID)
		if err != nil {
			return Message{}, Message{}, err
		}
	}
	now := time.Now()
	user := Message{ID: uuid.NewString(), WorkspaceID: wid, SessionID: sessionID, Role: "user", Content: prompt, Status: "complete", CreatedAt: now, UpdatedAt: now}
	assistant := Message{ID: uuid.NewString(), WorkspaceID: wid, SessionID: sessionID, Role: "agent", Status: status, RelayRunID: &runID, CreatedAt: now, UpdatedAt: now}
	if task != nil {
		user.Context = task.MessageContext
		assistant.Context = task.MessageContext
	}
	_, err = tx.Exec(ctx, `INSERT INTO messages(id,workspace_id,session_id,role,content,status,created_at,updated_at,context) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8)`, user.ID, wid, sessionID, user.Role, user.Content, user.Status, now, user.Context)
	if err != nil {
		return Message{}, Message{}, err
	}
	for index := range attachments {
		item := &attachments[index]
		item.ID = uuid.NewString()
		item.MessageID = user.ID
		item.CreatedAt = now
		_, err = tx.Exec(ctx, `INSERT INTO message_attachments(id,workspace_id,session_id,message_id,name,content_type,size,content,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, item.ID, wid, sessionID, user.ID, item.Name, item.ContentType, item.Size, item.Content, now)
		if err != nil {
			return Message{}, Message{}, err
		}
	}
	user.Attachments = attachments
	_, err = tx.Exec(ctx, `INSERT INTO messages(id,workspace_id,session_id,role,content,status,relay_run_id,created_at,updated_at,context) VALUES($1,$2,$3,$4,'',$5,$6,$7,$7,$8)`, assistant.ID, wid, sessionID, assistant.Role, status, runID, now, assistant.Context)
	if err != nil {
		return Message{}, Message{}, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO run_links(relay_run_id,workspace_id,purpose,session_id,agent_id,status) VALUES($1,$2,'chat',$3,$4,$5)`, runID, wid, sessionID, agentID, status)
	if err != nil {
		return Message{}, Message{}, err
	}
	if err := captureRunUsage(ctx, tx, wid, runID); err != nil {
		return Message{}, Message{}, err
	}
	if task != nil {
		if task.ID == "" {
			task.ID = uuid.NewString()
		}
		if len(task.Metadata) == 0 {
			task.Metadata = json.RawMessage(`{}`)
		}
		_, err = tx.Exec(ctx, `INSERT INTO tasks(id,workspace_id,conversation_id,relay_run_id,agent_id,user_message_id,assistant_message_id,source,idempotency_key,status,metadata,parent_conversation_id,started_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())`,
			task.ID, wid, sessionID, runID, agentID, user.ID, assistant.ID, task.Source, task.IdempotencyKey, status, task.Metadata, task.ParentConversationID)
		if err != nil {
			return Message{}, Message{}, err
		}
		if err := saveCoordinationTurn(ctx, tx, task); err != nil {
			return Message{}, Message{}, err
		}
		if task.CreatedForParent != "" {
			if _, err = tx.Exec(ctx, `UPDATE chat_sessions SET parent_conversation_id=$3,title=$4 WHERE id=$1 AND workspace_id=$2`, sessionID, wid, task.CreatedForParent, task.ChildTitle); err != nil {
				return Message{}, Message{}, err
			}
		}

	}
	sessionAgentID := agentID
	if assistant.Context != nil && assistant.Context.Delegated && (task == nil || task.ParentConversationID == nil) {
		sessionAgentID = assistant.Context.OwnerAgentID
	}
	var modelOverride, reasoningEffort *string
	if assistant.Context != nil {
		modelOverride = assistant.Context.ModelOverride
		reasoningEffort = assistant.Context.ReasoningEffort
	}
	_, err = tx.Exec(ctx, `UPDATE chat_sessions SET agent_id=$3,updated_at=$4,model_override=$5,reasoning_effort=$6 WHERE workspace_id=$1 AND id=$2`, wid, sessionID, sessionAgentID, now, modelOverride, reasoningEffort)
	if err != nil {
		return Message{}, Message{}, err
	}
	if task != nil && task.ParentConversationID != nil {
		parentID := *task.ParentConversationID
		parentUser := user
		parentUser.ID = uuid.NewString()
		parentUser.SessionID = parentID
		parentUser.Attachments = nil
		parentAssistant := assistant
		parentAssistant.ID = uuid.NewString()
		parentAssistant.SessionID = parentID
		_, err = tx.Exec(ctx, `INSERT INTO messages(id,workspace_id,session_id,role,content,status,created_at,updated_at,context) VALUES($1,$2,$3,'user',$4,'complete',$5,$5,$6)`, parentUser.ID, wid, parentID, prompt, now, parentUser.Context)
		if err != nil {
			return Message{}, Message{}, err
		}
		for _, attachment := range attachments {
			attachment.ID = uuid.NewString()
			attachment.MessageID = parentUser.ID
			_, err = tx.Exec(ctx, `INSERT INTO message_attachments(id,workspace_id,session_id,message_id,name,content_type,size,content,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, attachment.ID, wid, parentID, parentUser.ID, attachment.Name, attachment.ContentType, attachment.Size, attachment.Content, now)
			if err != nil {
				return Message{}, Message{}, err
			}
			parentUser.Attachments = append(parentUser.Attachments, attachment)
		}
		_, err = tx.Exec(ctx, `INSERT INTO messages(id,workspace_id,session_id,role,content,status,relay_run_id,created_at,updated_at,context) VALUES($1,$2,$3,'agent','',$4,$5,$6,$6,$7)`, parentAssistant.ID, wid, parentID, status, runID, now, parentAssistant.Context)
		if err != nil {
			return Message{}, Message{}, err
		}
		_, err = tx.Exec(ctx, `UPDATE chat_sessions SET updated_at=$3 WHERE workspace_id=$1 AND id=$2`, wid, parentID, now)
		if err != nil {
			return Message{}, Message{}, err
		}
		user, assistant = parentUser, parentAssistant
	}
	if err = tx.Commit(ctx); err != nil {
		return Message{}, Message{}, err
	}
	return user, assistant, nil
}

const taskColumns = `id,workspace_id,conversation_id,relay_run_id,agent_id,user_message_id,assistant_message_id,source,idempotency_key,status,result,error,metadata,parent_conversation_id,created_at,updated_at,started_at,completed_at`

func scanTask(row pgx.Row) (Task, error) {
	var task Task
	err := row.Scan(&task.ID, &task.WorkspaceID, &task.ConversationID, &task.RelayRunID, &task.AgentID, &task.UserMessageID, &task.AssistantMessageID, &task.Source, &task.IdempotencyKey, &task.Status, &task.Result, &task.Error, &task.Metadata, &task.ParentConversationID, &task.CreatedAt, &task.UpdatedAt, &task.StartedAt, &task.CompletedAt)
	return task, err
}

func (s *Store) Task(ctx context.Context, wid, id string) (Task, error) {
	task, err := scanTask(s.pool.QueryRow(ctx, `SELECT `+taskColumns+` FROM tasks WHERE workspace_id=$1 AND id=$2`, wid, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, ErrNotFound
	}
	return task, err
}

func (s *Store) TaskByIdempotencyKey(ctx context.Context, wid, key string) (Task, error) {
	task, err := scanTask(s.pool.QueryRow(ctx, `SELECT `+taskColumns+` FROM tasks WHERE workspace_id=$1 AND idempotency_key=$2`, wid, key))
	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, ErrNotFound
	}
	return task, err
}

func (s *Store) ActiveConversationTask(ctx context.Context, wid, conversationID string) (Task, error) {
	task, err := scanTask(s.pool.QueryRow(ctx, `SELECT `+taskColumns+` FROM tasks WHERE workspace_id=$1 AND conversation_id=$2 AND status NOT IN ('succeeded','failed','cancelled') ORDER BY created_at DESC LIMIT 1`, wid, conversationID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, ErrNotFound
	}
	return task, err
}

func (s *Store) TaskMessages(ctx context.Context, wid string, task Task) (Message, Message, error) {
	if task.ParentConversationID != nil {
		messages, err := s.Messages(ctx, wid, *task.ParentConversationID)
		if err != nil {
			return Message{}, Message{}, err
		}
		var user, assistant Message
		for _, message := range messages {
			if message.Context != nil && message.Context.TaskID == task.ID {
				if message.Role == "user" {
					user = message
				} else {
					assistant = message
				}
			}
		}
		if user.ID == "" || assistant.ID == "" {
			return Message{}, Message{}, ErrNotFound
		}
		return user, assistant, nil
	}

	user, err := s.Message(ctx, wid, task.UserMessageID)
	if err != nil {
		return Message{}, Message{}, err
	}
	assistant, err := s.Message(ctx, wid, task.AssistantMessageID)
	return user, assistant, err
}

// TryConversationLock serializes the short submission critical section across
// all Steer Server replicas. The lock is released by the returned function.
func (s *Store) TryConversationLock(ctx context.Context, wid, conversationID string) (func(), error) {
	connection, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, err
	}
	var locked bool
	err = connection.QueryRow(ctx, `SELECT pg_try_advisory_lock(hashtextextended($1, 0))`, wid+":"+conversationID).Scan(&locked)
	if err != nil {
		connection.Release()
		return nil, err
	}
	if !locked {
		connection.Release()
		return nil, ErrConversationBusy
	}
	return func() {
		_, _ = connection.Exec(context.Background(), `SELECT pg_advisory_unlock(hashtextextended($1, 0))`, wid+":"+conversationID)
		connection.Release()
	}, nil
}

func (s *Store) SaveSystemRun(ctx context.Context, wid, agentID, purpose, runID, status string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `INSERT INTO run_links(relay_run_id,workspace_id,purpose,agent_id,status) VALUES($1,$2,$3,$4,$5)`, runID, wid, purpose, agentID, status)
	if err != nil {
		return err
	}
	if err := captureRunUsage(ctx, tx, wid, runID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) MessageAttachment(ctx context.Context, wid, messageID, attachmentID string) (MessageAttachment, error) {
	var item MessageAttachment
	err := s.pool.QueryRow(ctx, `SELECT id,message_id,name,content_type,size,content,created_at FROM message_attachments WHERE workspace_id=$1 AND message_id=$2 AND id=$3`, wid, messageID, attachmentID).Scan(&item.ID, &item.MessageID, &item.Name, &item.ContentType, &item.Size, &item.Content, &item.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return MessageAttachment{}, ErrNotFound
	}
	return item, err
}

func (s *Store) UpdateRun(ctx context.Context, wid, runID, status, content string, runErr *string, lastSeq int) error {
	return s.updateRun(ctx, wid, runID, status, &content, runErr, &lastSeq)
}

// UpdateRunStatus records the authoritative Relay status without requiring an
// event snapshot or overwriting content already projected from one.
func (s *Store) UpdateRunStatus(ctx context.Context, wid, runID, status string, runErr *string) error {
	return s.updateRun(ctx, wid, runID, status, nil, runErr, nil)
}

func (s *Store) updateRun(ctx context.Context, wid, runID, status string, content, runErr *string, lastSeq *int) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// Ignore stale polls (including a delayed running response after success).
	var previousStatus string
	var previousSeq int
	err = tx.QueryRow(ctx, `SELECT status,last_event_sequence FROM run_links WHERE workspace_id=$1 AND relay_run_id=$2 FOR UPDATE`, wid, runID).Scan(&previousStatus, &previousSeq)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if (lastSeq != nil && *lastSeq < previousSeq) || (isTerminal(previousStatus) && (previousStatus != status || lastSeq == nil)) {
		return nil
	}
	_, err = tx.Exec(ctx, `UPDATE messages SET content=COALESCE($3,content),status=$4,error=$5,updated_at=now() WHERE workspace_id=$1 AND relay_run_id=$2`, wid, runID, content, status, runErr)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE run_links SET status=$3,summary=COALESCE($4,summary),error=$5,last_event_sequence=COALESCE($6,last_event_sequence),updated_at=now() WHERE workspace_id=$1 AND relay_run_id=$2`, wid, runID, status, content, runErr, lastSeq)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE tasks SET status=$3,result=COALESCE($4,result),error=$5,updated_at=now(),completed_at=CASE WHEN $3 IN ('succeeded','failed','cancelled') THEN COALESCE(completed_at,now()) ELSE completed_at END WHERE workspace_id=$1 AND relay_run_id=$2`, wid, runID, status, content, runErr)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
func isTerminal(status string) bool {
	return status == "succeeded" || status == "failed" || status == "cancelled"
}
func (s *Store) RunLink(ctx context.Context, wid, runID string) (RunLink, error) {
	var x RunLink
	err := s.pool.QueryRow(ctx, `SELECT relay_run_id,workspace_id,purpose,session_id,agent_id,status,summary,error,acknowledged_at,created_at,updated_at FROM run_links WHERE workspace_id=$1 AND relay_run_id=$2`, wid, runID).Scan(&x.RelayRunID, &x.WorkspaceID, &x.Purpose, &x.SessionID, &x.AgentID, &x.Status, &x.Summary, &x.Error, &x.AcknowledgedAt, &x.CreatedAt, &x.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return RunLink{}, ErrNotFound
	}
	return x, err
}

func (s *Store) LatestProjectRunID(ctx context.Context, wid, projectID string) (string, error) {
	var runID string
	err := s.pool.QueryRow(ctx, `SELECT run_links.relay_run_id
		FROM run_links
		JOIN chat_sessions ON chat_sessions.workspace_id=run_links.workspace_id AND chat_sessions.id=run_links.session_id
		WHERE run_links.workspace_id=$1 AND chat_sessions.project_id=$2 AND run_links.purpose='chat'
		ORDER BY run_links.created_at DESC LIMIT 1`, wid, projectID).Scan(&runID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return runID, err
}

// ProjectRunLinks returns actual executions newest first. updated_at is not
// suitable for choosing the newest run because ordinary status synchronization
// also updates it and can make an older run appear newer than a later one.
func (s *Store) LatestProjectAgentID(ctx context.Context, wid, projectID string) (string, error) {
	var agentID string
	err := s.pool.QueryRow(ctx, `SELECT agent_id FROM chat_sessions
		WHERE workspace_id=$1 AND project_id=$2
		ORDER BY created_at DESC LIMIT 1`, wid, projectID).Scan(&agentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return agentID, err
}

func (s *Store) LatestUnacknowledgedSystemRun(ctx context.Context, wid, purpose string, from, to time.Time) (RunLink, error) {
	var x RunLink
	err := s.pool.QueryRow(ctx, `SELECT relay_run_id,workspace_id,purpose,session_id,agent_id,status,summary,error,acknowledged_at,created_at,updated_at
		FROM run_links WHERE workspace_id=$1 AND purpose=$2 AND session_id IS NULL AND acknowledged_at IS NULL
			AND created_at >= $3 AND created_at < $4 ORDER BY created_at DESC LIMIT 1`, wid, purpose, from, to).Scan(&x.RelayRunID, &x.WorkspaceID, &x.Purpose, &x.SessionID, &x.AgentID, &x.Status, &x.Summary, &x.Error, &x.AcknowledgedAt, &x.CreatedAt, &x.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return RunLink{}, ErrNotFound
	}
	return x, err
}

func (s *Store) UnacknowledgedSystemRun(ctx context.Context, wid, purpose string) (RunLink, error) {
	var x RunLink
	err := s.pool.QueryRow(ctx, `SELECT relay_run_id,workspace_id,purpose,session_id,agent_id,status,summary,error,acknowledged_at,created_at,updated_at
		FROM run_links WHERE workspace_id=$1 AND purpose=$2 AND session_id IS NULL AND acknowledged_at IS NULL
		ORDER BY created_at DESC LIMIT 1`, wid, purpose).Scan(&x.RelayRunID, &x.WorkspaceID, &x.Purpose, &x.SessionID, &x.AgentID, &x.Status, &x.Summary, &x.Error, &x.AcknowledgedAt, &x.CreatedAt, &x.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return RunLink{}, ErrNotFound
	}
	return x, err
}

func (s *Store) AcknowledgeSystemRun(ctx context.Context, wid, runID, purpose string) error {
	result, err := s.pool.Exec(ctx, `UPDATE run_links SET acknowledged_at=now(),updated_at=now() WHERE workspace_id=$1 AND relay_run_id=$2 AND purpose=$3 AND session_id IS NULL`, wid, runID, purpose)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) Artifacts(ctx context.Context, wid string) ([]Artifact, error) {
	rows, err := s.pool.Query(ctx, `SELECT id,workspace_id,relay_artifact_id,relay_run_id,name,type,ref,content_type,size,state,created_at FROM artifacts WHERE workspace_id=$1 AND type NOT ILIKE '%instruction%' AND type NOT ILIKE '%final_message%' AND name NOT ILIKE '%-last-message.%' ORDER BY created_at DESC`, wid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Artifact{}
	for rows.Next() {
		var x Artifact
		if err := rows.Scan(&x.ID, &x.WorkspaceID, &x.RelayArtifactID, &x.RelayRunID, &x.Name, &x.Type, &x.Ref, &x.ContentType, &x.Size, &x.State, &x.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func (s *Store) RunArtifacts(ctx context.Context, wid, runID string) ([]Artifact, error) {
	rows, err := s.pool.Query(ctx, `SELECT id,workspace_id,relay_artifact_id,relay_run_id,name,type,ref,content_type,size,state,created_at FROM artifacts WHERE workspace_id=$1 AND relay_run_id=$2 AND type NOT ILIKE '%instruction%' AND type NOT ILIKE '%final_message%' AND name NOT ILIKE '%-last-message.%' ORDER BY created_at`, wid, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Artifact{}
	for rows.Next() {
		var item Artifact
		if err := rows.Scan(&item.ID, &item.WorkspaceID, &item.RelayArtifactID, &item.RelayRunID, &item.Name, &item.Type, &item.Ref, &item.ContentType, &item.Size, &item.State, &item.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) Artifact(ctx context.Context, wid, id string) (Artifact, error) {
	var x Artifact
	err := s.pool.QueryRow(ctx, `SELECT id,workspace_id,relay_artifact_id,relay_run_id,name,type,ref,content_type,size,state,created_at FROM artifacts WHERE workspace_id=$1 AND id=$2`, wid, id).Scan(&x.ID, &x.WorkspaceID, &x.RelayArtifactID, &x.RelayRunID, &x.Name, &x.Type, &x.Ref, &x.ContentType, &x.Size, &x.State, &x.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Artifact{}, ErrNotFound
	}
	return x, err
}
func (s *Store) UpsertArtifact(ctx context.Context, wid string, link RunLink, id, name, typ, ref, contentType string, size int64) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO artifacts(id,workspace_id,relay_artifact_id,relay_run_id,name,type,ref,content_type,size,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'ready') ON CONFLICT(workspace_id,relay_artifact_id) WHERE relay_artifact_id IS NOT NULL DO UPDATE SET name=EXCLUDED.name,type=EXCLUDED.type,ref=EXCLUDED.ref,content_type=EXCLUDED.content_type,size=EXCLUDED.size`, uuid.NewString(), wid, id, link.RelayRunID, name, typ, ref, contentType, size)
	return err
}

// PendingDelegations lets a parent refresh results before its Agent resumes.
func (s *Store) PendingDelegations(ctx context.Context, wid, sessionID string) ([]Task, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+taskColumns+` FROM tasks WHERE workspace_id=$1 AND parent_conversation_id=$2 AND status NOT IN ('succeeded','failed','cancelled')`, wid, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Task{}
	for rows.Next() {
		task, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, task)
	}
	return out, rows.Err()
}

// GetOrCreateServerSetting atomically inserts defaultValue if key does not
// exist yet and returns the persisted value.
func (s *Store) GetOrCreateServerSetting(ctx context.Context, key, defaultValue string) (string, error) {
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO server_settings (key, value)
		VALUES ($1, $2)
		ON CONFLICT (key) DO NOTHING
	`, key, defaultValue); err != nil {
		return "", err
	}
	var val string
	if err := s.pool.QueryRow(ctx, `SELECT value FROM server_settings WHERE key = $1`, key).Scan(&val); err != nil {
		return "", err
	}
	return val, nil
}

func (s *Store) UserSandboxCredential(ctx context.Context, openID, provider string) ([]byte, error) {
	var ciphertext []byte
	err := s.pool.QueryRow(ctx, `SELECT ciphertext FROM user_sandbox_credentials WHERE open_id = $1 AND provider = $2`, openID, provider).Scan(&ciphertext)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return ciphertext, err
}

func (s *Store) UpsertUserSandboxCredential(ctx context.Context, openID, provider string, ciphertext []byte) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO user_sandbox_credentials (open_id, provider, ciphertext, updated_at)
		VALUES ($1, $2, $3, NOW())
		ON CONFLICT (open_id, provider) DO UPDATE
		SET ciphertext = EXCLUDED.ciphertext, updated_at = NOW()
	`, openID, provider, ciphertext)
	return err
}
