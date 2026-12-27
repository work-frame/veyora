import type { Logger } from './logger.ts';

/** Work that continues after the response, such as sending email. */
export class Background {
  readonly #logger: Logger;
  readonly #tasks = new Set<Promise<void>>();
  /** Tasks that work through a list should finish the current item and leave the rest for the next start. */
  isStopping = false;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  run(name: string, task: () => Promise<unknown>): void {
    const promise: Promise<void> = task()
      .then(() => undefined)
      .catch((err: unknown) => this.#logger.error({ err, task: name }, 'Background task failed'))
      .finally(() => this.#tasks.delete(promise));
    this.#tasks.add(promise);
  }

  async idle(): Promise<void> {
    while (this.#tasks.size > 0) await Promise.all(this.#tasks);
  }
}
