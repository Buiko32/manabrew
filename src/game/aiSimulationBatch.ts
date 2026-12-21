export async function runJobsConcurrently<T>(
  count: number,
  concurrency: number | (() => number),
  shouldStop: () => boolean,
  run: (index: number) => Promise<T>,
  onComplete: (result: T) => unknown,
): Promise<void> {
  let nextIndex = 0;
  let active = 0;
  let failed = false;

  await new Promise<void>((resolve, reject) => {
    function schedule() {
      if (failed) return;
      const requested = typeof concurrency === "function" ? concurrency() : concurrency;
      const limit = Number.isFinite(requested) ? Math.max(1, Math.floor(requested)) : 1;
      while (!shouldStop() && nextIndex < count && active < limit) {
        active++;
        void execute(nextIndex++);
      }
      if (!active) resolve();
    }

    async function execute(index: number) {
      try {
        const result = await run(index);
        if (!failed && !shouldStop()) await onComplete(result);
        active--;
        schedule();
      } catch (error) {
        failed = true;
        reject(error);
      }
    }

    schedule();
  });
}
