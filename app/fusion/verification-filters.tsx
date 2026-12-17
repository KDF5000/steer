'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Radio } from '@base-ui/react/radio';
import { Check, CircleAlert, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { RadioGroup } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { DetailResultFilter } from '@/lib/verification-detail';
import { cn } from '@/lib/utils';

type Option = { value: string; label: string };
type Facet = { id: string; label: string; value: string; options: Option[] };

const allStages = { value: '', label: '全部阶段' };
const resultOptions = [
  { value: '', label: '全部结果' },
  { value: 'passed', label: '通过' },
  { value: 'failed', label: '失败 / 执行错误' },
  { value: 'other', label: '其他状态' },
  { value: 'issues', label: '全部异常项' },
];
const anyValue = { value: '', label: '不限' };

export function VerificationFilters({
  search,
  onSearch,
  stage,
  stages,
  onStage,
  facets,
  onFacet,
  onResetFacets,
  resultFilter,
  onResultFilter,
  issuesOnly,
  issues,
  onIssuesOnly,
  children,
}: {
  search: string;
  onSearch: (value: string) => void;
  stage: string;
  stages: Option[];
  onStage: (value: string) => void;
  facets: Facet[];
  onFacet: (id: string, value: string) => void;
  onResetFacets: () => void;
  resultFilter?: DetailResultFilter;
  onResultFilter?: (value: DetailResultFilter) => void;
  issuesOnly: boolean;
  issues: number;
  onIssuesOnly: (value: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const available = facets.filter(
    (facet) => facet.options.length || facet.value,
  );
  const active = available.filter((facet) => facet.value);
  const stageOptions = [allStages, ...stages];

  return (
    <fieldset className="min-w-0 space-y-2.5">
      <legend className="sr-only">用例筛选</legend>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-9 w-auto grow basis-48 bg-background">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchInput}
            aria-label="搜索用例"
            placeholder="搜索用例名称或 ID"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            className="text-sm"
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                aria-label="清空搜索"
                size="icon-xs"
                onClick={() => {
                  onSearch('');
                  searchInput.current?.focus();
                }}
              >
                <X aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select
            items={stageOptions}
            value={stage}
            onValueChange={(next) => onStage(next ?? '')}
          >
            <SelectTrigger
              aria-label="执行阶段"
              className={cn(
                'max-w-40 border-border',
                stage && 'border-primary/25 bg-primary/5 text-primary',
              )}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {stageOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {available.length > 0 && (
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger
                render={
                  <Button
                    variant="outline"
                    size="lg"
                    className={cn(
                      'gap-2 px-3',
                      active.length > 0 &&
                        'border-primary/25 bg-primary/5 text-primary',
                    )}
                  />
                }
              >
                <SlidersHorizontal
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                环境筛选
                {active.length > 0 && (
                  <span
                    aria-label={`${active.length} 个条件已选`}
                    className="min-w-5 rounded-full bg-primary/10 px-1 text-center text-[11px] leading-5 tabular-nums text-primary"
                  >
                    {active.length}
                  </span>
                )}
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={8}
                className="max-h-[min(70vh,var(--available-height))] w-[25rem] max-w-[calc(100vw_-_1.5rem)] gap-0 overflow-hidden rounded-xl border border-border p-0 shadow-lg ring-0"
              >
                <div className="space-y-0.5 border-b border-border px-4 py-3.5">
                  <PopoverTitle className="text-sm font-semibold">
                    环境筛选
                  </PopoverTitle>
                  <PopoverDescription className="text-xs">
                    每个维度选择一项，结果即时更新。
                  </PopoverDescription>
                </div>
                <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4">
                  {available.map((facet) => (
                    <div key={facet.id} className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        {facet.label}
                      </p>
                      <RadioGroup
                        aria-label={facet.label}
                        value={facet.value}
                        onValueChange={(value) => onFacet(facet.id, value)}
                        className="flex flex-wrap gap-1.5"
                      >
                        {[anyValue, ...facet.options].map((option) => (
                          <Radio.Root
                            key={option.value}
                            value={option.value}
                            title={option.label}
                            className="inline-flex h-8 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40 data-checked:border-primary/25 data-checked:bg-primary/10 data-checked:font-medium data-checked:text-primary"
                          >
                            <Radio.Indicator className="flex shrink-0">
                              <Check aria-hidden="true" className="size-3.5" />
                            </Radio.Indicator>
                            <span className="truncate">{option.label}</span>
                          </Radio.Root>
                        ))}
                      </RadioGroup>
                    </div>
                  ))}
                </div>
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-muted/25 px-3 py-2.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!active.length}
                    onClick={onResetFacets}
                  >
                    重置环境筛选
                  </Button>
                  <Button size="sm" onClick={() => setOpen(false)}>
                    完成
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          )}
          {onResultFilter ? (
            <Select
              items={resultOptions}
              value={resultFilter || ''}
              onValueChange={(value) =>
                onResultFilter((value || '') as DetailResultFilter)
              }
            >
              <SelectTrigger aria-label="测试结果" className="border-border">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {resultOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className={cn(
                'gap-2 px-3',
                issuesOnly &&
                  'border-amber-500/25 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15 dark:text-amber-300',
              )}
              aria-pressed={issuesOnly}
              onClick={() => onIssuesOnly(!issuesOnly)}
            >
              <CircleAlert
                aria-hidden="true"
                className={cn('size-4', !issuesOnly && 'text-muted-foreground')}
              />
              看异常
              {issues > 0 && (
                <span className="rounded-full bg-muted px-1.5 text-[11px] leading-5 tabular-nums">
                  {issues}
                </span>
              )}
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        {active.map((facet) => {
          const label =
            facet.options.find((option) => option.value === facet.value)
              ?.label ?? facet.value;
          return (
            <Button
              key={facet.id}
              variant="secondary"
              size="xs"
              aria-label={`移除筛选：${facet.label} ${label}`}
              title={`${facet.label}：${label}`}
              className="min-w-0 max-w-full gap-1.5 font-normal"
              onClick={() => onFacet(facet.id, '')}
            >
              <span className="truncate">
                <span className="text-muted-foreground">{facet.label}：</span>
                {label}
              </span>
              <X aria-hidden="true" className="size-3 text-muted-foreground" />
            </Button>
          );
        })}
        {active.length > 1 && (
          <Button
            variant="ghost"
            size="xs"
            className="font-normal text-muted-foreground"
            onClick={onResetFacets}
          >
            清空环境筛选
          </Button>
        )}
        <output
          aria-live="polite"
          className="ml-auto text-right text-xs text-muted-foreground tabular-nums"
        >
          {children}
        </output>
      </div>
    </fieldset>
  );
}
