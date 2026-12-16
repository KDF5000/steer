package api

import (
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/KDF5000/steer/server/internal/store"
	"github.com/jackc/pgx/v5/pgconn"
)

type integrationInput struct {
	Name              string                         `json:"name"`
	AppID             string                         `json:"appId"`
	AppSecret         string                         `json:"appSecret"`
	AuthMethod        string                         `json:"authMethod"`
	AgentID           string                         `json:"agentId"`
	ProjectID         *string                        `json:"projectId"`
	DefaultModel      *string                        `json:"defaultModel"`
	ExecutionMode     string                         `json:"executionMode"`
	AllowedRuntimeIDs []string                       `json:"allowedRuntimeIds"`
	PreloadRepos      []store.IntegrationPreloadRepo `json:"preloadRepos"`
	Enabled           *bool                          `json:"enabled"`
	StreamReplies     *bool                          `json:"streamReplies"`
}

func (s *Server) listIntegrations(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.WorkspaceIntegrations(r.Context(), s.workspace(r))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) validateIntegrationInput(r *http.Request, input *integrationInput, existing *store.WorkspaceIntegration) ([]byte, error) {
	input.Name = strings.TrimSpace(input.Name)
	input.AppID = strings.TrimSpace(input.AppID)
	input.AppSecret = strings.TrimSpace(input.AppSecret)
	input.AgentID = strings.TrimSpace(input.AgentID)
	if input.Name == "" || input.AppID == "" || input.AgentID == "" {
		return nil, taskRequestError{Status: http.StatusBadRequest, Message: "name, appId, and agentId are required"}
	}
	agent, err := s.store.Agent(r.Context(), s.workspace(r), input.AgentID)
	if err != nil {
		return nil, err
	}
	mode := strings.ToLower(strings.TrimSpace(input.ExecutionMode))
	if mode == "" {
		if existing != nil && existing.ExecutionMode != "" {
			mode = existing.ExecutionMode
		} else {
			mode = "fixed"
		}
	}
	if mode != "fixed" && mode != "pool" {
		return nil, taskRequestError{Status: http.StatusBadRequest, Message: "executionMode must be 'fixed' or 'pool'."}
	}
	input.ExecutionMode = mode

	if mode == "pool" {
		seen := map[string]bool{}
		cleaned := make([]string, 0, len(input.AllowedRuntimeIDs))
		for _, id := range input.AllowedRuntimeIDs {
			trimmed := strings.TrimSpace(id)
			if trimmed == "" || seen[trimmed] {
				continue
			}
			provider, providerErr := s.runtimeProvider(r.Context(), s.workspace(r), trimmed)
			if providerErr != nil {
				return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Allowed execution Runtime must be assigned to this workspace."}
			}
			if provider != agent.RuntimeProvider {
				return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Allowed execution Runtime provider does not match the selected Agent."}
			}
			seen[trimmed] = true
			cleaned = append(cleaned, trimmed)
		}
		if len(cleaned) == 0 {
			return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Multi-machine pool mode requires selecting at least one compatible Runtime."}
		}
		input.AllowedRuntimeIDs = cleaned

		cleanedRepos := make([]store.IntegrationPreloadRepo, 0, len(input.PreloadRepos))
		seenSubdirs := map[string]bool{}
		for _, item := range input.PreloadRepos {
			repo := normalizePreloadRepoPath(item.Repo)
			branch := strings.TrimSpace(item.Branch)
			subdir := strings.Trim(strings.TrimSpace(item.Subdir), "/")
			if repo == "" {
				continue
			}
			if strings.Contains(repo, "..") || strings.Contains(branch, "..") {
				return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Invalid preload repository or branch name."}
			}
			if subdir == "" {
				parts := strings.Split(repo, "/")
				base := parts[len(parts)-1]
				if branch != "" {
					subdir = base + "-" + strings.NewReplacer("/", "-", " ", "-").Replace(branch)
				} else {
					subdir = base
				}
			}
			if strings.Contains(subdir, "..") || strings.HasPrefix(subdir, "/") || strings.Contains(subdir, "\\") {
				return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Preload repository subdir must be a relative path without '..'."}
			}
			if seenSubdirs[subdir] {
				return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Duplicate preload repository target directory: " + subdir}
			}
			seenSubdirs[subdir] = true
			cleanedRepos = append(cleanedRepos, store.IntegrationPreloadRepo{Repo: repo, Branch: branch, Subdir: subdir})
		}
		input.PreloadRepos = cleanedRepos
	} else {
		input.AllowedRuntimeIDs = []string{}
		input.PreloadRepos = []store.IntegrationPreloadRepo{}
	}
	if mode == "pool" {
		input.ProjectID = nil
	} else if input.ProjectID != nil {
		projectID := strings.TrimSpace(*input.ProjectID)
		input.ProjectID = nil
		if projectID != "" {
			project, err := s.store.Project(r.Context(), s.workspace(r), projectID)
			if err != nil || project.DeletedAt != nil {
				return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Default Project must be an available Project in this workspace."}
			}
			input.ProjectID = &project.ID
		}
	}
	model := strings.TrimSpace(value(input.DefaultModel))
	if input.DefaultModel == nil && existing != nil {
		model = existing.DefaultModel
	}
	input.DefaultModel = &model
	if len(model) > 256 || strings.ContainsAny(model, "\r\n\x00") {
		return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Invalid default model name."}
	}
	if model != "" && (existing == nil || model != existing.DefaultModel || input.AgentID != existing.AgentID || mode != existing.ExecutionMode || value(input.ProjectID) != value(existing.ProjectID) || !slices.Equal(input.AllowedRuntimeIDs, existing.AllowedRuntimeIDs)) {
		integration := store.WorkspaceIntegration{WorkspaceID: s.workspace(r), AgentID: input.AgentID, ExecutionMode: mode, AllowedRuntimeIDs: input.AllowedRuntimeIDs}
		runtime, _, _, err := s.integrations.feishuModelRuntime(r.Context(), integration, feishuCardContext{ProjectID: value(input.ProjectID)})
		if err != nil {
			return nil, err
		}
		if !feishuRuntimeHasModel(runtime, model) {
			message := "Default model is not available on the selected Runtime."
			if mode == "pool" {
				message = "Default model must be available on every selected Pool Runtime."
			}
			return nil, taskRequestError{Status: http.StatusBadRequest, Message: message}
		}
	}
	return s.feishuIntegrationCredentials(input, existing)
}

func normalizePreloadRepoPath(raw string) string {
	s := strings.TrimSpace(raw)
	for _, prefix := range []string{"https://code.byted.org/", "http://code.byted.org/", "git@code.byted.org:", "code.byted.org/"} {
		if strings.HasPrefix(s, prefix) {
			s = strings.TrimPrefix(s, prefix)
			break
		}
	}
	s = strings.TrimSuffix(s, ".git")
	return strings.Trim(s, "/")
}

func (s *Server) createFeishuIntegration(w http.ResponseWriter, r *http.Request) {
	var input integrationInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, err)
		return
	}
	credentials, err := s.validateIntegrationInput(r, &input, nil)
	if err != nil {
		writeTaskError(w, err)
		return
	}
	enabled := true
	if input.Enabled != nil {
		enabled = *input.Enabled
	}
	status := "connecting"
	if !enabled {
		status = "disabled"
	}
	created, err := s.store.CreateWorkspaceIntegration(r.Context(), store.WorkspaceIntegration{
		WorkspaceID: s.workspace(r), Provider: "feishu", Name: input.Name, ExternalAppID: input.AppID,
		AuthMethod: input.AuthMethod, EncryptedCredentials: credentials, AgentID: input.AgentID, ProjectID: input.ProjectID, DefaultModel: value(input.DefaultModel),
		ExecutionMode: input.ExecutionMode, AllowedRuntimeIDs: input.AllowedRuntimeIDs, PreloadRepos: input.PreloadRepos,
		Enabled: enabled, Status: status, CreatedByUserID: userFromContext(r.Context()).ID,
		StreamReplies: input.StreamReplies != nil && *input.StreamReplies,
	})
	if err != nil {
		writeIntegrationError(w, err)
		return
	}
	if enabled {
		s.integrations.Restart(created.ID)
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) updateIntegration(w http.ResponseWriter, r *http.Request) {
	existing, err := s.store.WorkspaceIntegration(r.Context(), s.workspace(r), r.PathValue("id"))
	if err != nil {
		writeError(w, err)
		return
	}
	var input integrationInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, err)
		return
	}
	credentials, err := s.validateIntegrationInput(r, &input, &existing)
	if err != nil {
		writeTaskError(w, err)
		return
	}
	enabled := existing.Enabled
	if input.Enabled != nil {
		enabled = *input.Enabled
	}
	bindingChanged := existing.ExternalAppID != input.AppID || existing.AgentID != input.AgentID || existing.ExecutionMode != input.ExecutionMode
	existing.Name, existing.ExternalAppID, existing.EncryptedCredentials = input.Name, input.AppID, credentials
	existing.AuthMethod = input.AuthMethod
	existing.AgentID, existing.ProjectID, existing.Enabled = input.AgentID, input.ProjectID, enabled
	existing.ExecutionMode = input.ExecutionMode
	existing.DefaultModel = value(input.DefaultModel)
	existing.AllowedRuntimeIDs = input.AllowedRuntimeIDs
	existing.PreloadRepos = input.PreloadRepos
	if input.StreamReplies != nil {
		existing.StreamReplies = *input.StreamReplies
	}
	existing.Status = "connecting"
	if !enabled {
		existing.Status = "disabled"
	}
	updated, err := s.store.UpdateWorkspaceIntegration(r.Context(), existing)
	if err != nil {
		writeIntegrationError(w, err)
		return
	}
	if bindingChanged {
		if err := s.store.ResetIntegrationConversations(r.Context(), existing.ID); err != nil {
			writeError(w, err)
			return
		}
	}
	s.integrations.Restart(updated.ID)
	writeJSON(w, http.StatusOK, updated)
}

func writeIntegrationError(w http.ResponseWriter, err error) {
	var postgresError *pgconn.PgError
	if errors.As(err, &postgresError) && postgresError.Code == "23505" &&
		(postgresError.ConstraintName == "workspace_integrations_provider_app_lower_idx" ||
			postgresError.ConstraintName == "workspace_integrations_provider_app_idx") {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "This Feishu app is already connected to a workspace."})
		return
	}
	writeError(w, err)
}

func (s *Server) deleteIntegration(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, err := s.store.WorkspaceIntegration(r.Context(), s.workspace(r), id); err != nil {
		writeError(w, err)
		return
	}
	s.integrations.Stop(id)
	if err := s.store.DeleteWorkspaceIntegration(r.Context(), s.workspace(r), id); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) reconnectIntegration(w http.ResponseWriter, r *http.Request) {
	item, err := s.store.WorkspaceIntegration(r.Context(), s.workspace(r), r.PathValue("id"))
	if err != nil {
		writeError(w, err)
		return
	}
	if !item.Enabled {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Enable the integration before reconnecting."})
		return
	}
	if item.AuthMethod == store.FeishuAuthClientAssertion {
		if _, err := configuredFeishuAssertionProvider(); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
	} else if s.credentialCipher == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Credential encryption is not configured."})
		return
	}
	_ = s.store.SetIntegrationStatus(r.Context(), item.ID, "connecting", false, nil)
	item.Status = "connecting"
	item.LastError = nil
	s.integrations.Restart(item.ID)
	writeJSON(w, http.StatusAccepted, item)
}
