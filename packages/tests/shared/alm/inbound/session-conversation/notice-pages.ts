import { afterEach, beforeEach, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import { readInboundTestWorkDueLaterAtMs } from '../../../wait-for-al-inbound-work.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session, type SessionCopy } from '../session-copies.ts';
import { toToldSkipListener, type ToldSkip } from '../told-skip-port.ts';
import { overrideAdmissionStore, T0, type AdmissionStoreOverrides } from './session-look-pages.ts';

/**
 * What the app heard, in order: a delivery by its sequence, a notice by its reason and range, or a resynchronization the
 * page asked of its sender, or the end of a handler a case holds.
 */
export type Heard = number | `${ToldSkip['reason']} ${number}-${number}` | 'resync' | `handled ${number}`;

export interface NoticePage {
    readonly page: InboundTestRuntime;
    readonly heard: Heard[];
    listening: boolean;
}

/**
 * The case that owns the faked clock, and the case each page was opened in. Vitest does not stop a case past its time
 * limit, so such a case's next clock step throws instead of moving the clock of the case after it.
 */
const clockOwner = { case: 0 };
const pageCases = new WeakMap<InboundTestRuntime, number>();

/**
 * Fakes the clock of each case of the file that calls it, from `T0`, and its timers, so the work loop renews a claim
 * the app holds at half the lease as in a live tab.
 */
export function useNoticePageClock(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.setSystemTime(T0);
    });
    afterEach(() => {
        clockOwner.case += 1;
        vi.useRealTimers();
    });
}

/**
 * Moves the clock forward to `atMs` after `T0` for the case that opened `page`, while that case runs, running each timer
 * that falls due on the way, as the renewal of a held claim. The clock never moves back.
 */
export function setPageTime(page: InboundTestRuntime, atMs: number): void {
    if (pageCases.get(page) !== clockOwner.case) {
        throw new Error('The case that opened this page ended; its clock no longer moves');
    }
    const nowMs = Date.now() - T0;
    if (atMs < nowMs) {
        throw new Error(`The clock stands at ${nowMs} ms; it cannot move back to ${atMs} ms`);
    }
    vi.advanceTimersByTime(atMs - nowMs);
}

export interface NoticePageInput {
    readonly overrides?: AdmissionStoreOverrides;
    /** Absent, every copy is planned as the policy plans it. */
    readonly plan?: CreateInboundTestRuntimeInput['plan'];
    /** Absent keeps the default retention. */
    readonly retention?: ALRuntimeStoreRetentionConfig;
    /** Absent keeps the fixture's. */
    readonly orderingTrackTtlMs?: number;
    /** Absent keeps every track, as the WS server's stores do. */
    readonly maxOrderingTracks?: number;
    /** Absent opens a durable store. */
    readonly storeDurability?: 'volatile';
    /**
     * Absent, the app takes every copy it is handed; called once the copy is heard, with what the app heard, so a throw
     * fails the delivery.
     */
    readonly receive?: (msg: ALMessage, heard: Heard[]) => Promise<void>;
    readonly verifyPublicationProof?: CreateInboundTestRuntimeInput['verifyPublicationProof'];
    /** Absent opens a page on its own stores; else a second tab of this page, on its stores, its app hearing as it does. */
    readonly tabOf?: NoticePage;
    /** Absent, a tab of its own; else this tab connected again: its stores, its app and its record of what it handed. */
    readonly connectionOf?: NoticePage;
    /** Absent, the app's message listeners take each copy; `false`, a consumer that notes nothing it takes. */
    readonly handsToMessageListeners?: false;
    /** Absent, the app has a consumer for every copy while it listens; else only for the copies this accepts. */
    readonly consumes?: (msg: ALMessage) => boolean;
}

export function createNoticePage(name: string, storage: InboundTestStorage, input: NoticePageInput = {}): NoticePage {
    const sharing = input.tabOf ?? input.connectionOf;
    const heard: Heard[] = sharing?.heard ?? [];
    const state: { listening: boolean; } = { listening: true };
    const page = createInboundTestRuntime({
        stores: sharing?.page.stores ?? overrideAdmissionStore(
            createInboundTestStores({
                namespace: name,
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                dbName: `${name}-${crypto.randomUUID()}`,
                ...(input.retention === undefined ? {} : { retention: input.retention }),
                ...(input.orderingTrackTtlMs === undefined ? {} : { orderingTrackTtlMs: input.orderingTrackTtlMs }),
                ...(input.maxOrderingTracks === undefined ? {} : { maxOrderingTracks: input.maxOrderingTracks }),
                ...(input.storeDurability === undefined ? {} : { durability: input.storeDurability })
            }),
            input.overrides ?? {}
        ),
        ...(input.plan === undefined ? {} : { plan: input.plan }),
        ...(input.verifyPublicationProof === undefined ? {} : { verifyPublicationProof: input.verifyPublicationProof }),
        ...(input.connectionOf === undefined ? {} : { appHandOvers: input.connectionOf.page.appHandOvers }),
        ...(input.handsToMessageListeners === undefined ? {} : { handsToMessageListeners: input.handsToMessageListeners }),
        carrier: 'ws',
        effectWorkerId: name,
        random: () => 0,
        canDispatchMessage: (msg: ALMessage) => state.listening && (input.consumes?.(msg) ?? true),
        gateDispatch: async (msg: ALMessage) => {
            heard.push(msg.ordering!.seq!);
            await input.receive?.(msg, heard);
        },
        onResyncRequired: () => {
            heard.push('resync');
        },
        ...toToldSkipListener((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        })
    });
    pageCases.set(page, clockOwner.case);
    return {
        page,
        heard,
        get listening() {
            return state.listening;
        },
        set listening(listening: boolean) {
            state.listening = listening;
        }
    };
}

export async function admit(page: InboundTestRuntime, copy: Omit<SessionCopy, 'orderingKey'>): Promise<void> {
    await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', ...copy }), INBOUND_TEST_SOURCE);
}

export async function admitInOrder(page: InboundTestRuntime, fromSeq: number, throughSeq: number): Promise<void> {
    for (let seq = fromSeq; seq <= throughSeq; seq += 1) {
        await admit(page, { seq, priorSeq: seq - 1 });
    }
}

/** Moves the clock to `atMs` after `T0` in steps of `stepMs`, a quarter second unless named, running the due work at each. */
export async function runUntil(page: InboundTestRuntime, atMs: number, stepMs = 250): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += stepMs) {
        setPageTime(page, nowMs);
        await runInboundWorkDueNow(page);
    }
}

/**
 * As `runUntil`, with no timer running on the way: as after a tab died, whose timers, the renewal of its claims
 * among them, never run again. It stops every page's timers; the pages it runs need none.
 */
export async function runUntilTimersStopped(page: InboundTestRuntime, atMs: number, stepMs = 250): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += stepMs) {
        if (pageCases.get(page) !== clockOwner.case) {
            throw new Error('The case that opened this page ended; its clock no longer moves');
        }
        vi.setSystemTime(T0 + nowMs);
        await runInboundWorkDueNow(page);
    }
}

/**
 * Runs the page's work until `atMs` after `T0`, moving the clock straight to each time a row comes due, or a quarter
 * second while a claimed row runs on, until nothing comes due by then for two seconds or `isDone` holds: a delivery's
 * retries wait up to 30 s each, and nothing else happens between them.
 */
export async function runEachDue(page: InboundTestRuntime, atMs: number, isDone: () => boolean = () => false): Promise<void> {
    let idleMs = 0;
    while (!isDone() && Date.now() - T0 <= atMs && idleMs < 2_000) {
        await runInboundWorkDueNow(page);
        const dueAtMs = await readInboundTestWorkDueLaterAtMs(page.stores.workQueue);
        idleMs = dueAtMs === undefined ? idleMs + 250 : 0;
        setPageTime(page, (dueAtMs ?? Date.now() + 250) - T0);
    }
}
