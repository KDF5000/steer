// Prototype-only bridge; uses the same Select components as the Steer workspace.
import React, { useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../../components/ui/select';

const roots = new Map<HTMLSelectElement, { root: Root; host: HTMLElement }>();
function Control({ source }: { source: HTMLSelectElement }) {
  useEffect(() => {
    const focusWindow = window as Window & { prototypeFocusId?: string };
    if (focusWindow.prototypeFocusId === source.id) {
      document.getElementById(source.id + '-trigger')?.focus({ preventScroll: true });
      delete focusWindow.prototypeFocusId;
    }
  }, [source]);
  const items = Array.from(source.options, option => ({ value: option.value, label: option.text }));
  const label = source.getAttribute('aria-label') || (source.id === 'scenario' ? '示例状态' : '选择');
  return <Select items={items} value={source.value} onValueChange={value => {
    source.value = String(value);
    source.dispatchEvent(new Event('change', { bubbles: true }));
  }}>
    <SelectTrigger id={`${source.id}-trigger`} size="sm" aria-label={label}>
      <SelectValue />
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={false}>
      {items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
    </SelectContent>
  </Select>;
}
function sync() {
  for (const [source, {root, host}] of roots) {
    if (!source.isConnected) {
      root.unmount(); host.remove(); roots.delete(source);
    }
  }
  for (const source of document.querySelectorAll<HTMLSelectElement>('body.refined select')) {
    if (roots.has(source)) continue;
    const host = document.createElement('span');
    host.className = 'steer-select-host';
    source.hidden = true;
    source.tabIndex = -1;
    source.after(host);
    const root = createRoot(host);
    roots.set(source, {root, host});
    root.render(<Control source={source} />);
  }
}
new MutationObserver(sync).observe(document.querySelector('#app')!, { childList: true, subtree: true });
sync();
