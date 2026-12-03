/**
 * Undo/redo for one tab and one session. Each entry has a label and two idempotent async functions.
 * A new change clears redo. At most `limit` (100) steps are kept.
 */
export interface Command {
  label: string;
  /** Return false when the change failed: the stack then keeps its place. */
  run: () => unknown;
  inverse: () => unknown;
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
    return cmd;
  }
  /** Forget a recorded step whose change failed. */
  drop(cmd: Command) {
    this.past = this.past.filter((c) => c !== cmd);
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
    if ((await cmd.inverse()) === false) {
      this.future = this.future.filter((c) => c !== cmd);
      this.past.push(cmd);
      return null;
    }
    return cmd.label;
  }
  async redo(): Promise<string | null> {
    const cmd = this.future.pop();
    if (!cmd) return null;
    this.past.push(cmd);
    if ((await cmd.run()) === false) {
      this.past = this.past.filter((c) => c !== cmd);
      this.future.push(cmd);
      return null;
    }
    return cmd.label;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
