import { useId, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export const verificationTabClass =
  'h-full flex-none rounded-none border-0 px-2 focus-visible:ring-inset focus-visible:-outline-offset-2 group-data-[orientation=horizontal]/tabs:after:bottom-0 @lg:px-4';

export const verificationSectionPadding = 'px-4 py-4 @lg:px-5';

export function VerificationSection({
  id,
  title,
  description,
  action,
  children,
}: {
  id?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const heading = useId();
  return (
    <section
      id={id}
      aria-labelledby={heading}
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
    >
      <div
        className={cn(
          'flex flex-wrap items-start justify-between gap-3 border-b border-border only:border-b-0',
          verificationSectionPadding,
        )}
      >
        <div className="min-w-0">
          <h2 id={heading} className="text-sm font-semibold">
            {title}
          </h2>
          {description && (
            <div className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {description}
            </div>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const statusTones = {
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  failure: 'bg-destructive/10 text-destructive',
  warning: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  pending: 'bg-primary/10 text-primary',
};

export function VerificationBadge({
  children,
  tone = 'neutral',
  spinning = false,
}: {
  children: ReactNode;
  tone?: keyof typeof statusTones;
  spinning?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-none font-medium whitespace-nowrap',
        statusTones[tone],
      )}
    >
      {spinning ? (
        <LoaderCircle
          aria-hidden="true"
          className="size-3 animate-spin motion-reduce:animate-none"
        />
      ) : (
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-current opacity-70"
        />
      )}
      {children}
    </span>
  );
}

export function VerificationMetricGrid({
  metrics,
}: {
  metrics: { label: string; value: ReactNode; note?: ReactNode }[];
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
      {metrics.map(({ label, value, note }) => (
        <div
          key={label}
          className="min-w-0 rounded-lg bg-muted/40 px-3 py-3 @lg:px-4"
        >
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-1.5 text-lg leading-tight font-semibold wrap-anywhere tabular-nums">
            {value}
          </dd>
          {note && (
            <dd className="mt-1 text-xs leading-5 text-muted-foreground">
              {note}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}
