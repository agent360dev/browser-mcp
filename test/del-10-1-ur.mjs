/**
 * A stopwatch for limits that are about the extension and not about the machine that runs the tests. When node itself is held back (a loaded CI machine),
 * nothing in this process can answer; those stops are seen here as a 10 ms tick that came more than 50 ms late, and are taken off. A wait the extension
 * chooses to make is never taken off: the tick runs on beside it. Measured: an answer after 2.6-2.75 s read 3121 ms on a machine with load 85.
 */
export function stopwatch() {
  const start = Date.now();
  let last = start, held = 0;
  const look = () => { const now = Date.now(); if (now - last > 50) held += now - last - 10; last = now; return now; };
  const tick = setInterval(look, 10);
  return () => { clearInterval(tick); return look() - start - held; };
}
