package api

import (
	"testing"
	"time"

	"github.com/KDF5000/relay/controlplane"
)

func makeTestNode(id string, state string, capacity, active int, runtimeID, provider string) controlplane.Node {
	return controlplane.Node{
		NodeRegistration: controlplane.NodeRegistration{
			ID:       id,
			Capacity: capacity,
			Runtimes: []controlplane.Runtime{{ID: runtimeID, Provider: provider, State: "healthy"}},
		},
		State:  state,
		Active: active,
	}
}

func TestPickRuntimeFromNodesWhitelistAndConsistentHash(t *testing.T) {
	nodes := []controlplane.Node{
		makeTestNode("personal", controlplane.NodeOnline, 4, 0, "personal/codex", "codex"),
		makeTestNode("pool-1", controlplane.NodeOnline, 2, 0, "pool-1/codex", "codex"),
		makeTestNode("pool-2", controlplane.NodeOnline, 2, 0, "pool-2/codex", "codex"),
		makeTestNode("pool-3", controlplane.NodeOnline, 2, 0, "pool-3/codex", "codex"),
	}
	allowed := []string{"pool-1/codex", "pool-2/codex", "pool-3/codex"}

	// Never picks personal/codex when whitelist is set, and same open_id is deterministic.
	first, err := pickRuntimeFromNodes(nodes, "codex", allowed, "ou_alice")
	if err != nil {
		t.Fatalf("pick failed: %v", err)
	}
	if first == "personal/codex" {
		t.Fatalf("must not pick runtime outside allowedRuntimeIDs")
	}
	for i := 0; i < 5; i++ {
		again, err := pickRuntimeFromNodes(nodes, "codex", allowed, "ou_alice")
		if err != nil || again != first {
			t.Fatalf("expected deterministic pick %q, got %q (err=%v)", first, again, err)
		}
	}

	// Overflow when preferred node is at full capacity (active == capacity)
	for i := range nodes {
		if nodes[i].Runtimes[0].ID == first {
			nodes[i].Active = nodes[i].Capacity
		}
	}
	overflow, err := pickRuntimeFromNodes(nodes, "codex", allowed, "ou_alice")
	if err != nil {
		t.Fatalf("overflow pick failed: %v", err)
	}
	if overflow == first || overflow == "personal/codex" {
		t.Fatalf("expected overflow to another pool node, got %q (preferred was %q)", overflow, first)
	}

	// When all pool nodes are full, picks the least-loaded one.
	for i := range nodes {
		if nodes[i].ID == "pool-1" {
			nodes[i].Active = 5
		} else if nodes[i].ID == "pool-2" {
			nodes[i].Active = 2
		} else if nodes[i].ID == "pool-3" {
			nodes[i].Active = 4
		}
	}
	least, err := pickRuntimeFromNodes(nodes, "codex", allowed, "ou_alice")
	if err != nil || least != "pool-2/codex" {
		t.Fatalf("expected least-loaded pool-2/codex, got %q (err=%v)", least, err)
	}
}

func TestSignSteerProxyRunToken(t *testing.T) {
	t.Setenv("STEER_PROXY_HMAC_SECRET", "unit-test-secret")
	tok := signSteerProxyRunToken("ou_alice", "conv_123", time.Hour)
	if tok == "" {
		t.Fatal("expected non-empty HMAC token")
	}
}

func TestFailOverPoolRuntimeFromNodes(t *testing.T) {
	n1 := makeTestNode("pool-1", controlplane.NodeOnline, 2, 0, "pool-1/trae", "trae")
	n1.Labels = map[string]string{"hostname": "n31-144-137"}
	n2 := makeTestNode("pool-2", controlplane.NodeOnline, 2, 0, "pool-2/trae", "trae")
	n2.Labels = map[string]string{"hostname": "n146-074-012"}
	allowed := []string{"pool-1/trae", "pool-2/trae"}

	// 1. Existing node is healthy and allowed -> stay on same node with no failover.
	got, failedOver, err := failOverPoolRuntimeFromNodes([]controlplane.Node{n1, n2}, "pool-1/trae", "trae", allowed, "ou_alice")
	if err != nil || got != "pool-1/trae" || failedOver {
		t.Fatalf("expected stay on pool-1/trae without failover, got rt=%q failedOver=%v err=%v", got, failedOver, err)
	}

	// 2. Existing node goes offline -> fail over to pool-2/trae.
	n1Offline := n1
	n1Offline.State = controlplane.NodeOffline
	got, failedOver, err = failOverPoolRuntimeFromNodes([]controlplane.Node{n1Offline, n2}, "pool-1/trae", "trae", allowed, "ou_alice")
	if err != nil || got != "pool-2/trae" || !failedOver {
		t.Fatalf("expected failover to pool-2/trae, got rt=%q failedOver=%v err=%v", got, failedOver, err)
	}
	if name := nodeDisplayNameForRuntime([]controlplane.Node{n1Offline, n2}, got); name != "n146-074-012" {
		t.Fatalf("expected display name n146-074-012, got %q", name)
	}

	// 3. Existing node removed from pool whitelist -> fail over to allowed healthy node.
	got, failedOver, err = failOverPoolRuntimeFromNodes([]controlplane.Node{n1, n2}, "pool-1/trae", "trae", []string{"pool-2/trae"}, "ou_alice")
	if err != nil || got != "pool-2/trae" || !failedOver {
		t.Fatalf("expected failover when removed from whitelist, got rt=%q failedOver=%v err=%v", got, failedOver, err)
	}
}
