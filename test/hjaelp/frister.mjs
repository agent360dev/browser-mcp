import { cpus, loadavg } from 'node:os';
import assert from 'node:assert/strict';

// Snapshot once per file: changing scale mid-test would change race ordering.
export function createDeadlines({ load = loadavg()[0], cores = cpus().length,
  now = () => performance.now(), schedule = setTimeout } = {}) {
  const perCore = Number.isFinite(load) && load >= 0 && Number.isFinite(cores) && cores > 0 ? load / cores : 0;
  const scale = Math.min(8, Math.max(1, perCore));
  const ms = (base) => Math.ceil(base * scale);
  const origin = now();
  const clock = {
    now: () => (now() - origin) / scale,
    setTimeout: (callback, delay, ...args) => schedule(callback, ms(delay), ...args),
  };
  return {
    scale, ms, clock,
    navigation: Object.freeze({ port: 250, luk: 300, loft: 900 }),
    margin: 250,
    call: ms(20000), exit: ms(5000), retry: ms(100),
    modelCall: 12000, serverTest: 90000,
    // The model keeps its original logical milliseconds. Both its clock and
    // timers dilate together, preserving deadline/delay ratios and mutants.
    test(register) {
      return (name, options, body) => {
        if (typeof options === 'function') { body = options; options = {}; }
        const timeout = ms(options.timeout ?? 45000);
        return register(name, { ...options, timeout }, async (context) => {
          const start = now();
          try { return await body(context); }
          finally {
            const elapsed = now() - start;
            context.diagnostic(`elapsed=${elapsed.toFixed(1)}ms budget=${timeout}ms usage=${(100 * elapsed / timeout).toFixed(1)}% scale=${scale.toFixed(2)}`);
            assert.ok(elapsed <= timeout / 2,
              `${name} exceeded 50% of its deadline: ${elapsed.toFixed(1)}ms / ${timeout}ms`);
          }
        });
      };
    },
  };
}

export const deadlines = createDeadlines();
