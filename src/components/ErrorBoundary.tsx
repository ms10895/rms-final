import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from './ui/Primitives';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8F8F8] dark:bg-[#0A0A0A] text-[#0A0A0A] dark:text-white">
          <div className="max-w-md w-full p-6 rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 space-y-4">
            <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold font-display">Something went wrong</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 break-words">
                {this.state.message}
              </p>
            </div>
            <Button
              variant="primary"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
              }}
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reload View</span>
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
