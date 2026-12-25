import type { ChatMessage } from './domain';

export type VisibleReply = ChatMessage & { turnKey?: string };

// A Relay run can finish in order to dispatch work. Only the last decision
// that did not dispatch is the answer to the user's turn.
export function coordinationReplies(messages: ChatMessage[], watchDecisions: boolean): VisibleReply[] {
  const visible: VisibleReply[] = [];
  let root: ChatMessage | undefined;
  let last: ChatMessage | undefined;
  let assignments: NonNullable<NonNullable<ChatMessage['context']>['assignments']> = [];

  function flush() {
    if (!last || !root) return;
    const dispatched = Boolean(last.context?.assignments?.length);
    const deciding = watchDecisions && last.context?.coordinationWatch;
    const stopped = last.status === 'failed' || last.status === 'cancelled';
    const hold = !stopped && (dispatched || deciding);
    if (root === last && !hold && !assignments.length) {
      visible.push(last);
    } else {
      visible.push({
        ...last,
        turnKey: root.id,
        runStartedAt: root.runStartedAt || root.createdAt,
        context: last.context && { ...last.context, assignments },
        ...(hold && {
          text: '',
          status: dispatched && !deciding ? 'cancelled' : 'running',
          runCompletedAt: undefined,
          changes: undefined,
        }),
      });
    }
    root = last = undefined;
    assignments = [];
  }

  for (const message of messages) {
    if (message.role === 'user') {
      if (message.context?.coordinationReport) continue;
      flush();
      visible.push(message);
    } else {
      if (!message.context?.coordinationReport) flush();
      root ??= message;
      last = message;
      assignments.push(...(message.context?.assignments || []));
    }
  }
  flush();
  return visible;
}
