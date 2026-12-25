import type { ChatSessionRecord } from './steer-client';

// A dispatch is a reference, not a change of ownership.
export function coordinationNavigation(sessions: ChatSessionRecord[]) {
  const ids = new Set(sessions.map(session => session.id));
  const children = new Map<string, ChatSessionRecord[]>();
  const roots: ChatSessionRecord[] = [];
  for (const session of sessions) {
    const parent = session.parentConversationId;
    if (session.coordinationOwned && parent && ids.has(parent)) {
      const siblings = children.get(parent) || [];
      siblings.push(session);
      children.set(parent, siblings);
    } else {
      roots.push(session);
    }
  }
  return { children, roots };
}
