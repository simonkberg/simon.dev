export class ExpiringNames {
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #ttlMs: number;

  constructor(ttlMs: number) {
    this.#ttlMs = ttlMs;
  }

  add(name: string, onChange: () => void): void {
    const added = !this.#timers.has(name);
    clearTimeout(this.#timers.get(name));
    this.#timers.set(
      name,
      setTimeout(() => this.delete(name, onChange), this.#ttlMs).unref(),
    );
    if (added) onChange();
  }

  delete(name: string, onChange: () => void): void {
    clearTimeout(this.#timers.get(name));
    if (this.#timers.delete(name)) onChange();
  }

  names(): string[] {
    return [...this.#timers.keys()];
  }
}
