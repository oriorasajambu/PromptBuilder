import { useState } from 'react';
import { isDemo } from '../api';
import { Button, ConfirmDialog } from '../ui/controls';

function resetDemo() {
  // The theme is a preference, not demo data.
  for (const key of Object.keys(localStorage)) if (/^promptbuilder:(demo|draft|generator):/.test(key)) localStorage.removeItem(key);
  window.location.assign(import.meta.env.BASE_URL);
}

export function DemoNotice() {
  const [asking, setAsking] = useState(false);
  if (!isDemo) return null;
  return (
    <section aria-label="Demo" className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-accent-tint px-4 py-2 sm:px-6">
      <p className="flex-[1_1_240px]">
        <strong>Demo.</strong> Everything you save stays in this browser.
      </p>
      <Button onClick={() => setAsking(true)}>Reset demo</Button>
      {asking && (
        <ConfirmDialog title="Reset the demo?" confirm="Reset demo" cancel="Keep my data" onConfirm={resetDemo} onClose={() => setAsking(false)}>
          Everything you saved or changed here is removed from this browser.
        </ConfirmDialog>
      )}
    </section>
  );
}
