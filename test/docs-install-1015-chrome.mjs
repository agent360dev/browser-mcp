import { assertCopies, anchorCases } from './docs-install-1015-common.mjs';
assertCopies();
// Run from the repo through scripts/flow-isoleret.mjs --koer test/… .
// Only localhost is served; all page requests to other hosts are blocked.
import { createServer } from 'node:http';
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, extname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const WebSocket = createRequire(pathToFileURL(join(root, 'mcp-server/index.js')))('ws');
const argument = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const output = resolve(argument('--out', 'docs-install-1015-chrome.json'));
const shots = resolve(argument('--shots', 'docs-install-1015-shots'));
const docs = resolve(argument('--docs', join(root, 'docs')));
const port = Number(argument('--port', '22146'));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid HTTP port');
const origin = `http://127.0.0.1:${port}`;
const files = dir => readdirSync(dir).flatMap(name => {
  const file = join(dir, name);
  return statSync(file).isDirectory() ? files(file) : file.endsWith('.html') ? [file] : [];
});
const allPages = files(docs).map(file => '/' + relative(docs, file).replaceAll('\\', '/'));
if (allPages.length < 50) throw new Error('Expected the entire docs site, at least 50 pages');
// --pages a,b narrows the layout run. Only the planted mutations use it; the acceptance run measures every page.
const only = argument('--pages', '').split(',').filter(Boolean);
for (const page of only) if (!allPages.includes(page)) throw new Error(`Unknown page: ${page}`);
const pages = only.length ? only : allPages;
const server = createServer((req, res) => {
  try {
    let path = resolve(docs, '.' + decodeURIComponent(new URL(req.url, origin).pathname));
    if (!path.startsWith(docs + sep) && path !== docs) throw new Error('Outside docs');
    if (statSync(path).isDirectory()) path = join(path, 'index.html');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' })[extname(path)] || 'application/octet-stream');
    res.end(readFileSync(path));
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
let ws, targetId, sessionId;
const pending = new Map();
let next = 0;
function send(method, params = {}, session = sessionId) {
  return new Promise((ok, fail) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); fail(new Error(`${method} timed out`)); }, 15000);
    pending.set(id, { ok, fail, timer });
    ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
  });
}
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};
const results = [], failures = [], anchors = [], blocked = new Set();
try {
  const version = await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/version`)).json();
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail); });
  ws.on('message', data => {
    const message = JSON.parse(data);
    if (message.id) {
      const call = pending.get(message.id);
      if (!call) return;
      clearTimeout(call.timer); pending.delete(message.id);
      message.error ? call.fail(new Error(JSON.stringify(message.error))) : call.ok(message.result);
    } else if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      const local = request.url.startsWith(origin + '/') || request.url.startsWith('data:');
      if (!local) blocked.add(new URL(request.url).origin);
      send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId, ...(!local ? { errorReason: 'BlockedByClient' } : {}) }, message.sessionId).catch(() => {});
    }
  });
  ({ targetId } = await send('Target.createTarget', { url: 'about:blank' }, null));
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }, null));
  await send('Page.enable');
  await send('Page.bringToFront');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  mkdirSync(shots, { recursive: true });
  console.log(`Chrome ${version.Browser}; ${pages.length} pages; cache disabled; external requests blocked`);
  if (!process.argv.includes('--anchors-only')) for (const touch of [false, true]) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 1 });
    for (const path of pages) {
      const url = `${origin}${path}?measure=${touch}`;
      const navigation = await send('Page.navigate', { url });
      if (navigation.errorText) throw new Error(navigation.errorText);
      for (let tries = 0; ; tries++) {
        if (await evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`)) break;
        if (tries > 200) throw new Error(`Page not loaded: ${path}`);
        await new Promise(ok => setTimeout(ok, 20));
      }
      for (const width of [300, 320, 360, 375, 768, 1280]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: touch });
      await evaluate('document.fonts.ready.then(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))');
      const measurement = await evaluate(`(() => {
        const vw = document.documentElement.clientWidth;
        const issues = [];
        for (const el of [document.documentElement, document.body]) if (/hidden|clip/.test(getComputedStyle(el).overflowX)) issues.push({kind:'hidden-overflow', element:el.tagName});
        const rootWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
        if (rootWidth > vw + 1) issues.push({kind:'page-overflow', width:rootWidth, viewport:vw});
        for (const el of document.querySelectorAll('.top-in,.logo,.tn,.brand,.nav,.inst,.inst-s,.steps>li,.steps>li>div,.code,.copy')) {
          const r = el.getBoundingClientRect();
          if (r.width && r.height && (r.left < -1 || r.right > vw + 1)) issues.push({kind:'element-overflow', element:el.className, left:r.left, right:r.right, viewport:vw});
        }
        let codeChecks = 0;
        for (const block of document.querySelectorAll('.code')) {
          const pre = block.querySelector('pre'), button = block.querySelector('.copy');
          if (!pre || !button) throw new Error('Code block lacks pre or copy button');
          if (!block.getClientRects().length || !block.getBoundingClientRect().width) continue;
          // Both normal and fallback labels must fit; docs.js can use either.
          const original = button.textContent;
          for (const label of [original, 'Select & copy']) {
            button.textContent = label;
            for (const end of [false, true]) {
              pre.scrollLeft = end ? pre.scrollWidth : 0;
              const p = pre.getBoundingClientRect(), b = button.getBoundingClientRect();
              const range = document.createRange(); range.selectNodeContents(pre);
              for (const r of range.getClientRects()) {
                const left = Math.max(r.left, p.left), right = Math.min(r.right, p.right);
                const top = Math.max(r.top, p.top), bottom = Math.min(r.bottom, p.bottom);
                if (right > left && bottom > top && Math.min(right,b.right)-Math.max(left,b.left)>0.5 && Math.min(bottom,b.bottom)-Math.max(top,b.top)>0.5)
                  issues.push({kind:'copy-overlap', code:pre.textContent.slice(0,70), label, end});
              }
              if (innerWidth > 640 && b.left - p.right < 4) issues.push({kind:'copy-gap', gap:b.left-p.right, label, end});
              if (b.left < -1 || b.right > vw+1) issues.push({kind:'copy-overflow', label, end});
              codeChecks++;
            }
          }
          button.textContent = original; pre.scrollLeft = 0;
        }
        if (location.pathname.startsWith('/docs/install-') && !codeChecks) issues.push({kind:'hidden-install-code'});
        return {viewport:vw, innerWidth, rootWidth, touch:matchMedia('(pointer:coarse)').matches,
          css:[...document.querySelectorAll('link[rel=stylesheet]')].map(e=>e.getAttribute('href')), codeChecks, issues};
      })()`);
      if (measurement.touch !== touch) throw new Error('Pointer emulation failed');
      if (measurement.innerWidth !== width) measurement.issues.push({ kind: 'viewport-mismatch', expected: width, actual: measurement.innerWidth });
      const row = { path, width, touch, ...measurement };
      results.push(row);
      if (row.issues.length) failures.push(row);
      if (!touch && ((width === 320 && ['/index.html', '/privacy.html'].includes(path)) || (width === 360 && path.includes('install-codex/')) || (width === 768 && path.includes('install-vscode/')))) {
        if (path.includes('install-vscode/')) await evaluate(`document.querySelector('.code').scrollIntoView({block:'center',behavior:'instant'})`);
        const picture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        const name = path.replace(/\//g, '-').replace(/^-|\.html$/g, '');
        writeFileSync(join(shots, `${name}-${width}.png`), Buffer.from(picture.data, 'base64'));
      }
      }
    }
    console.log(`${touch ? 'touch' : 'mouse'}: ${pages.length} pages at all six widths measured`);
  }
  // Navigate as a reader: click a real fragment link from the top of the page.
  // Expected headings are independent of the alias markup, so a misplaced or hidden
  // alias cannot pass by merely having an id or by scrolling the wrong heading.
  if (!process.argv.includes('--layout-only')) for (const width of [320, 1280]) {
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const c of anchorCases) {
      assertCopies();
      const url = `${origin}/docs/install-${c.client}/index.html?anchor=${width}-${c.name}`;
      await send('Page.navigate', {url});
      for (let tries = 0; ; tries++) {
        if (await evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`)) break;
        if (tries > 200) throw new Error(`Anchor page not loaded: ${url}`);
        await new Promise(ok => setTimeout(ok, 20));
      }
      await evaluate(`document.fonts.ready.then(() => new Promise(ok => requestAnimationFrame(ok)))`);
      await evaluate(`(() => {
        document.documentElement.style.scrollBehavior = 'auto';
        window.scrollTo(0, 0);
        const a = document.createElement('a'); a.href = '#' + ${JSON.stringify(c.name)};
        a.textContent = 'Old installation link'; document.body.append(a); a.click(); a.remove();
      })()`);
      await evaluate('new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))');
      const measurement = await evaluate(`(() => {
        const heading = document.getElementById(${JSON.stringify(c.target)});
        const r = heading?.getBoundingClientRect();
        const bars = [...document.querySelectorAll('.top,.topbar')].map(e=>e.getBoundingClientRect()).filter(r=>r.top<=0 && r.bottom>0);
        const topbarBottom = Math.max(0,...bars.map(r=>r.bottom));
        return {hash:location.hash, scrollY, top:r?.top, bottom:r?.bottom, height:r?.height,
          topbarBottom, viewport:innerHeight, heading:heading?.textContent};
      })()`);
      const ok = measurement.hash === '#' + c.name && measurement.scrollY > 0 && measurement.height > 0 &&
        measurement.top >= measurement.topbarBottom && measurement.bottom <= measurement.viewport;
      anchors.push({...c, width, ...measurement, ok});
    }
  }
  assertCopies();
  const counts = {};
  for (const row of failures) for (const issue of row.issues) counts[issue.kind] = (counts[issue.kind] || 0) + 1;
  const report = { docs, browser: version.Browser, pageCount: pages.length, widths: [300,320,360,375,768,1280], blocked: [...blocked], counts, results, anchors };
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ measurements: results.length, failedMeasurements: failures.length, anchorChecks: anchors.length, failedAnchors: anchors.filter(a=>!a.ok).length, counts, output }));
  process.exitCode = failures.length || anchors.some(a=>!a.ok) ? 1 : 0;
} finally {
  if (targetId && ws?.readyState === WebSocket.OPEN) await send('Target.closeTarget', { targetId }, null).catch(() => {});
  ws?.close();
  for (const call of pending.values()) clearTimeout(call.timer);
  await new Promise(ok => server.close(ok));
}
