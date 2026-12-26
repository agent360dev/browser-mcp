export async function observeWelcome(socket, url, signal) {
  const pending = new Map();
  const seen = new Set();
  let nextId = 0;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    for (const complete of pending.values()) complete({ error: true });
    pending.clear();
    socket.close();
  }

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Chrome: faneobservation lukket'));
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chrome: faneobservation timeout ved ${method}`));
      }, 10000);
      pending.set(id, response => {
        clearTimeout(timer);
        if (response.error || !response.result) reject(new Error(`Chrome: faneobservation afviste ${method}`));
        else resolve(response.result);
      });
      try { socket.send(JSON.stringify({ id, method, params })); }
      catch { close(); }
    });
  }

  function count(info) {
    if (typeof info?.type !== 'string' || typeof info.targetId !== 'string' || typeof info.url !== 'string') {
      throw new Error('Chrome: ugyldig fanehændelse');
    }
    if (info.type === 'page' && info.url === url) seen.add(info.targetId);
  }

  socket.on('message', data => {
    try {
      const message = JSON.parse(String(data));
      if (message.id !== undefined) {
        const complete = pending.get(message.id);
        pending.delete(message.id);
        complete?.(message);
      } else if (['Target.targetCreated', 'Target.targetInfoChanged'].includes(message.method)) {
        count(message.params?.targetInfo);
      }
    } catch { close(); }
  });
  socket.on('close', close);
  socket.on('error', close);
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    await send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }, { exclude: true }] });
    if (closed) throw new Error('Chrome: faneobservation brudt ved opstart');
    return {
      async finish() {
        try {
          // A reply on the discovery socket bounds the window after the first tool call.
          // Discovery events retain URLs from targets that have already gone away.
          const { targetInfos } = await send('Target.getTargets', {
            filter: [{ type: 'page' }, { exclude: true }],
          });
          targetInfos.forEach(count);
          return closed ? null : seen.size;
        } catch { return null; }
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
