package api

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/KDF5000/relay/controlplane"
	"github.com/KDF5000/steer/server/internal/store"
)

type runtimeCandidate struct {
	runtimeID string
	nodeID    string
	online    bool
	active    int
	capacity  int
	score     uint64
}

// selectWorkspaceRuntime picks a runtime for a new conversation using:
//  1. provider match + optional allowedRuntimeIDs whitelist
//  2. Rendezvous (HRW) consistent hashing on routingKey (e.g. Feishu sender open_id)
//  3. overflow to the next online candidate with free capacity (active < capacity)
//     when the preferred node is full or offline.
func (s *Server) selectWorkspaceRuntime(ctx context.Context, workspaceID, provider string, allowedRuntimeIDs []string, routingKey string) (string, error) {
	nodes, err := s.workspaceNodes(ctx, workspaceID)
	if err != nil {
		return "", fmt.Errorf("resolve execution Runtime: %w", err)
	}
	return pickRuntimeFromNodes(nodes, provider, allowedRuntimeIDs, routingKey)
}

func pickRuntimeFromNodes(nodes []controlplane.Node, provider string, allowedRuntimeIDs []string, routingKey string) (string, error) {
	allowedSet := make(map[string]bool, len(allowedRuntimeIDs))
	for _, id := range allowedRuntimeIDs {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			allowedSet[trimmed] = true
		}
	}

	candidates := make([]runtimeCandidate, 0)
	for _, node := range nodes {
		capLimit := node.Capacity
		if capLimit <= 0 {
			capLimit = 1
		}
		online := node.State == "" || strings.EqualFold(node.State, controlplane.NodeOnline)
		for _, rt := range node.Runtimes {
			if rt.Provider != provider {
				continue
			}
			if len(allowedSet) > 0 && !allowedSet[rt.ID] {
				continue
			}
			rtHealthy := rt.State == "" || strings.EqualFold(rt.State, "healthy")
			candidates = append(candidates, runtimeCandidate{
				runtimeID: rt.ID,
				nodeID:    node.ID,
				online:    online && rtHealthy,
				active:    node.Active,
				capacity:  capLimit,
				score:     rendezvousScore(routingKey, rt.ID),
			})
		}
	}
	if len(candidates) == 0 {
		if len(allowedSet) > 0 {
			return "", fmt.Errorf("no %s Runtime in the configured execution machine pool is assigned to this workspace", provider)
		}
		return "", fmt.Errorf("no %s Runtime is assigned to this workspace", provider)
	}

	// Deterministic Rendezvous Hashing preference order when routingKey is provided.
	if strings.TrimSpace(routingKey) != "" {
		sort.SliceStable(candidates, func(i, j int) bool {
			if candidates[i].score != candidates[j].score {
				return candidates[i].score > candidates[j].score
			}
			return candidates[i].runtimeID < candidates[j].runtimeID
		})
	}

	// 1. First online candidate in preference order with free capacity.
	for _, c := range candidates {
		if c.online && c.active < c.capacity {
			return c.runtimeID, nil
		}
	}
	// 2. All online candidates are at capacity -> pick least-loaded online candidate (tie-break by preference order).
	bestIdx := -1
	for i, c := range candidates {
		if !c.online {
			continue
		}
		if bestIdx == -1 || c.active < candidates[bestIdx].active {
			bestIdx = i
		}
	}
	if bestIdx >= 0 {
		return candidates[bestIdx].runtimeID, nil
	}
	// 3. Fallback when all nodes appear offline: return top preference so Relay can queue it.
	return candidates[0].runtimeID, nil
}

func rendezvousScore(routingKey, runtimeID string) uint64 {
	sum := sha256.Sum256([]byte(routingKey + "\x00" + runtimeID))
	return binary.BigEndian.Uint64(sum[:8])
}

func poolRuntimeHealthy(nodes []controlplane.Node, runtimeID, provider string, allowedRuntimeIDs []string) bool {
	runtimeID = strings.TrimSpace(runtimeID)
	if runtimeID == "" {
		return false
	}
	allowedSet := make(map[string]bool, len(allowedRuntimeIDs))
	for _, id := range allowedRuntimeIDs {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			allowedSet[trimmed] = true
		}
	}
	if len(allowedSet) > 0 && !allowedSet[runtimeID] {
		return false
	}
	for _, node := range nodes {
		online := node.State == "" || strings.EqualFold(node.State, controlplane.NodeOnline)
		if !online {
			continue
		}
		for _, rt := range node.Runtimes {
			if rt.ID != runtimeID || rt.Provider != provider {
				continue
			}
			rtHealthy := rt.State == "" || strings.EqualFold(rt.State, "healthy")
			if rtHealthy {
				return true
			}
		}
	}
	return false
}

func nodeIDForRuntime(nodes []controlplane.Node, runtimeID string) string {
	for _, node := range nodes {
		for _, rt := range node.Runtimes {
			if rt.ID == runtimeID {
				return node.ID
			}
		}
	}
	return runtimeNodeID(runtimeID)
}

func nodeDisplayNameForRuntime(nodes []controlplane.Node, runtimeID string) string {
	for _, node := range nodes {
		for _, rt := range node.Runtimes {
			if rt.ID == runtimeID {
				if name := strings.TrimSpace(node.Labels["hostname"]); name != "" {
					return name
				}
				return node.ID
			}
		}
	}
	return runtimeNodeID(runtimeID)
}

// resolvePoolSessionRuntime keeps an existing Pool session on its pinned node
// when that node is still online, healthy, and allowed; otherwise it fails over
// to another healthy Pool node and returns a concise user-facing notice.
func (s *Server) resolvePoolSessionRuntime(ctx context.Context, workspaceID, existingRuntimeID, provider string, allowedRuntimeIDs []string, routingKey string) (string, string, error) {
	nodes, err := s.workspaceNodes(ctx, workspaceID)
	if err != nil {
		return "", "", fmt.Errorf("resolve execution Runtime: %w", err)
	}
	nextRuntimeID, failedOver, err := failOverPoolRuntimeFromNodes(nodes, existingRuntimeID, provider, allowedRuntimeIDs, routingKey)
	if err != nil || !failedOver {
		return nextRuntimeID, "", err
	}
	newNodeName := nodeDisplayNameForRuntime(nodes, nextRuntimeID)
	if s.store != nil {
		if targetNodeID := nodeIDForRuntime(nodes, nextRuntimeID); targetNodeID != "" {
			if rn, rnErr := s.store.RelayNodeByID(ctx, targetNodeID); rnErr == nil && strings.TrimSpace(rn.Name) != "" {
				newNodeName = strings.TrimSpace(rn.Name)
			}
		}
	}
	notice := fmt.Sprintf("ℹ️ 原执行节点暂不可用，已自动切换至 %s 并恢复历史对话（原工作区未保存的本地临时文件不会保留）。", newNodeName)
	return nextRuntimeID, notice, nil
}

func failOverPoolRuntimeFromNodes(nodes []controlplane.Node, existingRuntimeID, provider string, allowedRuntimeIDs []string, routingKey string) (string, bool, error) {
	if poolRuntimeHealthy(nodes, existingRuntimeID, provider, allowedRuntimeIDs) {
		return existingRuntimeID, false, nil
	}
	nextRuntimeID, err := pickRuntimeFromNodes(nodes, provider, allowedRuntimeIDs, routingKey)
	if err != nil {
		return "", false, err
	}
	if nextRuntimeID == existingRuntimeID {
		return existingRuntimeID, false, nil
	}
	return nextRuntimeID, true, nil
}

// resolveSteerProxyHMACSecret returns the shared HMAC secret used to sign
// steer-proxy run tokens. If STEER_PROXY_HMAC_SECRET is set in the environment
// it takes precedence; otherwise a 32-byte random hex secret is auto-generated
// once and persisted in the database so all pool nodes share the same secret.
func (s *Server) resolveSteerProxyHMACSecret(ctx context.Context) (string, error) {
	if env := strings.TrimSpace(os.Getenv("STEER_PROXY_HMAC_SECRET")); env != "" {
		return env, nil
	}
	s.proxyHMACMu.RLock()
	cached := s.proxyHMACSecret
	s.proxyHMACMu.RUnlock()
	if cached != "" {
		return cached, nil
	}

	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	generated := hex.EncodeToString(raw)

	secret := generated
	if s.store != nil {
		persisted, err := s.store.GetOrCreateServerSetting(ctx, "steer_proxy_hmac_secret", generated)
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(persisted) != "" {
			secret = strings.TrimSpace(persisted)
		}
	}

	s.proxyHMACMu.Lock()
	if s.proxyHMACSecret == "" {
		s.proxyHMACSecret = secret
	} else {
		secret = s.proxyHMACSecret
	}
	s.proxyHMACMu.Unlock()
	return secret, nil
}

// signSteerProxyRunToken mints a stateless HMAC-SHA256 token compatible with
// services/steer-proxy using the server's configured or auto-generated secret.
func (s *Server) signSteerProxyRunToken(ctx context.Context, openID, conversationID string, ttl time.Duration) string {
	secret, err := s.resolveSteerProxyHMACSecret(ctx)
	if err != nil {
		return ""
	}
	return signSteerProxyRunTokenWithSecret(secret, openID, conversationID, ttl)
}

// signSteerProxyRunToken mints a stateless HMAC-SHA256 token compatible with
// services/steer-proxy when STEER_PROXY_HMAC_SECRET is configured.
func signSteerProxyRunToken(openID, conversationID string, ttl time.Duration) string {
	return signSteerProxyRunTokenWithSecret(strings.TrimSpace(os.Getenv("STEER_PROXY_HMAC_SECRET")), openID, conversationID, ttl)
}

func signSteerProxyRunTokenWithSecret(secret, openID, conversationID string, ttl time.Duration) string {
	if secret == "" || strings.TrimSpace(openID) == "" {
		return ""
	}
	if ttl <= 0 {
		ttl = 2 * time.Hour
	}
	claims := map[string]any{
		"open_id":          openID,
		"bytedcli_profile": openID,
		"run_id":           conversationID,
		"exp":              time.Now().Add(ttl).Unix(),
	}
	raw, err := json.Marshal(claims)
	if err != nil {
		return ""
	}
	payload := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return payload + "." + sig
}

// poolNodeConfig returns the server's shared steer-proxy HMAC secret to
// authenticated workspace users so the UI can render a copy-ready pool-node
// install command without manual secret configuration.
func (s *Server) poolNodeConfig(w http.ResponseWriter, r *http.Request) {
	secret, err := s.resolveSteerProxyHMACSecret(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"hmacSecret": secret,
	})
}

// buildPoolWorkspaceInstructions renders a workspace instruction fragment that
// Relay materializes into AGENTS.md / CLAUDE.md so the in-container Agent knows
// about preloaded repositories, transparent steer-shim CLIs, and on-demand checkout.
func buildPoolWorkspaceInstructions(repos []store.IntegrationPreloadRepo) string {
	var b strings.Builder
	b.WriteString("You are running inside an isolated zero-credential Steer task container.\n\n")
	b.WriteString("### Available Proxied CLIs (via relay-shim)\n")
	b.WriteString("- Host-configured CLIs (e.g. `bytedcli`, `codebase`, `lark-cli`, `orthrus-cli`) are transparently proxied via the embedded Relay sandbox proxy under the current initiator's identity.\n")
	b.WriteString("- High-risk operations are enforced by host policy and require initiator approval.\n")
	b.WriteString("- Local read-only tools (`git`, `rg`, `jq`, `python3`, etc.) run natively inside this container.\n")
	b.WriteString("- To check out another repository or branch on demand, run: `relay-shim repo-checkout <org/repo> <branch> <subdir>`.\n")
	if len(repos) > 0 {
		b.WriteString("\n### Configured Preloaded Repositories\n")
		for _, r := range repos {
			dir := r.Subdir
			if dir == "" {
				dir = r.Repo
			}
			if r.Branch != "" {
				fmt.Fprintf(&b, "- `./%s`: `%s` (branch `%s`)\n", dir, r.Repo, r.Branch)
			} else {
				fmt.Fprintf(&b, "- `./%s`: `%s`\n", dir, r.Repo)
			}
		}
		b.WriteString("\nCheck the actual directory contents (or the `STEER-SANDBOX-CONTEXT` section below) for live checkout status and commit SHAs.\n")
	}
	return b.String()
}

// servePoolNodeBundle serves only the whitelisted pool-node installer script and
// static Linux binaries so remote machines can install/upgrade via `curl | bash`
// without having a local copy of the steer repository.
func (s *Server) servePoolNodeBundle(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(r.PathValue("path"), "/")
	allowed := map[string]bool{
		"install.sh":                   true,
		"scripts/install-pool-node.sh": true,
		"dist/relay-node":              true,
		"dist/relay-shim":              true,
		"dist/steer-task.tar.gz":       true,
	}
	if !allowed[rel] {
		http.NotFound(w, r)
		return
	}
	if rel == "install.sh" {
		rel = "scripts/install-pool-node.sh"
	}
	root := strings.TrimSpace(os.Getenv("STEER_POOL_BUNDLE_DIR"))
	if root == "" {
		root = "/var/lib/steer-pool-bundle"
	}
	full := filepath.Join(root, filepath.FromSlash(rel))
	if _, err := os.Stat(full); err != nil {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, full)
}
