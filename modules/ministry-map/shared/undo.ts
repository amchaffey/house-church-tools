/**
 * Undo/redo for one tab and one session. Each entry has a label and two idempotent async functions.
 * A new change clears redo. At most `limit` (100) steps are kept.
 */
export interface Command {
  label: string;
  run: () => Promise<void> | void;
  inverse: () => Promise<void> | void;
}

export class UndoStack {
  private past: Command[] = [];
  private future: Command[] = [];
  constructor(private limit = 100) {}

  /** Record a change that has already been made. */
  record(cmd: Command) {
    this.past.push(cmd);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  get undoLabel() {
    return this.past.at(-1)?.label ?? null;
  }
  get redoLabel() {
    return this.future.at(-1)?.label ?? null;
  }
  get size() {
    return this.past.length;
  }
  async undo(): Promise<string | null> {
    const cmd = this.past.pop();
    if (!cmd) return null;
    this.future.push(cmd);
    await cmd.inverse();
    return cmd.label;
  }
  async redo(): Promise<string | null> {
    const cmd = this.future.pop();
    if (!cmd) return null;
    this.past.push(cmd);
    await cmd.run();
    return cmd.label;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
