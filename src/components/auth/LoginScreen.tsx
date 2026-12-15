import React, { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { ThemeMode } from '../../types/rms';
import { Button } from '../ui/Primitives';

const claimSchema = z
  .object({
    name: z.string().trim().min(2, 'Full name must be at least 2 characters'),
    email: z.string().trim().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(8, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type ClaimFormValues = z.infer<typeof claimSchema>;

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export const LoginScreen: React.FC = () => {
  const {
    theme,
    setTheme,
    needsFirstRunSetup,
    hasEnvPasscode,
    authBusy,
    claimFirstAdmin,
    login,
  } = useRmsStore();

  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const claimForm = useForm<ClaimFormValues>({
    resolver: zodResolver(claimSchema),
    defaultValues: {
      name: 'Ayesha Tariq',
      email: 'ayesha@emberplate.pk',
      password: '',
      confirmPassword: '',
    },
  });

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: 'ayesha@emberplate.pk',
      password: '',
    },
  });

  const onClaimSubmit = async (values: ClaimFormValues) => {
    setServerError(null);
    try {
      await claimFirstAdmin({
        name: values.name,
        email: values.email,
        password: values.password,
      });
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : 'Unable to initialize owner account.'
      );
    }
  };

  const onLoginSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      await login({
        email: values.email,
        password: values.password,
      });
    } catch (error) {
      setServerError(error instanceof Error ? error.message : 'Invalid login credentials.');
    }
  };

  const themeOptions: { mode: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { mode: 'light', label: 'Light', icon: <Sun className="w-3.5 h-3.5" /> },
    { mode: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" /> },
    { mode: 'system', label: 'System', icon: <Monitor className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F8F8F8] dark:bg-[#0A0A0A] text-[#0A0A0A] dark:text-white transition-colors duration-150">
      {/* Left Brand / Architectural Panel */}
      <div className="lg:w-[46%] xl:w-[44%] bg-ember-gradient text-white p-8 sm:p-12 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-black/40 border border-white/15 flex items-center justify-center shadow-lg">
              <Flame className="w-6 h-6 text-[#FF8C32]" />
            </div>
            <div>
              <span className="block font-display font-bold text-xl tracking-tight">
                Samz RMS
              </span>
              <span className="block text-xs text-white/70">
                Ember & Saffron Kitchen · Gulberg III, Lahore
              </span>
            </div>
          </div>
        </div>

        <div className="relative z-10 my-10 lg:my-0 space-y-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#FF8C32]">
            Five-Dashboard Restaurant Operating System
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold leading-tight tracking-tight">
            Precision floor control, live kitchen tickets, and PKR financial clarity.
          </h1>
          <p className="text-sm text-white/75 max-w-md leading-relaxed">
            Every role signs into a dedicated workspace protected by server-side RBAC, scrypt
            credential hashing, and immutable transaction audit logging.
          </p>

          <div className="grid grid-cols-2 gap-3 max-w-md pt-2">
            <div className="p-3.5 rounded-2xl bg-black/30 border border-white/10">
              <p className="text-[11px] text-white/60">Default Currency</p>
              <p className="text-sm font-bold font-mono-tabular mt-0.5">PKR (Rs.) · en-PK</p>
            </div>
            <div className="p-3.5 rounded-2xl bg-black/30 border border-white/10">
              <p className="text-[11px] text-white/60">Storage Engine</p>
              <p className="text-sm font-bold font-mono-tabular mt-0.5">MySQL 8</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 text-xs text-white/60 border-t border-white/10 pt-5">
          <span>Role-Based Access Control Active</span>
          <span className="font-mono-tabular">Owner · Admin · Manager · Waiter · KDS · POS</span>
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="flex-1 flex flex-col justify-between p-6 sm:p-10 lg:p-14">
        <div className="flex justify-end">
          <div
            role="group"
            aria-label="Theme mode"
            className="flex items-center p-1 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800"
          >
            {themeOptions.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                onClick={() => setTheme(opt.mode)}
                className={cn(
                  'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  theme === opt.mode
                    ? 'bg-[#FF6B00] text-white'
                    : 'text-neutral-500 hover:text-[#0A0A0A] dark:text-neutral-400 dark:hover:text-white'
                )}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-8">
          {needsFirstRunSetup ? (
            <div className="rounded-3xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl p-7 sm:p-8 space-y-6">
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15 text-[#FF6B00] flex items-center justify-center">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h2 className="font-display text-2xl font-bold tracking-tight">
                  Initialize Owner Account
                </h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  First-run setup detected. Set a secure Owner password to claim your local
                  Samz RMS workspace and unlock staff provisioning.
                </p>
              </div>

              {serverError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={claimForm.handleSubmit(onClaimSubmit)} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Owner Full Name
                  </label>
                  <input
                    type="text"
                    {...claimForm.register('name')}
                    className="w-full h-11 px-3.5 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
                    placeholder="Ayesha Tariq"
                  />
                  {claimForm.formState.errors.name && (
                    <p className="text-[11px] text-red-500">
                      {claimForm.formState.errors.name.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Owner Email
                  </label>
                  <input
                    type="email"
                    {...claimForm.register('email')}
                    className="w-full h-11 px-3.5 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
                    placeholder="ayesha@emberplate.pk"
                  />
                  {claimForm.formState.errors.email && (
                    <p className="text-[11px] text-red-500">
                      {claimForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Create Password (min 8 characters)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      {...claimForm.register('password')}
                      className="w-full h-11 pl-3.5 pr-10 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
                      placeholder="Enter strong password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#FF6B00] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {claimForm.formState.errors.password && (
                    <p className="text-[11px] text-red-500">
                      {claimForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Confirm Password
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    {...claimForm.register('confirmPassword')}
                    className="w-full h-11 px-3.5 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
                    placeholder="Re-enter password"
                  />
                  {claimForm.formState.errors.confirmPassword && (
                    <p className="text-[11px] text-red-500">
                      {claimForm.formState.errors.confirmPassword.message}
                    </p>
                  )}
                </div>

                <Button type="submit" disabled={authBusy} className="w-full h-11 text-sm">
                  <KeyRound className="w-4 h-4" />
                  <span>{authBusy ? 'Initializing Owner...' : 'Claim Owner Account & Enter'}</span>
                </Button>
              </form>
            </div>
          ) : (
            <div className="rounded-3xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl p-7 sm:p-8 space-y-6">
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15 text-[#FF6B00] flex items-center justify-center">
                  <Lock className="w-6 h-6" />
                </div>
                <h2 className="font-display text-2xl font-bold tracking-tight">
                  Staff Workspace Sign In
                </h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Authenticate with your restaurant staff email and password. You will be routed
                  automatically to your assigned dashboard.
                </p>
              </div>

              {serverError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={loginForm.handleSubmit(onLoginSubmit)} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Work Email
                  </label>
                  <input
                    type="email"
                    {...loginForm.register('email')}
                    className="w-full h-11 px-3.5 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
                    placeholder="name@emberplate.pk"
                  />
                  {loginForm.formState.errors.email && (
                    <p className="text-[11px] text-red-500">
                      {loginForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      {...loginForm.register('password')}
                      className="w-full h-11 pl-3.5 pr-10 rounded-xl text-sm bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
                      placeholder="Enter your password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#FF6B00] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {loginForm.formState.errors.password && (
                    <p className="text-[11px] text-red-500">
                      {loginForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <Button type="submit" disabled={authBusy} className="w-full h-11 text-sm">
                  <Lock className="w-4 h-4" />
                  <span>{authBusy ? 'Signing In...' : 'Sign In to Workspace'}</span>
                </Button>
              </form>

              <div className="p-3.5 rounded-2xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200/80 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400 space-y-1">
                <p className="font-semibold text-[#0A0A0A] dark:text-white">
                  Staff Access Note
                </p>
                <p>
                  {hasEnvPasscode
                    ? 'Environment ADMIN_PASSCODE is active for Owner/Admin sign-in. Set individual staff passwords inside Users & Roles.'
                    : 'Seeded staff accounts require a password set by an Owner or Administrator inside Users & Roles before signing in.'}
                </p>
              </div>
            </div>
          )}
        </div>

        <p className="text-center text-[11px] text-neutral-400">
          Samz RMS · Protected Express & MySQL Session Gateway
        </p>
      </div>
    </div>
  );
};
