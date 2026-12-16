import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'dark' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...props
}) => {
  const variants = {
    primary: 'bg-orange-action text-white font-semibold border border-transparent',
    dark: 'bg-[#0A0A0A] text-white hover:bg-[#1C1C1C] dark:bg-white dark:text-[#0A0A0A] dark:hover:bg-neutral-200 font-semibold border border-transparent',
    secondary:
      'bg-[#FFF0E5] text-[#FF6B00] hover:bg-[#FFE2CC] dark:bg-[#FF6B00]/15 dark:text-[#FF8C32] dark:hover:bg-[#FF6B00]/25 font-medium border border-[#FF6B00]/20',
    outline:
      'bg-white text-[#0A0A0A] border border-neutral-200 hover:bg-neutral-50 dark:bg-[#111111] dark:text-white dark:border-neutral-800 dark:hover:bg-[#1C1C1C] font-medium',
    ghost:
      'bg-transparent text-neutral-600 hover:text-[#0A0A0A] hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-[#1C1C1C] font-medium',
    danger:
      'bg-red-600 text-white hover:bg-red-700 font-semibold border border-transparent',
  };

  const sizes = {
    sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
    md: 'h-10 px-4 text-sm rounded-xl gap-2',
    lg: 'h-11 px-5 text-sm rounded-xl gap-2',
  };

  return (
    <button
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0A0A0A]',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
};

export const Card: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => {
  return (
    <div
      className={cn(
        'rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200/90 dark:border-neutral-800/90 transition-colors duration-150',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
};

export type SemanticTone = 'neutral' | 'orange' | 'emerald' | 'amber' | 'red' | 'blue';

export const StatusTag: React.FC<{
  tone?: SemanticTone;
  label: string;
  icon?: React.ReactNode;
  className?: string;
}> = ({ tone = 'neutral', label, icon, className }) => {
  const tones: Record<SemanticTone, string> = {
    neutral:
      'bg-neutral-100 text-neutral-700 border-neutral-200 dark:bg-[#1C1C1C] dark:text-neutral-300 dark:border-neutral-800',
    orange:
      'bg-[#FFF0E5] text-[#C84E00] border-[#FF6B00]/25 dark:bg-[#FF6B00]/15 dark:text-[#FF8C32] dark:border-[#FF6B00]/30',
    emerald:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30',
    amber:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    red:
      'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30',
    blue:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border whitespace-nowrap shrink-0',
        tones[tone],
        className
      )}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
};

export const KpiCard: React.FC<{
  title: string;
  value: string;
  subtitle: string;
  delta?: string;
  deltaPositive?: boolean;
  icon: React.ReactNode;
  accent?: boolean;
}> = ({ title, value, subtitle, delta, deltaPositive = true, icon, accent = false }) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        'rounded-2xl p-5 border transition-all duration-200 hover:-translate-y-0.5',
        accent
          ? 'bg-ember-gradient text-white border-transparent glow-orange-border'
          : 'bg-white dark:bg-[#111111] border-neutral-200/90 dark:border-neutral-800/90 hover:border-[#FF6B00]/40'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p
            className={cn(
              'text-xs font-medium tracking-wide',
              accent ? 'text-white/80' : 'text-neutral-500 dark:text-neutral-400'
            )}
          >
            {title}
          </p>
          <p className="text-2xl font-bold font-display tabular-nums tracking-tight truncate">
            {value}
          </p>
        </div>
        <div
          className={cn(
            'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
            accent
              ? 'bg-white/15 text-white'
              : 'bg-[#FFF0E5] text-[#FF6B00] dark:bg-[#FF6B00]/15 dark:text-[#FF8C32]'
          )}
        >
          {icon}
        </div>
      </div>

      <div className="mt-3.5 flex items-center justify-between gap-2 text-xs">
        <span className={accent ? 'text-white/75' : 'text-neutral-500 dark:text-neutral-400'}>
          {subtitle}
        </span>
        {delta && (
          <span
            className={cn(
              'font-mono-tabular font-semibold',
              accent
                ? 'text-white'
                : deltaPositive
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
            )}
          >
            {delta}
          </span>
        )}
      </div>
    </motion.div>
  );
};

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className }) => (
  <div
    className={cn(
      'animate-pulse rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70',
      className
    )}
  />
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111]/60">
    <div className="w-12 h-12 rounded-2xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15 text-[#FF6B00] flex items-center justify-center mb-4">
      {icon}
    </div>
    <h3 className="text-base font-semibold font-display text-[#0A0A0A] dark:text-white">
      {title}
    </h3>
    <p className="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400 max-w-md">
      {description}
    </p>
    {action && <div className="mt-5">{action}</div>}
  </div>
);

export const ModalDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidth = 'max-w-lg', children }) => {
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'relative z-10 w-full rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden',
              maxWidth
            )}
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-neutral-200 dark:border-neutral-800">
              <div>
                <h2 className="text-lg font-bold font-display text-[#0A0A0A] dark:text-white">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                onClick={onClose}
                aria-label="Close modal"
                className="p-2 rounded-lg text-neutral-500 hover:text-[#0A0A0A] hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-[#1C1C1C] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 max-h-[80vh] overflow-y-auto">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export const ToastContainer: React.FC = () => {
  const toasts = useRmsStore((s) => s.toasts);
  const dismissToast = useRmsStore((s) => s.dismissToast);

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            className="pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl bg-[#0A0A0A] text-white dark:bg-[#1C1C1C] border border-neutral-800 shadow-xl"
          >
            {t.variant === 'success' && (
              <CheckCircle2 className="w-4 h-4 text-[#FF8C32] shrink-0 mt-0.5" />
            )}
            {t.variant === 'error' && (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            )}
            {t.variant === 'info' && (
              <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold leading-tight">{t.title}</p>
              {t.description && (
                <p className="text-xs text-neutral-400 mt-0.5">{t.description}</p>
              )}
            </div>
            <button
              onClick={() => dismissToast(t.id)}
              className="text-neutral-400 hover:text-white cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
