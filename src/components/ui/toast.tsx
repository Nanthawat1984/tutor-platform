import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

type ToastVariant = 'success' | 'error' | 'info';

const toastStyles: Record<ToastVariant, { surface: string; icon: string; Icon: typeof Info }> = {
  success: { surface: 'border-emerald-200 bg-emerald-50/95 text-emerald-800', icon: 'text-emerald-600', Icon: CheckCircle2 },
  error: { surface: 'border-rose-200 bg-rose-50/95 text-rose-800', icon: 'text-rose-600', Icon: AlertCircle },
  info: { surface: 'border-blue-200 bg-blue-50/95 text-blue-800', icon: 'text-blue-700', Icon: Info },
};

export function Toast({
  message,
  variant = 'info',
  className,
}: {
  message: string;
  variant?: ToastVariant;
  className?: string;
}) {
  const style = toastStyles[variant];
  const Icon = style.Icon;

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      aria-live={variant === 'error' ? 'assertive' : 'polite'}
      className={cn('flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold shadow-card backdrop-blur', style.surface, className)}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', style.icon)} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
