'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import { Braces, Check, CircleAlert, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function parseVerificationProfile(
  text: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const value: unknown = JSON.parse(text.trim() ? text : '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return { ok: false, error: 'Profile 顶层必须是 JSON 对象，例如 {}。' };
    return { ok: true, value: value as Record<string, unknown> };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const position = /position (\d+)/.exec(message);
    const location = /line (\d+) column (\d+)/.exec(message);
    let where = '';
    if (position) {
      const preceding = text.slice(0, Number(position[1])).split('\n');
      where = `第 ${preceding.length} 行，第 ${preceding.at(-1)!.length + 1} 列：`;
    } else if (location) {
      where = `第 ${location[1]} 行，第 ${location[2]} 列：`;
    }
    return {
      ok: false,
      error: `${where}JSON 语法有误，请检查引号、逗号和括号。`,
    };
  }
}

export function VerificationProfileEditor({
  id,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const parsed = useMemo(() => parseVerificationProfile(value), [value]);
  const lines = value.split('\n').length;
  const font: CSSProperties = {
    fontFamily:
      'var(--font-geist-mono, ui-monospace), SFMono-Regular, monospace',
    fontSize: 13,
    lineHeight: 1.7,
  };

  function format() {
    if (parsed.ok) onChange(JSON.stringify(parsed.value, null, 2));
  }

  const toolbar = (large: boolean) => (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
      <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Braces className="size-4" /> JSON
      </span>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || !parsed.ok}
          onClick={format}
        >
          <Braces /> 格式化
        </Button>
        {!large && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => setExpanded(true)}
          >
            <Maximize2 /> 展开编辑
          </Button>
        )}
      </div>
    </div>
  );

  const status = (large: boolean) => (
    <div
      id={`${id}${large ? '-expanded' : ''}-status`}
      aria-live="polite"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs',
        parsed.ok ? 'text-muted-foreground' : 'text-destructive',
      )}
    >
      <span className="inline-flex items-center gap-1.5">
        {parsed.ok ? (
          <Check className="size-3.5 text-emerald-600" />
        ) : (
          <CircleAlert className="size-3.5" />
        )}
        {parsed.ok ? 'JSON 格式有效' : parsed.error}
      </span>
      <span className="text-muted-foreground">
        {lines} 行 · {value.length.toLocaleString()} 字符
      </span>
    </div>
  );

  const editor = (large: boolean) => (
    <textarea
      id={`${id}${large ? '-expanded' : ''}`}
      aria-label={
        large ? 'Profile JSON 大窗口编辑' : '环境与授权（Profile JSON）'
      }
      aria-describedby={`${id}${large ? '-expanded' : ''}-status`}
      aria-invalid={!parsed.ok}
      disabled={disabled}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      wrap="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(
        'block w-full min-w-0 rounded-none border-0 bg-background p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 disabled:opacity-60',
        large ? 'min-h-0 flex-1 resize-none' : 'resize-y',
      )}
      style={{
        ...font,
        ...(large ? {} : { height: 'clamp(320px, 48dvh, 540px)' }),
      }}
    />
  );

  return (
    <>
      <div className="min-w-0 overflow-hidden rounded-lg border border-input">
        {toolbar(false)}
        {editor(false)}
        {status(false)}
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="flex h-[90dvh] max-h-[1000px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1100px]">
          <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
            <DialogTitle>编辑环境与授权</DialogTitle>
            <DialogDescription className="mt-2 text-xs">
              与页面中的 Profile 同步；完成编辑后，点击“保存配置”生效。
            </DialogDescription>
          </div>
          {toolbar(true)}
          {editor(true)}
          {status(true)}
          <div className="flex shrink-0 justify-end border-t border-border bg-muted/40 px-5 py-3">
            <Button type="button" onClick={() => setExpanded(false)}>
              完成编辑
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
