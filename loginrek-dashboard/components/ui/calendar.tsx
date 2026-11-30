'use client';

import * as React from 'react';
import { DayPicker } from 'react-day-picker';
import { id as idLocale } from 'date-fns/locale';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export type CalendarProps = React.ComponentProps<typeof DayPicker>;

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  return (
    <DayPicker
      locale={idLocale}
      showOutsideDays={showOutsideDays}
      className={cn('p-2.5 text-sm', className)}
      classNames={{
        months: 'flex flex-col gap-3',
        month: 'flex flex-col gap-3',
        month_caption: 'flex items-center justify-between px-1 pt-0.5',
        caption_label: 'text-sm font-bold text-foreground capitalize',
        nav: 'flex items-center gap-1',
        button_previous:
          'inline-flex size-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-surface-subtle hover:text-foreground transition-colors',
        button_next:
          'inline-flex size-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-surface-subtle hover:text-foreground transition-colors',
        month_grid: 'w-full border-collapse',
        weekdays: 'grid grid-cols-7 mb-1',
        weekday: 'text-center text-[11px] font-semibold text-muted-foreground py-1',
        weeks: 'flex flex-col gap-1',
        week: 'grid grid-cols-7 gap-0.5',
        day: 'flex items-center justify-center p-0 text-center',
        day_button:
          'inline-flex size-8 items-center justify-center rounded-lg text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        selected:
          '[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:font-bold [&>button]:hover:bg-primary',
        today: '[&>button]:border [&>button]:border-primary/50 [&>button]:font-bold',
        outside: '[&>button]:text-muted-foreground/45',
        disabled: '[&>button]:opacity-35 [&>button]:pointer-events-none',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? (
            <ChevronLeft className="size-4" />
          ) : (
            <ChevronRight className="size-4" />
          ),
      }}
      {...props}
    />
  );
}

export { Calendar };
