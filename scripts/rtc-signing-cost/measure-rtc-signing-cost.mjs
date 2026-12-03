// Measures the cost of signing every ordinary RTC room send through the production signer and verifier.
//
//   node scripts/rtc-signing-cost/measure-rtc-signing-cost.mjs            runs it here, in Node, and prints JSON
//   node scripts/rtc-signing-cost/measure-rtc-signing-cost.mjs --page OUT writes the self-contained phone page to OUT
//
// The page runs the same workload in the browser that opens it. WebCrypto needs a secure context, so open it over
// https (or on localhost); over plain http on a LAN address it reports that it cannot run.
import { buildSync } from 'esbuild';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');
const iterations = 1000;
const pageIndex = process.argv.indexOf('--page');

if (pageIndex === -1) {
    await runInNode();
}
else {
    writePage(process.argv[pageIndex + 1]);
}

function bundle(contents, platform) {
    const result = buildSync({
        absWorkingDir: repoRoot,
        stdin: { contents, resolveDir: scriptDir, loader: 'ts', sourcefile: 'rtc-signing-cost-entry.ts' },
        bundle: true,
        minify: platform === 'browser',
        format: platform === 'browser' ? 'iife' : 'esm',
        platform,
        target: 'es2022',
        write: false
    });
    return result.outputFiles[0].text;
}

async function runInNode() {
    const code = bundle(`export { runRtcSigningCost } from './rtc-signing-cost-workload.ts';`, 'node');
    const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
    const { runRtcSigningCost } = await import(url);
    const report = await runRtcSigningCost({
        subtle: globalThis.crypto.subtle,
        iterations,
        nowMs: () => performance.now()
    });
    console.log(
        JSON.stringify({ runtime: `node ${process.version} ${process.platform} ${process.arch}`, ...report }, null, 2)
    );
}

function writePage(outputPath) {
    if (!outputPath) {
        throw new Error('--page needs an output path');
    }
    const code = bundle(
        `import { runRtcSigningCost } from './rtc-signing-cost-workload.ts';
         (window as unknown as { runRtcSigningCost: typeof runRtcSigningCost; }).runRtcSigningCost = runRtcSigningCost;`,
        'browser'
    );
    writeFileSync(outputPath, toPageHtml(code.replaceAll('</script', '<\\/script')));
    console.log(`wrote ${outputPath}`);
}

function toPageHtml(code) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RTC signing cost</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --fg: #1b1b1f; --muted: #5f6068; --line: #d9d9de; --accent: #2457c5; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #151518; --fg: #ececf0; --muted: #a3a3ad; --line: #34343b; --accent: #7aa2ff; } }
:root[data-theme="dark"] { --bg: #151518; --fg: #ececf0; --muted: #a3a3ad; --line: #34343b; --accent: #7aa2ff; }
body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font: 15px/1.45 system-ui, sans-serif; }
main { max-width: 760px; margin: 0 auto; }
h1 { font-size: 20px; margin: 0 0 4px; }
p { color: var(--muted); margin: 4px 0 12px; }
button { font: inherit; padding: 10px 16px; border-radius: 8px; border: 1px solid var(--accent); background: var(--accent); color: #fff; }
button.secondary { background: transparent; color: var(--accent); }
.table-wrap { overflow-x: auto; margin: 12px 0; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; font-size: 13px; }
th, td { border-bottom: 1px solid var(--line); padding: 6px 8px; text-align: right; white-space: nowrap; }
th:first-child, td:first-child { text-align: left; }
textarea { width: 100%; box-sizing: border-box; min-height: 160px; font: 12px ui-monospace, monospace; background: transparent; color: var(--fg); border: 1px solid var(--line); border-radius: 8px; }
#status { font-weight: 600; color: var(--fg); }
</style>
</head>
<body>
<main>
<h1>RTC signing cost</h1>
<p>Signs and verifies ${iterations} room sends per case with the production code. Keep the screen on and the page in front; it takes under a minute on a desktop and a few minutes on a phone.</p>
<p id="device"></p>
<button id="run">Run</button>
<p id="status"></p>
<div class="table-wrap"><table id="results" hidden>
<thead><tr><th>Case</th><th>Frame +B</th><th>Sign p50 µs</th><th>Sign p95</th><th>Verify p50 µs</th><th>Verify p95</th><th>Repeat p50 µs</th><th>First from sender p50 µs</th></tr></thead>
<tbody></tbody></table></div>
<div id="copy" hidden>
<p>Copy this block and paste it back to Claude.</p>
<textarea id="json" readonly></textarea>
<button id="copy-button" class="secondary">Copy</button>
</div>
</main>
<script>${code}</script>
<script>
const device = navigator.userAgent + ' · ' + (navigator.hardwareConcurrency || '?') + ' cores';
document.getElementById('device').textContent = device;
const status = document.getElementById('status');
const fmt = (us) => us.toFixed(0);
document.getElementById('run').addEventListener('click', async (event) => {
  const subtle = window.isSecureContext && window.crypto && window.crypto.subtle;
  if (!subtle) {
    status.textContent = 'This page is not in a secure context, so WebCrypto is unavailable. Open it over https.';
    return;
  }
  event.target.disabled = true;
  try {
    const report = await window.runRtcSigningCost({
      subtle, iterations: ${iterations}, nowMs: () => performance.now(),
      onCase: (label) => { status.textContent = 'Measuring ' + label + ' …'; }
    });
    const body = document.querySelector('#results tbody');
    body.replaceChildren(...report.cases.map((c) => {
      const row = document.createElement('tr');
      for (const cell of [c.label, c.signedFrameBytes - c.unsignedFrameBytes, fmt(c.sign.p50Us), fmt(c.sign.p95Us), fmt(c.verify.p50Us), fmt(c.verify.p95Us), fmt(c.verifyRepeated.p50Us), fmt(c.verifyFirstFromSender.p50Us)]) {
        const td = document.createElement('td'); td.textContent = String(cell); row.append(td);
      }
      return row;
    }));
    document.getElementById('results').hidden = false;
    document.getElementById('json').value = JSON.stringify({ runtime: device, ...report }, null, 1);
    document.getElementById('copy').hidden = false;
    status.textContent = 'Done.';
  } catch (error) {
    status.textContent = 'Failed: ' + (error && error.message || error);
  } finally {
    event.target.disabled = false;
  }
});
document.getElementById('copy-button').addEventListener('click', async () => {
  const text = document.getElementById('json');
  try { await navigator.clipboard.writeText(text.value); status.textContent = 'Copied.'; }
  catch { text.select(); status.textContent = 'Select the text and copy it.'; }
});
</script>
</body>
</html>
`;
}
