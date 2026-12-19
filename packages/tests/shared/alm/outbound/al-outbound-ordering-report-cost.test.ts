import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import type { ALOutboundCommitBundle } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import '../../../setup-browser-indexeddb.ts';
import {
    createOutboundTestRuntimeFor,
    createServerOrderingReport,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner
} from '../outbound-runtime-test-fixture.ts';

/**
 * Cost evidence for the WS leg's ordering reports, not a gate (ruling 15 of the fallback-continuity plan): ordered
 * WS-leg room sends offered on several tracks at a fixed pace, each send's report admitted 20 ms after its own
 * admission, and the commits counted by kind and outcome. Run it with `npm run perf:alm:ordering-report-cost`, three
 * times per variant on a quiet machine, and compare only runs of one machine; a latency figure in a lane is noise.
 */
const MEASUREMENT = process.env.RALLAR_ORDERING_REPORT_COST_MEASUREMENT === '1';
const REPORTS = process.env.ORDERING_REPORT_COST_REPORTS !== 'off';
const BACKEND = process.env.ORDERING_REPORT_COST_BACKEND ?? 'indexeddb';
const TRACKS = Number(process.env.ORDERING_REPORT_COST_TRACKS ?? 4);
const PER_TRACK = Number(process.env.ORDERING_REPORT_COST_PER_TRACK ?? 25);
/** 20 ms between offers is 50 ordered sends a second. */
const OFFER_EVERY_MS = Number(process.env.ORDERING_REPORT_COST_OFFER_EVERY_MS ?? 20);
const REPORT_DELAY_MS = 20;
const SESSION_ID = 'a';
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const AUDIENCE = Array.from({ length: 14 }, (_, index) => `peer-${index}`);

describe.skipIf(!MEASUREMENT)('the cost of the WS leg\'s ordering reports to ordered room sends', () => {
    it('admits every send and every report, and prints the admission latency and the commit outcomes', async () => {
        const stores = createSharedHeadCarrierStores(SESSION_ID, createBackend());
        const commits = countCommits(stores.ws.admissionStore);
        const ws = createOutboundTestRuntimeFor({
            stores: stores.ws,
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const latencies: number[] = [];
        const verdicts: Record<string, number> = {};
        const reportOutcomes: Record<string, number> = {};
        const reports: Promise<void>[] = [];
        const sends: Promise<void>[] = [];
        const startedAt = performance.now();
        for (let index = 0; index < PER_TRACK; index += 1) {
            for (let track = 0; track < TRACKS; track += 1) {
                const offeredAt = performance.now();
                sends.push(
                    ws.enqueueIfAbsent(createTrackBroadcast(track, index)).then((result) => {
                        latencies.push(performance.now() - offeredAt);
                        increment(verdicts, result.verdict.kind);
                        if (REPORTS && result.message.ordering?.reportAudience === true) {
                            reports.push(
                                sleep(REPORT_DELAY_MS).then(async () => {
                                    const report = createServerOrderingReport(result.message, AUDIENCE);
                                    increment(reportOutcomes, (await ws.acceptServerControl(report)).kind);
                                })
                            );
                        }
                    })
                );
                await sleep(OFFER_EVERY_MS);
            }
        }
        await Promise.all(sends);
        const sendsDoneMs = performance.now() - startedAt;
        await Promise.all(reports);
        process.stdout.write(
            'ORDERING_REPORT_COST ' + JSON.stringify({
                reports: REPORTS,
                backend: BACKEND,
                tracks: TRACKS,
                perTrack: PER_TRACK,
                offerEveryMs: OFFER_EVERY_MS,
                askedReports: reports.length,
                sendsDoneMs: Math.round(sendsDoneMs),
                allDoneMs: Math.round(performance.now() - startedAt),
                admissionMs: { p50: quantile(latencies, 0.5), p95: quantile(latencies, 0.95), max: quantile(latencies, 1) },
                verdicts,
                reportOutcomes,
                commits
            }) + '\n'
        );
        await ws.dispose();

        expect(verdicts).toEqual({ admitted: TRACKS * PER_TRACK });
        expect(reportOutcomes).toEqual(REPORTS ? { committed: reports.length } : {});
    }, 120_000);
});

/** Counts each commit as `send` or `report`, sender-fenced or not, by its outcome. */
function countCommits(
    store: { commitBundle: (bundle: ALOutboundCommitBundle<never>, ...rest: never[]) => Promise<string>; }
): Record<string, number> {
    const counts: Record<string, number> = {};
    const commit = store.commitBundle.bind(store);
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle, ...rest) => {
        const status = await commit(bundle, ...rest);
        const kind = bundle.mutations.some((mutation) => mutation.kind === 'set-sent-message') ? 'send' : 'report';
        increment(counts, `${kind}-${bundle.fencesSender ? 'fenced' : 'unfenced'}-${status}`);
        return status;
    });
    return counts;
}

function createBackend(): ALAdmissionWorkBackend {
    if (BACKEND === 'memory') {
        return new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    }
    return new IndexedDbAdmissionBackend({
        transactionTimings: undefined,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `ordering-report-cost-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
}

function createTrackBroadcast(track: number, index: number): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: newALRoute('room.chat', ROOM.groupId, `m-${track}-${index}`),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { index },
        options: { groupRef: ROOM, ttlMs: 30_000, ack: 'none', ordering: { orderingKey: `track-${track}` } }
    });
}

function increment(counts: Record<string, number>, key: string): void {
    counts[key] = (counts[key] ?? 0) + 1;
}

function quantile(values: readonly number[], q: number): number {
    const sorted = values.toSorted((left, right) => left - right);
    return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! * 10) / 10;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}
