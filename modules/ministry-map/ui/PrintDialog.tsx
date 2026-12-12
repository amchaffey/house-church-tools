import { Button, Dialog, DialogContent, Label, toast } from '@hct/ui';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import type { MapData } from '../shared/index.ts';
import { errorText, TOUCH } from './format.ts';
import { printMap } from './pdf.ts';
import { Segmented } from './Segmented.tsx';

type Which = 'male' | 'female' | 'both';
type Lines = 'with' | 'without';

/** Choose what to print: Guys, Ladies or both (each on its own page), with or without lines. */
export function PrintDialog({
  open,
  onOpenChange,
  data,
  defaultLines,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MapData;
  defaultLines: boolean;
}) {
  const [which, setWhich] = useState<Which>('both');
  const [lines, setLines] = useState<Lines>(defaultLines ? 'with' : 'without');
  const [busy, setBusy] = useState(false);
  const print = async () => {
    setBusy(true);
    try {
      await printMap(data, { sides: which === 'both' ? ['male', 'female'] : [which], lines: lines === 'with' });
      onOpenChange(false);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Print the map" description="Each map prints on its own page.">
        <div className={`flex flex-col gap-4 ${TOUCH}`}>
          <div>
            <Label className="mb-1 block">Map</Label>
            <Segmented
              label="Map"
              value={which}
              onChange={setWhich}
              items={[
                { id: 'male', label: 'Guys' },
                { id: 'female', label: 'Ladies' },
                { id: 'both', label: 'Both' },
              ]}
            />
          </div>
          <div>
            <Label className="mb-1 block">Lines</Label>
            <Segmented
              label="Lines"
              value={lines}
              onChange={setLines}
              items={[
                { id: 'with', label: 'With lines' },
                { id: 'without', label: 'Without lines' },
              ]}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={print} disabled={busy}>
              <Printer /> Print
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
