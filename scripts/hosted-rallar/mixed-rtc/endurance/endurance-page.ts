import type { Disposable } from 'playwright';

import { isSameIdentitySet } from '../../../../packages/shared-test/rallar-bb-test/browser/diagnostic-recording/routine-diagnostic-values.ts';
import { decodeObservation } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import type { EnduranceObservation } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/endurance/compute-convergence.ts';
import { mixedRtcRoomScope } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { isSameGroupLayoutIdentity } from '../../../../packages/shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '../../../../packages/shared/api/group-types.ts';

import {
    createEnduranceCounters,
    installEnduranceObserver,
    type ObserverSettings
} from './install-endurance-observer.ts';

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
        await this.page.addInitScript(installEnduranceObserver, {
            room: this.room,
            counters: createEnduranceCounters()
        });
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
