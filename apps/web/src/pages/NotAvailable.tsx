import { Button, EmptyState } from '@hct/ui';
import { Lock } from 'lucide-react';
import { Link } from '@tanstack/react-router';

export function NotAvailable() {
  return (
    <div className="mx-auto w-full max-w-xl p-6">
      <EmptyState
        icon={Lock}
        text="Not available to you."
        action={
          <Button asChild variant="outline">
            <Link to="/">Back to dashboard</Link>
          </Button>
        }
      />
    </div>
  );
}
