// Builds the probe page from a tree without changing it: the handles the driver needs are inserted while bundling. A handle whose place is not found ends the build.
import fs from 'node:fs'; import path from 'node:path';
const W = process.env.W; const seen = new Set();
const HOOKS = [
  ['rtc-overlay', 'shared/webrtc/qrtc-peer-connection.ts', /private startNativeConnection\(pc: RTCPeerConnection\): void \{|const pc = new RTCPeerConnection\(this\.configuration\);/, (m) => `${m} (globalThis as any).__s7?.pc(this.input.peerSessionId, pc);`],
  ['signal', 'shared/webrtc/qrtc-peer-connection.ts', /private async sendSignal\([^)]*\): Promise<void> \{/, (m) => `${m} if ((globalThis as any).__s7?.signalsBlocked(this.input.peerSessionId)) { return; }`],
  ['report', 'shared-web/browser/rtc/dead-link/start-browser-rtc-dead-link-reporter.ts', /function sendDeadLinkReport\([\s\S]*?\): 'sent' \| 'not-sent' \{/, (m) => `${m} const s7 = (globalThis as any).__s7?.report(report); if (s7 === 'withheld') { return 'sent'; } if (s7 === 'not-sent') { return 'not-sent'; }`],
  ['layout', 'shared-web/browser/state-cache/overlay-topology-message-dispatch.ts', /export async function adoptOverlayTopology\([\s\S]*?\): Promise<AdoptOverlayTopologyResult> \{/, (m) => `${m} (globalThis as any).__s7?.layout(input.topology.version);`],
  // what the page records of the layouts it replaced, and why it refuses a copy
  ['history', 'shared/repository/overlays-repository.ts', /const transitions = computeAcceptedLayoutTransitions\(change\);/, (m) => `${m} (globalThis as any).__s7?.history(change, transitions);`],
  ['refused', 'shared/multicast/room-authority/rtc-room-snapshot-admission.ts', /if \(admission\.kind === 'not-room' \|\| plan\.dropReasonCode === 'expired'\) \{\s*return plan;\s*\}/, (m) => `${m} (globalThis as any).__s7?.refused(admission, fromPeerId);`],
  ['hop', 'shared/services/web-rtc-rx-streamer-service.ts', /const message = decoded\.right!;/, (m) => `${m} (globalThis as any).__s7?.hop(message, peer.peerId);`]
];
// a tree from before the reports has no reporter
if (!fs.existsSync(path.resolve(W, 'packages/shared-web/browser/rtc/dead-link/start-browser-rtc-dead-link-reporter.ts'))) HOOKS.splice(HOOKS.findIndex(([n]) => n === 'report'), 1);
const hooks = { name: 's7-hooks', enforce: 'pre', transform(code, id) { let out = code; for (const [n, f, re, to] of HOOKS) if (id.split('?')[0].endsWith('/packages/' + f)) { if (!re.test(out)) throw new Error(`hook ${n}: no place in ${f}`); out = out.replace(re, to); seen.add(n); } return out === code ? null : { code: out, map: null }; },
  buildEnd() { for (const [n] of HOOKS) if (!seen.has(n)) throw new Error(`hook ${n} was not used`); } };
export default { root: path.dirname(new URL(import.meta.url).pathname), base: './', plugins: [hooks],
  resolve: { alias: Object.fromEntries(['shared-test', 'shared-web', 'shared-server', 'shared-graph', 'shared'].map((n) => ['@' + n, path.resolve(W, 'packages', n)])) },
  build: { outDir: process.env.OUT, emptyOutDir: true, target: 'es2023', minify: false } };
