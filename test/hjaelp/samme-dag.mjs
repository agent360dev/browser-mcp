/**
 * A test that reads the date twice fails when the day changes in between. Measured on GitHub, 30 December 2026: two tests of the
 * stats bot were red in three jobs that ran across 00:00 UTC, and green in every other run.
 * The test is run once more only when the day did change while it ran. A failure within one day stands.
 */
const dagen = () => { const d = new Date(); return `${d.toISOString().slice(0, 10)} ${d.toDateString()}`; };   // UTC and local

export const paaSammeDag = (fn, dag = dagen) => async (t) => {
  const foer = dag();
  try { return await fn(t); } catch (e) {
    if (dag() === foer) throw e;
    t?.diagnostic?.('the day changed while the test ran; it is run once more');
    return await fn(t);
  }
};
