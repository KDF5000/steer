package api

import (
	"context"
	"reflect"
	"sync"
	"testing"
)

func TestFeishuConversationQueueFIFOAndIsolation(t *testing.T) {
	m := newIntegrationManager(nil)
	keyA := feishuConversationQueueKey("int-1", "chat-1", "p2p")
	keyB := feishuConversationQueueKey("int-1", "chat-2", "p2p")

	firstStarted := make(chan struct{})
	releaseFirst := make(chan struct{})
	var mu sync.Mutex
	var order []string
	var wg sync.WaitGroup

	// Start task 1 on conversation A.
	runNow, pos := m.enqueueOrStartFeishuTask(keyA, feishuQueuedTask{ctx: context.Background(), eventID: "e1", prompt: "first"})
	if !runNow || pos != 0 {
		t.Fatalf("expected first task to run immediately, got runNow=%v pos=%d", runNow, pos)
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		m.runFeishuTaskQueue(keyA, feishuQueuedTask{ctx: context.Background(), eventID: "e1", prompt: "first"}, func(item feishuQueuedTask) {
			if item.eventID == "e1" {
				close(firstStarted)
				<-releaseFirst
			}
			mu.Lock()
			order = append(order, item.eventID)
			mu.Unlock()
		})
	}()
	<-firstStarted

	// Enqueue task 2 and task 3 on conversation A while task 1 is running.
	if runNow, pos := m.enqueueOrStartFeishuTask(keyA, feishuQueuedTask{ctx: context.Background(), eventID: "e2", prompt: "second"}); runNow || pos != 1 {
		t.Fatalf("expected second task queued at pos 1, got runNow=%v pos=%d", runNow, pos)
	}
	if runNow, pos := m.enqueueOrStartFeishuTask(keyA, feishuQueuedTask{ctx: context.Background(), eventID: "e3", prompt: "third"}); runNow || pos != 2 {
		t.Fatalf("expected third task queued at pos 2, got runNow=%v pos=%d", runNow, pos)
	}

	// A different conversation B must NOT be blocked by conversation A.
	if runNow, pos := m.enqueueOrStartFeishuTask(keyB, feishuQueuedTask{ctx: context.Background(), eventID: "b1"}); !runNow || pos != 0 {
		t.Fatalf("expected different conversation to run immediately, got runNow=%v pos=%d", runNow, pos)
	}
	_, _ = m.popNextFeishuTask(keyB)

	close(releaseFirst)
	wg.Wait()

	want := []string{"e1", "e2", "e3"}
	if !reflect.DeepEqual(order, want) {
		t.Fatalf("expected FIFO order %v, got %v", want, order)
	}

	// After draining, the queue entry must be cleaned up so the next task runs immediately.
	if runNow, pos := m.enqueueOrStartFeishuTask(keyA, feishuQueuedTask{ctx: context.Background(), eventID: "e4"}); !runNow || pos != 0 {
		t.Fatalf("expected post-drain task to run immediately, got runNow=%v pos=%d", runNow, pos)
	}
}
