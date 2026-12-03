import { Badge, Checkbox, Input, Label, Select } from '@hct/ui';
import { formatDate, PersonPicker, useNameOf } from './common.tsx';

export interface FieldDefDto {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'select' | 'multiselect' | 'person';
  options: string[];
  showInDirectory: boolean;
}

const NONE = '__none';

/** One custom-field input, rendered by the field's type. */
export function FieldInput(props: { def: FieldDefDto; value: unknown; onChange: (v: unknown) => void }) {
  const { def, value } = props;
  const id = `cf-${def.key}`;
  if (def.type === 'boolean')
    return (
      <label className="flex min-h-10 items-center gap-2.5 text-[15px]">
        <Checkbox checked={value === true} onCheckedChange={(v) => props.onChange(v === true)} />
        {def.label}
      </label>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{def.label}</Label>
      {def.type === 'text' ? <Input id={id} value={(value as string) ?? ''} onChange={(e) => props.onChange(e.target.value)} /> : null}
      {def.type === 'number' ? (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          value={(value as number | string | undefined) ?? ''}
          onChange={(e) => props.onChange(e.target.value)}
        />
      ) : null}
      {def.type === 'date' ? (
        <Input id={id} type="date" value={(value as string) ?? ''} onChange={(e) => props.onChange(e.target.value)} />
      ) : null}
      {def.type === 'select' ? (
        <Select
          aria-label={def.label}
          value={typeof value === 'string' && value ? value : NONE}
          onValueChange={(v) => props.onChange(v === NONE ? '' : v)}
          options={[{ value: NONE, label: 'Not set' }, ...def.options.map((o) => ({ value: o, label: o }))]}
        />
      ) : null}
      {def.type === 'multiselect' ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {def.options.map((o) => {
            const cur = Array.isArray(value) ? (value as string[]) : [];
            return (
              <label key={o} className="flex min-h-9 items-center gap-2 text-[15px]">
                <Checkbox
                  checked={cur.includes(o)}
                  onCheckedChange={(c) => props.onChange(c === true ? [...cur, o] : cur.filter((x) => x !== o))}
                />
                {o}
              </label>
            );
          })}
        </div>
      ) : null}
      {def.type === 'person' ? <PersonPicker id={id} value={(value as string) || null} onChange={(v) => props.onChange(v ?? '')} /> : null}
    </div>
  );
}

/** A stored custom value as text/chips. Returns null when there is nothing to show. */
export function FieldValue({ def, value }: { def: FieldDefDto; value: unknown }) {
  const nameOf = useNameOf();
  if (value === undefined || value === null || value === '') return null;
  switch (def.type) {
    case 'boolean':
      return <>{value === true ? 'Yes' : 'No'}</>;
    case 'date':
      return <>{formatDate(String(value))}</>;
    case 'person':
      return <>{nameOf(String(value))}</>;
    case 'multiselect':
      return Array.isArray(value) && value.length ? (
        <span className="flex flex-wrap gap-1">
          {value.map((v) => (
            <Badge key={String(v)}>{String(v)}</Badge>
          ))}
        </span>
      ) : null;
    default:
      return <>{String(value)}</>;
  }
}

/** Plain-text form for table cells and sorting. */
export function fieldText(def: FieldDefDto, value: unknown, nameOf: (id: string) => string): string {
  if (value === undefined || value === null || value === '') return '';
  if (def.type === 'boolean') return value === true ? 'Yes' : 'No';
  if (def.type === 'date') return formatDate(String(value));
  if (def.type === 'person') return nameOf(String(value));
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}
