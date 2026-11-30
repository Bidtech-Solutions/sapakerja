'use client';

import { Toaster as Sonner, type ToasterProps } from 'sonner';

function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="light"
      position="bottom-right"
      richColors
      closeButton
      className="dash"
      toastOptions={{
        classNames: {
          toast:
            'rounded-xl border border-border bg-card text-foreground shadow-xl font-sans text-sm',
          description: 'text-xs text-muted-foreground',
          actionButton: 'bg-primary text-white rounded-lg font-semibold',
          cancelButton: 'bg-surface-subtle text-foreground rounded-lg font-semibold',
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
