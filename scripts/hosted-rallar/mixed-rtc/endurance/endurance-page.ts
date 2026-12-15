import type { Disposable } from 'playwright';

import type { BlackBoxRallarEvent } from '../../../../packages/shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import type { JsonComparisonObject } from '../../../../packages/shared-test/json-compare/compare-json-values.ts';
import { isSameIdentitySet } from '../../../../packages/shared-test/rallar-bb-test/browser/diagnostic-recording/routine-diagnostic-values.ts';
import { decodeObservation } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import type { EnduranceObservation } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/endurance/compute-convergence.ts';
import { mixedRtcRoomScope } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { isSameGroupLayoutIdentity } from '../../../../packages/shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '../../../../packages/shared/api/group-types.ts';

interface PageLifecycle {
    events: { kind: string; elapsedMs: number; visible: boolean; focused: boolean; }[];
    dropped: number;
}

export function createEnduranceCounters() {
    return {
        signaling: 0,
        clockFailures: 0,
        disconnects: 0,
        peersCreated: 0,
        peersEstablished: 0,
        peersDeleted: 0,
        lanesOpened: 0,
        lanesClosed: 0,
        offersStarted: 0,
        answersStarted: 0,
        candidatesStarted: 0,
        signalCommits: 0,
        signalAdmissions: 0,
        signalReturns: 0
    };
}

interface ObserverSettings {
    readonly room: GroupRef;
    readonly counters: ReturnType<typeof createEnduranceCounters>;
}

interface EnduranceDocument {
    lifecycle: PageLifecycle;
    counters: ObserverSettings['counters'];
    receipts: Map<number, string[]>;
    sessionId: string | undefined;
    overflow: boolean;
    latestIce: { sample: JsonComparisonObject; atMs: number; } | undefined;
    matchesRoom(roomRef: BlackBoxRallarEvent['roomRef']): boolean;
    matchesChannel(
        event: Pick<BlackBoxRallarEvent, 'roomRef' | 'roomId' | 'transport' | 'connection' | 'laneId'>
    ): boolean;
}

declare global {
    interface Window {
        mixedRtcEndurance: EnduranceDocument;
    }
}

// Playwright serializes this function into each new document before the SPA installs its event bridge.
function installObserver({ room, counters }: ObserverSettings): void {
    const state: EnduranceDocument = {
        lifecycle: { events: [], dropped: 0 },
        counters,
        receipts: new Map(),
        sessionId: undefined,
        overflow: false,
        latestIce: undefined,
        matchesRoom(ref) {
            return ref?.groupId === room.groupId && ref.applicationId === room.applicationId &&
                ref.workspaceId === room.workspaceId;
        },
        matchesChannel(event) {
            return event.connection === 'absenceRtc' && event.transport === 'realtime' && event.laneId === 'realtime' &&
                event.roomId === room.groupId && state.matchesRoom(event.roomRef);
        }
    };
    window.mixedRtcEndurance = state;
    const observer = {
        record(event: Event): void {
            const { events } = state.lifecycle;
            if (events.length === 64) {
                events.shift();
                state.lifecycle.dropped++;
            }
            events.push({
                kind: event.type,
                elapsedMs: Math.round(performance.now()),
                visible: document.visibilityState === 'visible',
                focused: document.hasFocus()
            });
        },
        // The page owns one connection. Signal and ALM producers do not attach a room reference.
        diagnostics(event: BlackBoxRallarEvent): void {
            const { data, topic } = event;
            if (
                (event.roomRef && !state.matchesRoom(event.roomRef)) ||
                (event.roomId !== undefined && event.roomId !== room.groupId) ||
                (event.connection !== undefined && event.connection !== 'absenceRtc')
            ) {
                return;
            }
            if (topic === 'rallar.browser.server_clock.renewal_failed') {
                counters.clockFailures++;
            }
            if (!data || typeof data !== 'object' || !('kind' in data)) {
                return;
            }
            if (topic === 'rallar.browser.ws.lifecycle' && data.kind === 'disconnected') {
                counters.disconnects++;
            }
            if (
                topic === 'rallar.browser.rtc.lifecycle' && state.matchesRoom(event.roomRef) &&
                event.connection === 'absenceRtc' && event.transport === 'realtime'
            ) {
                if (data.kind === 'peer-created') {
                    counters.peersCreated++;
                }
                if (data.kind === 'peer-established') {
                    counters.peersEstablished++;
                }
                if (data.kind === 'peer-deleted') {
                    counters.peersDeleted++;
                }
                if ('laneId' in data && data.laneId === 'realtime') {
                    if (data.kind === 'lane-open') {
                        counters.lanesOpened++;
                    }
                    if (data.kind === 'lane-close') {
                        counters.lanesClosed++;
                    }
                }
            }
            if (topic === 'rallar.browser.rtc.signaling_diagnostics') {
                counters.signaling++;
                if (
                    data.kind === 'native-signal-decision' && 'disposition' in data &&
                    data.disposition === 'application-started' && 'signalType' in data
                ) {
                    if (data.signalType === 'Offer') {
                        counters.offersStarted++;
                    }
                    if (data.signalType === 'Answer') {
                        counters.answersStarted++;
                    }
                    if (data.signalType === 'IceCandidate') {
                        counters.candidatesStarted++;
                    }
                }
            }
            if (!('typeId' in data) || data.typeId !== 'rtc-signaling') {
                return;
            }
            if (
                topic === 'rallar.browser.alm.outbound_diagnostics' && data.kind === 'commit-phases' &&
                'origin' in data && data.origin === 'send' && 'commitOutcome' in data &&
                data.commitOutcome === 'committed'
            ) {
                counters.signalCommits++;
            }
            if (topic === 'rallar.browser.alm.inbound_diagnostics' && 'outcome' in data) {
                if (
                    data.kind === 'admission-outcome' && data.outcome === 'committed' && 'reason' in data &&
                    data.reason === 'admitted'
                ) {
                    counters.signalAdmissions++;
                }
                if (data.kind === 'consumer-invocation' && data.outcome === 'returned') {
                    counters.signalReturns++;
                }
            }
        },
        receive(event: BlackBoxRallarEvent): void {
            if (event.kind === 'diagnostic') {
                observer.diagnostics(event);
                return;
            }
            const { data, remotePeerId } = event;
            if (
                !data || typeof data !== 'object' || event.kind !== 'message' ||
                event.topic !== 'rallar.browser.realtime.message' ||
                !state.matchesChannel(event) ||
                !state.sessionId || event.peerId !== state.sessionId || !remotePeerId ||
                !('topic' in data) || data.topic !== 'mixed-rtc.endurance' || !('runId' in data) ||
                data.runId !== room.groupId ||
                !('sender' in data) || data.sender !== remotePeerId || !('round' in data) ||
                typeof data.round !== 'number' || !Number.isSafeInteger(data.round)
            ) {
                return;
            }
            const receipts = state.receipts.get(data.round) ?? [];
            if (receipts.length >= 200) {
                state.overflow = true;
                return;
            }
            receipts.push(remotePeerId);
            state.receipts.set(data.round, receipts);
            if (state.receipts.size > 2) {
                state.receipts.delete(Math.min(...state.receipts.keys()));
            }
        }
    };
    observer.record(new Event('installed'));
    for (const kind of ['visibilitychange', 'freeze', 'resume']) {
        document.addEventListener(kind, observer.record);
    }
    for (const kind of ['pagehide', 'pageshow', 'focus', 'blur']) {
        window.addEventListener(kind, observer.record);
    }
    let bridge = window.__blackBoxRallarEmit;
    Object.defineProperty(window, '__blackBoxRallarEmit', {
        configurable: true,
        get() {
            return bridge;
        },
        set(next: Window['__blackBoxRallarEmit']) {
            bridge = next && ((event: BlackBoxRallarEvent) => {
                observer.receive(event);
                return next(event);
            });
        }
    });
}

interface BrowserDocument {
    addInitScript(fn: (settings: ObserverSettings) => void, settings: ObserverSettings): Promise<Disposable | void>;
    evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
}

export class EndurancePage {
    readonly agentId: string;
    private readonly page: BrowserDocument;
    private readonly room: GroupRef;

    constructor(page: BrowserDocument, runId: string, agentId: string) {
        this.page = page;
        this.agentId = agentId;
        this.room = { ...mixedRtcRoomScope, groupId: runId };
    }

    async install(): Promise<void> {
        await this.page.addInitScript(installObserver, { room: this.room, counters: createEnduranceCounters() });
    }

    async read() {
        const { agentId, room } = this;
        const { observation, lifecycle, counters, sample } = await this.page.evaluate(async (agentId) => {
            const runtime = window.__blackBoxRallar;
            const state = window.mixedRtcEndurance;
            const { lifecycle, counters } = state;
            let observation: EnduranceObservation | undefined;
            const health = await runtime?.health().catch(() => undefined);
            const sessionId = health?.session?.sessionId;
            if (sessionId && runtime && health?.connection === 'absenceRtc' && health.transport === 'realtime') {
                const status = await runtime.waitForRoom({ connect: false, timeoutMs: 1, minReadyPeers: 1 }).catch(() =>
                    undefined
                );
                if (status && state.matchesRoom(status.roomRef) && status.rtc.laneId === 'realtime') {
                    const { rtc } = status;
                    if (state.sessionId !== sessionId) {
                        state.receipts.clear();
                    }
                    state.sessionId = sessionId;
                    const { desiredPeerIds, readyPeerIds, acceptedLayoutIdentity } = rtc;
                    observation = {
                        agentId,
                        sessionId,
                        visible: document.visibilityState === 'visible',
                        connected: health.connected,
                        state: rtc.state,
                        desiredPeerIds,
                        readyPeerIds,
                        acceptedLayoutIdentity
                    };
                }
            }
            if (!observation?.connected) {
                state.latestIce = undefined;
            }
            const latest = state.latestIce;
            // Five missed 200ms polls make the last selected route historical.
            const sample = latest && performance.now() - latest.atMs < 1000 ? latest.sample : undefined;
            return { observation, lifecycle, counters, sample };
        }, agentId);
        const [selected] = sample
            ? decodeObservation(room.groupId, { ...sample, runId: room.groupId, agentId }, {
                github: [agentId],
                cloudflare: []
            })
            : [];
        return {
            observation,
            lifecycle,
            counters: { ...counters, route: selected?.route ?? 'unknown', iceRttMs: selected?.iceRttMs }
        };
    }

    async send(round: number, observed: EnduranceObservation): Promise<boolean> {
        const sent = await this.page.evaluate(async ({ round, room, sender }) => {
            const runtime = window.__blackBoxRallar;
            if (!runtime || document.visibilityState !== 'visible' || window.mixedRtcEndurance.sessionId !== sender) {
                return;
            }
            const result = await runtime.send({
                roomId: room.groupId,
                roomRef: room,
                data: { topic: 'mixed-rtc.endurance', runId: room.groupId, round, sender }
            }, Date.now() + 3000);
            if (
                result.transport !== 'realtime' || !window.mixedRtcEndurance.matchesChannel(result) ||
                result.status !== 'sent' || result.selection.source !== 'room-ready' || result.results.some((r) =>
                    r.result.status !== 'sent' || r.laneId !== result.laneId
                )
            ) {
                return;
            }
            return {
                selection: result.selection.room,
                peers: result.peerIds,
                sent: result.results.map((r) => r.peerId)
            };
        }, { round, room: this.room, sender: observed.sessionId });
        const selected = sent?.selection;
        return !!sent && selected?.state === 'open' && !!selected.acceptedLayoutIdentity &&
            !!observed.acceptedLayoutIdentity &&
            isSameGroupLayoutIdentity(selected.acceptedLayoutIdentity, observed.acceptedLayoutIdentity) &&
            isSameIdentitySet(observed.desiredPeerIds, selected.desiredPeerIds) &&
            [sent.peers, sent.sent, selected.readyPeerIds].every((ids) =>
                isSameIdentitySet(observed.readyPeerIds, ids)
            );
    }

    async receipts(round: number): Promise<readonly string[]> {
        return this.page.evaluate((round) => {
            const state = window.mixedRtcEndurance;
            if (state.overflow) {
                throw new Error('Endurance receipt evidence overflow');
            }
            return state.receipts.get(round) ?? [];
        }, round);
    }
}
