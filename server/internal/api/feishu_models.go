package api

import (
	"fmt"
	"slices"

	"github.com/KDF5000/relay/controlplane"
	"github.com/KDF5000/steer/server/internal/store"
)

// A Pool can run the next turn on any configured node. Use the advertised
// catalog intersection (including offline members), not the Agent's fixed
// Runtime or whichever node happens to have capacity while the card is open.
func feishuPoolModelRuntime(nodes []controlplane.Node, provider string, allowed []string) (controlplane.Runtime, error) {
	if len(allowed) == 0 {
		return controlplane.Runtime{}, fmt.Errorf("机器池未配置可用的 Runtime")
	}
	byID := make(map[string]controlplane.Runtime)
	for _, node := range nodes {
		for _, runtime := range node.Runtimes {
			if runtime.Provider == provider {
				byID[runtime.ID] = runtime
			}
		}
	}
	pool := controlplane.Runtime{ID: "pool:" + provider, Provider: provider, SupportsReasoningEffort: true}
	for i, id := range allowed {
		runtime := byID[id]
		options := feishuModelOptions(runtime)
		pool.SupportsReasoningEffort = pool.SupportsReasoningEffort && runtime.SupportsReasoningEffort
		if i == 0 {
			pool.DefaultModel = runtime.DefaultModel
			pool.ModelCatalog = options
			continue
		}
		if pool.DefaultModel != runtime.DefaultModel {
			pool.DefaultModel = ""
		}
		pool.ModelCatalog = slices.DeleteFunc(pool.ModelCatalog, func(model controlplane.RuntimeModel) bool {
			return !slices.ContainsFunc(options, func(option controlplane.RuntimeModel) bool { return option.ID == model.ID })
		})
		for j := range pool.ModelCatalog {
			model := &pool.ModelCatalog[j]
			idx := slices.IndexFunc(options, func(option controlplane.RuntimeModel) bool { return option.ID == model.ID })
			model.SupportedReasoningEfforts = slices.DeleteFunc(slices.Clone(model.SupportedReasoningEfforts), func(effort controlplane.ReasoningEffortOption) bool {
				return !slices.ContainsFunc(options[idx].SupportedReasoningEfforts, func(option controlplane.ReasoningEffortOption) bool { return option.Effort == effort.Effort })
			})
		}
	}
	return pool, nil
}

func feishuRuntimeHasModel(runtime controlplane.Runtime, model string) bool {
	return slices.ContainsFunc(feishuModelOptions(runtime), func(option controlplane.RuntimeModel) bool { return option.ID == model })
}

func feishuAgentWithDefaultModel(agent store.Agent, defaultModel string) store.Agent {
	if defaultModel != "" {
		agent.Model = &defaultModel
	}
	return agent
}
