import type { BlackBoxRallarEvent } from '../../../../packages/shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import type { JsonComparisonObject } from '../../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { GroupRef } from '../../../../packages/shared/api/group-types.ts';

interface PageLifecycle {
    events: { kind: string; elapsedMs: number; visible: boolean; focused: boolean; }[];
    dropped: number;
}

interface EnduranceCounters {
    signaling: number;
    clockFailures: number;
    disconnects: number;
    peersCreated: number;
    peersEstablished: number;
    peersDeleted: number;
    lanesOpened: number;
    lanesClosed: number;
    offersStarted: number;
    answersStarted: number;
    candidatesStarted: number;
    signalCommits: number;
    signalAdmissions: number;
    signalReturns: number;
}
export function createEnduranceCounters(): EnduranceCounters {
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

export interface ObserverSettings {
    readonly room: GroupRef;
    readonly counters: EnduranceCounters;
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
export function installEnduranceObserver({ room, counters }: ObserverSettings): void {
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
    // Match the one milestone per stage that the aggregate counts. Non-selected fields stay in the page.
    const signals = 'rallar.browser.rtc.signaling_diagnostics';
    const rtc = 'rallar.browser.rtc.lifecycle';
    const inbound = 'rallar.browser.alm.inbound_diagnostics';
    const started = { kind: 'native-signal-decision', disposition: 'application-started' };
    const rules: readonly [keyof EnduranceCounters, string, Record<string, string>][] = [
        ['peersCreated', rtc, { kind: 'peer-created' }],
        ['peersEstablished', rtc, { kind: 'peer-established' }],
        ['peersDeleted', rtc, { kind: 'peer-deleted' }],
        ['lanesOpened', rtc, { kind: 'lane-open', laneId: 'realtime' }],
        ['lanesClosed', rtc, { kind: 'lane-close', laneId: 'realtime' }],
        ['disconnects', 'rallar.browser.ws.lifecycle', { kind: 'disconnected' }],
        ['offersStarted', signals, { ...started, signalType: 'Offer' }],
        ['answersStarted', signals, { ...started, signalType: 'Answer' }],
        ['candidatesStarted', signals, { ...started, signalType: 'IceCandidate' }],
        ['signalCommits', 'rallar.browser.alm.outbound_diagnostics', {
            typeId: 'rtc-signaling',
            kind: 'commit-phases',
            origin: 'send',
            commitOutcome: 'committed'
        }],
        ['signalAdmissions', inbound, {
            typeId: 'rtc-signaling',
            kind: 'admission-outcome',
            outcome: 'committed',
            reason: 'admitted'
        }],
        ['signalReturns', inbound, { typeId: 'rtc-signaling', kind: 'consumer-invocation', outcome: 'returned' }]
    ];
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
            if (
                topic === rtc && (!event.roomRef || event.connection !== 'absenceRtc' || event.transport !== 'realtime')
            ) {
                return;
            }
            if (topic === signals) {
                counters.signaling++;
            }
            for (const [counter, source, fields] of rules) {
                if (
                    topic === source &&
                    Object.entries(fields).every(([field, value]) => Reflect.get(data, field) === value)
                ) {
                    counters[counter]++;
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
