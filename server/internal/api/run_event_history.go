package api

import (
	"container/list"
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/relay/sdk"
)

const (
	runEventDetailBudget = 8 << 20
	runEventReplayIdle   = time.Second
	runEventReplayLimit  = 20 * time.Second
)

// Relay v0.8.5 does not expose a paginated JSON snapshot. Its SSE endpoint
// can replay events by sequence, but remains open for live runs once caught up.
func readRunEventHistory(ctx context.Context, client sdk.Events, run relay.Run) ([]relay.Event, bool, error) {
	events, err := client.Events(ctx, run.ID)
	if err == nil || !strings.HasPrefix(err.Error(), "relay HTTP: JSON response exceeds ") {
		return events, false, err
	}
	events, err = replayRunEventHistory(ctx, client, run, 0, runEventReplayIdle)
	return events, true, err
}

func replayRunEventHistory(ctx context.Context, client sdk.Events, run relay.Run, after int, idle time.Duration) ([]relay.Event, error) {
	var history runEventHistory
	replayCtx, stop := context.WithTimeout(ctx, runEventReplayLimit)
	defer stop()
	streamCtx, cancel := context.WithCancelCause(replayCtx)
	defer cancel(nil)
	caughtUp := errors.New("no more live run events ready")
	// The Relay server waits up to a second to send new events after catch-up.
	// Do not wait for the idle cutoff on a finished run; read through its terminal event.
	var idleTimer *time.Timer
	var timerMu sync.Mutex
	var idleAt time.Time
	var stopped bool
	if !terminal(run.Status) {
		startWait := max(3*time.Second, idle)
		timerMu.Lock()
		idleAt = time.Now().Add(startWait)
		idleTimer = time.AfterFunc(startWait, func() {
			timerMu.Lock()
			defer timerMu.Unlock()
			if stopped {
				return
			}
			if remaining := time.Until(idleAt); remaining > 0 {
				idleTimer.Reset(remaining)
				return
			}
			cancel(caughtUp)
		})
		timerMu.Unlock()
		defer func() {
			timerMu.Lock()
			defer timerMu.Unlock()
			stopped = true
			idleTimer.Stop()
		}()
	}
	err := client.StreamEvents(streamCtx, run.ID, after, func(event relay.Event) error {
		if idleTimer != nil {
			timerMu.Lock()
			idleAt = time.Now().Add(idle)
			idleTimer.Reset(idle)
			timerMu.Unlock()
		}
		history.add(event)
		return nil
	})
	if err != nil && !(errors.Is(context.Cause(streamCtx), caughtUp) && history.last.Sequence > 0 && ctx.Err() == nil) {
		return nil, err
	}
	return history.events(), nil
}

type runEventHistory struct {
	essential  []relay.Event
	detail     list.List
	bytes      int
	latestDiff relay.Event
	last       relay.Event
}

func (h *runEventHistory) add(event relay.Event) {
	// Retain the cursor even when its event is omitted from this snapshot.
	h.last = event
	h.last.Data = nil
	switch {
	case event.Type == "runtime.trae.turn.diff.updated":
		// Each update is a cumulative diff. Keep the newest for file review;
		// intermediate snapshots remain available on the raw event stream.
		h.latestDiff = event
	case strings.HasPrefix(event.Type, "run."), strings.HasPrefix(event.Type, "attempt."),
		strings.HasPrefix(event.Type, "workspace."), strings.HasPrefix(event.Type, "interaction."),
		strings.HasPrefix(event.Type, "assistant."), strings.Contains(event.Type, ".item.agentMessage."),
		event.Type == "usage.updated", event.Type == claudeResultEvent:
		h.essential = append(h.essential, event)
	default:
		size := len(event.Data) + 256
		if size > runEventDetailBudget {
			return
		}
		h.detail.PushBack(event)
		h.bytes += size
		for h.bytes > runEventDetailBudget {
			old := h.detail.Remove(h.detail.Front()).(relay.Event)
			h.bytes -= len(old.Data) + 256
		}
	}
}

func (h *runEventHistory) events() []relay.Event {
	events := make([]relay.Event, 0, len(h.essential)+h.detail.Len()+2)
	events = append(events, h.essential...)
	if h.latestDiff.Sequence > 0 {
		events = append(events, h.latestDiff)
	}
	for item := h.detail.Front(); item != nil; item = item.Next() {
		events = append(events, item.Value.(relay.Event))
	}
	slices.SortFunc(events, func(a, b relay.Event) int { return a.Sequence - b.Sequence })
	// A lightweight cursor marker lets stream consumers resume after discarded detail.
	if h.last.Sequence > 0 && (len(events) == 0 || events[len(events)-1].Sequence != h.last.Sequence) {
		last := h.last
		last.Type = "steer.history.cursor"
		events = append(events, last)
	}
	return events
}
