import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { useRmsStore } from '../store/useRmsStore';
import type { ModuleRoute } from '../types/rms';
import { Button, Card } from './ui/Primitives';

export const SharedModuleView: React.FC<{
  route: Exclude<ModuleRoute, 'owner' | 'floor' | 'waiter' | 'kitchen' | 'pos'>;
}> = ({ route }) => {
  const { setActiveRoute } = useRmsStore();

  return (
    <Card className="p-8 text-center space-y-4">
      <div className="w-12 h-12 rounded-2xl bg-[#FFF0E5] dark:bg-[#FF6B00]/15 text-[#FF6B00] flex items-center justify-center mx-auto">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-bold font-display">Module Unavailable</h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          The requested module ({route}) is unavailable for your current workspace view.
        </p>
      </div>
      <Button variant="primary" onClick={() => setActiveRoute('owner')}>
        Return to Dashboard
      </Button>
    </Card>
  );
};
