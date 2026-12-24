// @ts-nocheck
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import { resolveDialLayoutRoles } from '@shared/api/group-lifecycle/resolve-dial-layout-roles.ts';
import { toCanonicalGroupRef } from '@shared/api/group-types.ts';
import { onAcceptedOverlayChange } from '@shared/repository/overlays-repository.ts';
import { readOverlayForGroup } from '@shared/services/webrtc-group-overlay-reading.ts';
const O = globalThis.__s7opts; configureApiClient({ apiBaseUrl: O.api });
const log = [], links = new Map(), got = [], sent = [], hops = [], pcs = [], states = new Map(); let last = '', mw, channel, seq = 0, me = -1, roomRef;
const put = (e) => log.push({ at: Date.now(), ...e }); const TYPE = 'room.publication-workload.frame.v1';
const blockedUntil = {}, dark = new Set(), withheld = new Set();
globalThis.__s7 = {
  // every native connection, by the player at its other end, with the UDP ports it uses. While the link is dark a new port is dropped by the kernel before the other end hears of it.
  pc(peer, pc) { const x = { peer, pc, ports: new Set() }; pcs.push(x);
    pc.addEventListener('icecandidate', (e) => { if (e.candidate?.protocol === 'udp') x.ports.add(e.candidate.port); });
    let send = null; Object.defineProperty(pc, 'onicecandidate', { configurable: true, get: () => send, set: (fn) => { send = fn; } });
    pc.addEventListener('icecandidate', async (e) => { if (e.candidate && dark.has(peer)) await globalThis.__s7dark(e.candidate.port); send?.call(pc, e); });
    pc.addEventListener('connectionstatechange', () => put({ k: 'pc', p: peer, s: pc.connectionState })); },
  // a layout that reached the page. 'layout-used' says that it became the layout in use.
  layout(v) { put({ k: 'layout-got', v }); },
  signalsBlocked: (peer) => (blockedUntil[peer] ?? 0) > performance.now(),
  report(r) { if (!O.reports && O.retry) { if (!withheld.has(r.reportedSessionId)) put({ k: 'report-withheld', p: r.reportedSessionId, id: r.reportId }); withheld.add(r.reportedSessionId); return 'not-sent'; } put({ k: O.reports ? 'report' : 'report-withheld', p: r.reportedSessionId, id: r.reportId }); return O.reports ? 'sent' : 'withheld'; },
  // every copy that arrives, and the player it came from
  hop(msg, from) { if (!O.trace || msg.payload.typeId !== TYPE) return; let r = msg.payload.resource; if (typeof r === 'string') r = JSON.parse(r); hops.push([r.by, r.seq, from, Date.now(), msg.diagnostics?.visitedPeerIds ?? []]); },
  history(c, t) { put({ k: 'history', held: c.held?.overlayVersion ?? null, taker: c.taker?.identity.version ?? null, had: c.recorded.map((x) => [x.replaced.overlayVersion, x.replacedBy.version]), has: t && t.map((x) => [x.replaced.overlayVersion, x.replacedBy.version]) }); },
  refused(a, from) { if (from) put({ k: 'refused', p: from, why: `${a.kind}: ${a.cause ?? ''} ${a.reason}` }); }
};
const overlay = (ledger, g) => readOverlayForGroup(ledger.acceptedOverlayCache, g.groupRef);
function current() { const m = mw?.webRtcGroupManager?.ledger; if (!m) return; for (const g of m.groups()) { const s = g.readGroup(), ov = overlay(m, g); if (s && ov && ov.provenance === 'server' && ov.state === 'active' && resolveDialLayoutRoles(s.group.lifecycleState).startsWith('accepted')) return { g, ov }; } }
let usedV = -1; const used = (v) => { if (v !== usedV) { usedV = v; put({ k: 'layout-used', v }); } };
const isOpen = (p) => mw.webRtcConnectionService.readPeer(p)?.channel.isOpen() ?? false;
// the lanes to every player this page knows, whether the layout names him or not
const lanes = new Map(); function pollLanes() { const s = mw?.webRtcConnectionService; if (!s) return; for (const p of new Set([...s.knownPeerIds(), ...lanes.keys()])) { const open = isOpen(p); if (open !== (lanes.get(p) ?? false)) put({ k: open ? 'lane-open' : 'lane-close', p }); if (open) lanes.set(p, true); else lanes.delete(p); } }
function poll() { pollLanes(); const c = current(); if (!c) return; const now = Date.now(), seen = new Set(), { ov } = c; const present = new Set(c.g.targetPeerIds()); used(ov.overlayVersion); const v = ov.overlayVersion, key = v + ':' + ov.nextHopSessionIds.join();
  if (key !== last) { last = key; put({ k: 'layout', v, next: ov.nextHopSessionIds, kind: ov.topology }); }
  for (const p of ov.nextHopSessionIds) { if (!present.has(p)) continue; seen.add(p); const open = isOpen(p); const l = links.get(p);
    if (!l) { links.set(p, { named: now, open, opened: open, closed: 0 }); put({ k: 'named', p, v, open }); }
    else if (open && !l.open) { put({ k: l.opened ? 'reopen' : 'open', p, v, ms: now - (l.opened ? l.closed : l.named) }); l.open = l.opened = true; }
    else if (!open && l.open) { put({ k: 'close', p, v }); l.open = false; l.closed = now; } }
  for (const [p, l] of links) if (!seen.has(p)) { put({ k: 'dropped', p, open: l.open }); links.delete(p); } }
setInterval(poll, O.pollMs);
const def = (roomRef) => ({ roomRef, topicId: 'room.publication-workload', typeId: TYPE, purpose: 'live', access: 'members', publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65536 } } });
globalThis.probe = {
  async enter(i, user, room, kind, idle, again) { me = i; put({ k: 'enter' });
    if (again) await rallar.auth.login({ username: user, password: 'local-password-1' }); else await rallar.auth.registerAndLogin({ username: user, password: 'local-password-1', displayName: user });
    await rallar.connect(); { const x = rallar.advanced.middleware(); mw = x.middleware ?? x; } const a = rallar.auth.restore();
    (mw.webSocketQueueBox?.socket ?? mw.socket)?.onWebsocketCallbacksDo('s7', { onOpen: () => put({ k: 'ws-open' }), onClose: (e) => put({ k: 'ws-close', code: e.code }) });
    onAcceptedOverlayChange(() => { const c = current(); if (c) used(c.ov.overlayVersion); poll(); });
    if (room) { roomRef = room; if (idle) return { ref: roomRef, sessionId: a.sessionId }; await rallar.rooms.join(room); }
    else { const s = await rallar.rooms.createAndSwitch({ displayName: 's7', maxMembers: 40, joinMode: 'open' }); roomRef = { applicationId: s.group.applicationId, workspaceId: s.group.workspaceId, groupId: s.group.groupId };
      await this.config({ topologyKind: kind }); }
    channel = rallar.messages.room(def(roomRef)); for (const on of ['onRtc', 'onWs']) channel[on]((p) => { got.push([p.by, p.seq, Date.now()]); });
    return { ref: roomRef, sessionId: a.sessionId }; },
  async config(config) { const a = rallar.auth.restore(), u = `${O.api}/api/state/apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}/groups/${roomRef.groupId}/topology/config/requests/s7-config-${crypto.randomUUID()}`;
    const r = await fetch(u, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.accessToken}`, 'x-client-id': a.clientId }, body: JSON.stringify({ config }) }); if (!r.ok) throw new Error(`layout setting refused: ${r.status} ${await r.text()}`); },
  async topology() { const a = rallar.auth.restore(), r = await fetch(`${O.api}/api/state/apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}/groups/${roomRef.groupId}/topology`, { headers: { authorization: `Bearer ${a.accessToken}`, 'x-client-id': a.clientId } }); return { status: r.status, body: await r.json() }; },
  // the management command that plans the room anew
  async rebuild() { const a = rallar.auth.restore(), r = await fetch(`${O.api}/api/state/apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}/groups/${roomRef.groupId}/topology/reconfigure/requests/s7-rebuild-${crypto.randomUUID()}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.accessToken}`, 'x-client-id': a.clientId }, body: JSON.stringify({ publish: true }) }); return { status: r.status, body: (await r.text()).slice(0, 300) }; },
  join: () => rallar.rooms.join(roomRef), leave: () => rallar.rooms.leave(roomRef.groupId),
  reports(on) { O.reports = on; O.retry = true; },
  // the same stream with the library's default carrier, which falls back to the server; its sender counts as player + 100
  streamDefault(ms) { let n = 0; return setInterval(() => { const s = n++; put({ k: 'sent-default', s }); channel.send({ by: me + 100, seq: s, sentAtEpochMs: Date.now() }, { resourceId: 'd' + me, ttlMs: 5000 }).catch((e) => put({ k: 'default-failed', s, e: String(e) })); channel.sendWs({ by: me + 200, seq: s, sentAtEpochMs: Date.now() }, { resourceId: 'w' + me, ttlMs: 5000 }).catch((e) => put({ k: 'ws-failed', s, e: String(e) })); }, ms); },
  stream(ms) { return setInterval(() => { const s = seq++, at = Date.now(); sent.push([s, at]); channel.sendRtc({ by: me, seq: s, sentAtEpochMs: at }, { resourceId: 'p' + me, ttlMs: 5000 }).catch((e) => put({ k: 'send-failed', s, e: String(e) })); }, ms); },
  endStream: (t) => clearInterval(t),
  view: () => { const c = current(); return c ? { v: c.ov.overlayVersion, kind: c.ov.topology, next: c.ov.nextHopSessionIds, closed: c.ov.nextHopSessionIds.filter((p) => !isOpen(p)).length } : null; },
  // closes the connection at this end and drops the signals to that player for ms, so that no new one comes up
  cut(peer, ms, close = true) { blockedUntil[peer] = performance.now() + ms; const l = pcs.filter((x) => close && x.peer === peer && x.pc.connectionState !== 'closed'); for (const x of l) x.pc.close(); put({ k: 'cut', p: peer, n: l.length }); return l.length; },
  darken(peer) { if (peer) dark.add(peer); return [...new Set(pcs.filter((x) => !peer || x.peer === peer).flatMap((x) => [...x.ports]))]; },
  brighten: () => dark.clear(),
  // a page that lies: reports each neighbour of its layout under a new id, with the product's own message and socket
  lie(ms) { const a = rallar.auth.restore(); return setInterval(() => { for (const p of current()?.ov.nextHopSessionIds ?? []) { const reportId = crypto.randomUUID(); if (__s7.report({ reportedSessionId: p, reportId }) === 'withheld') continue; const ref = toCanonicalGroupRef(roomRef);
    mw.webSocketQueueBox.sendLive(newALUntargetedMessage({ createdAtEpochMs: Date.now(), senderId: a.sessionId, route: newALRoute('rtc-dead-link', toWebRtcGroupKey(ref), reportId), typeId: 'rtc-dead-link', resource: { groupRef: ref, reportedSessionId: p, reportId, reporterSessionId: a.sessionId }, options: { ttlMs: 15000 } })); } }, ms); },
  read: () => ({ log, got, sent, hops })
};
put({ k: 'loaded' });
