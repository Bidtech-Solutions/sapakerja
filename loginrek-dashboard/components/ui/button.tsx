import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold transition-all duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*="size-"])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-1 active:scale-[0.98] cursor-pointer',
  {
    variants: {
      variant: {
        default: 'bg-primary text-white shadow-xs hover:bg-[#095860]',
        destructive: 'bg-destructive text-white shadow-xs hover:bg-[#B91C1C]',
        destructiveSoft: 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100',
        success: 'bg-emerald-700 text-white shadow-xs hover:bg-emerald-800',
        warning: 'bg-amber-700 text-white shadow-xs hover:bg-amber-800',
        outline: 'border border-input bg-card text-foreground shadow-2xs hover:bg-surface-subtle hover:text-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-[#DCE7EB]',
        soft: 'bg-accent text-accent-foreground border border-[#99D5DB] hover:bg-[#D5EEF0]',
        ghost: 'text-foreground hover:bg-surface-subtle hover:text-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-xs gap-1.5',
        lg: 'h-10 rounded-lg px-5 text-sm',
        icon: 'size-9',
        iconSm: 'size-8 rounded-md',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
