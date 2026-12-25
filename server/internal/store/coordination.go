package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
)

type CoordinationTarget struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	Title string `json:"title"`
}
type CoordinationTurn struct {
	TaskID, Workspace, Parent, Project, Agent, User, RunID, Phase, Envelope string
	Depth                                                                   int
	Candidates                                                              []CoordinationTarget
}
type Assignment struct {
	AgentID   string     `json:"-"`
	ID        string     `json:"id"`
	SessionID string     `json:"sessionId"`
	New       bool       `json:"new"`
	Title     string     `json:"title"`
	Goal      string     `json:"-"`
	Status    string     `json:"status"`
	Result    string     `json:"-"`
	Started   time.Time  `json:"startedAt"`
	Completed *time.Time `json:"completedAt,omitempty"`
}

// Restrict automatic work to the owner's private project sessions. In particular,
// a collaborator's access to a single conversation does not grant project access.
const privateSession = ` FROM chat_sessions s JOIN workspaces w ON w.id=s.workspace_id JOIN projects p ON p.id=s.project_id WHERE s.workspace_id=$1 AND s.project_id=$2 AND w.owner_user_id=$3 AND p.deleted_at IS NULL AND p.shared_source_project_id IS NULL AND s.shared_agent_grant_id IS NULL AND NOT s.archived AND NOT EXISTS(SELECT 1 FROM resource_shares g WHERE g.kind='session' AND g.resource_id=s.id AND g.status IN ('pending','accepted')) `

func (s *Store) CoordinationAllowed(ctx context.Context, w, p, u, id string) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1`+privateSession+`AND s.id=$4)`, w, p, u, id).Scan(&ok)
	return ok, err
}
func (s *Store) CoordinationTargets(ctx context.Context, w, p, u, parent string) ([]CoordinationTarget, error) {
	rows, err := s.pool.Query(ctx, `SELECT 'session',s.id,s.title`+privateSession+` AND NOT s.auto_approve AND s.id<>$4 AND (s.parent_conversation_id IS NULL OR s.parent_conversation_id=$4) ORDER BY s.updated_at DESC LIMIT 32`, w, p, u, parent)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[CoordinationTarget])
}
func (s *Store) CoordinationCurrent(ctx context.Context, w, parent, task string) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM coordination_turns WHERE task_id=$3 AND phase IN ('decision','children')) AND COALESCE((SELECT id=$3 FROM tasks WHERE workspace_id=$1 AND conversation_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1),false)`, w, parent, task).Scan(&ok)
	return ok, err
}
func (s *Store) NextCoordinationTurn(ctx context.Context) (CoordinationTurn, error) {
	var t CoordinationTurn
	err := s.pool.QueryRow(ctx, `WITH due AS (SELECT task_id FROM coordination_turns WHERE phase IN ('decision','children') AND next_check<=now() ORDER BY next_check LIMIT 1 FOR UPDATE SKIP LOCKED), leased AS (UPDATE coordination_turns c SET next_check=now()+interval '45 seconds' FROM due WHERE c.task_id=due.task_id RETURNING c.*) SELECT t.id,t.workspace_id,t.conversation_id,s.project_id,t.agent_id,m.context->>'userId',t.relay_run_id,c.phase,c.envelope,c.depth,c.candidates FROM leased c JOIN tasks t ON t.id=c.task_id JOIN messages m ON m.id=t.user_message_id JOIN chat_sessions s ON s.id=t.conversation_id`).Scan(&t.TaskID, &t.Workspace, &t.Parent, &t.Project, &t.Agent, &t.User, &t.RunID, &t.Phase, &t.Envelope, &t.Depth, &t.Candidates)
	return t, err
}
func (s *Store) SetCoordinationPhase(ctx context.Context, id, phase string) error {
	_, err := s.pool.Exec(ctx, `WITH closed AS (UPDATE coordination_assignments SET status='cancelled',completed_at=now() WHERE turn_id=$1 AND $2='superseded' AND completed_at IS NULL) UPDATE coordination_turns SET phase=$2,next_check=now()+interval '4 seconds' WHERE task_id=$1 AND phase IN ('decision','children')`, id, phase)
	return err
}
func (s *Store) SaveAssignments(ctx context.Context, turn string, items []Assignment) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var phase string
	if err := tx.QueryRow(ctx, `SELECT phase FROM coordination_turns WHERE task_id=$1 FOR UPDATE`, turn).Scan(&phase); err != nil {
		return err
	}
	if phase != "decision" {
		return nil
	}
	for _, a := range items {
		if _, err = tx.Exec(ctx, `INSERT INTO coordination_assignments(id,turn_id,session_id,is_new,title,goal,agent_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING`, a.ID, turn, a.SessionID, a.New, a.Title, a.Goal, a.AgentID); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(ctx, `UPDATE coordination_turns SET phase='children',next_check=now() WHERE task_id=$1`, turn); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
func (s *Store) Assignments(ctx context.Context, turn string) ([]Assignment, error) {
	rows, err := s.pool.Query(ctx, `SELECT agent_id,id,session_id,is_new,title,goal,status,result,created_at,completed_at FROM coordination_assignments WHERE turn_id=$1 ORDER BY created_at,id`, turn)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Assignment])
}
func (s *Store) SetAssignment(ctx context.Context, id, status, result string, done bool) error {
	_, err := s.pool.Exec(ctx, `UPDATE coordination_assignments SET status=$2,result=$3,completed_at=CASE WHEN $4 THEN now() END WHERE id=$1 AND completed_at IS NULL`, id, status, result, done)
	return err
}
func saveCoordinationTurn(ctx context.Context, tx pgx.Tx, task *Task) error {
	c := task.Coordination
	if c == nil {
		return nil
	}
	targets, err := json.Marshal(c.Candidates)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO coordination_turns(task_id,envelope,candidates,depth) VALUES($1,$2,$3,$4)`, task.ID, c.Envelope, targets, c.Depth)
	return err
}

// Attach live assignment rows only to the coordinator's own assistant message.
func (s *Store) CoordinationMessages(ctx context.Context, w, parent string, messages []Message) error {
	rows, err := s.pool.Query(ctx, `SELECT t.assistant_message_id,c.phase,a.id,a.session_id,a.is_new,a.title,a.status,a.created_at,a.completed_at FROM tasks t JOIN coordination_turns c ON c.task_id=t.id LEFT JOIN coordination_assignments a ON a.turn_id=t.id WHERE t.workspace_id=$1 AND t.conversation_id=$2 ORDER BY a.created_at,a.id`, w, parent)
	if err != nil {
		return err
	}
	defer rows.Close()
	byID := map[string]*MessageContext{}
	for i := range messages {
		m := &messages[i]
		if m.Context != nil {
			m.Context.CoordinationWatch = false
			byID[m.ID] = m.Context
		}
	}
	for rows.Next() {
		var msg, phase string
		var id, session, title, status *string
		var fresh *bool
		var start, end *time.Time
		if err := rows.Scan(&msg, &phase, &id, &session, &fresh, &title, &status, &start, &end); err != nil {
			return err
		}
		if c := byID[msg]; c != nil {
			c.CoordinationWatch = phase == "decision" || phase == "children"
			if id != nil {
				c.Assignments = append(c.Assignments, Assignment{ID: *id, SessionID: *session, Title: *title, New: *fresh, Status: *status, Started: *start, Completed: end})
			}
		}
	}
	return rows.Err()
}
func (s *Store) CoordinationNavigation(ctx context.Context, w string, sessions []Session) error {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT ON(t.conversation_id,a.session_id) t.conversation_id,a.id,a.session_id,a.is_new,a.title,a.status,a.created_at,a.completed_at FROM tasks t JOIN coordination_assignments a ON a.turn_id=t.id JOIN chat_sessions child ON child.id=a.session_id WHERE t.workspace_id=$1 ORDER BY t.conversation_id,a.session_id,a.created_at DESC`, w)
	if err != nil {
		return err
	}
	defer rows.Close()
	index := map[string]*Session{}
	for i := range sessions {
		index[sessions[i].ID] = &sessions[i]
	}
	for rows.Next() {
		var parent string
		var a Assignment
		if err := rows.Scan(&parent, &a.ID, &a.SessionID, &a.New, &a.Title, &a.Status, &a.Started, &a.Completed); err != nil {
			return err
		}
		if p := index[parent]; p != nil {
			p.Assignments = append(p.Assignments, a)
		}
	}
	return rows.Err()
}
