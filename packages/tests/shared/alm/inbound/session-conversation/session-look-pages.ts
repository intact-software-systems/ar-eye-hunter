import { expect, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALInboundDeliveryCompletion } from '@shared/alm/inbound/admission/al-inbound-delivery-progress.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundCommitBundle,
    ReadALInboundOrderingTrackInput
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import {
    ALWAYS_OWNED_AL_DURABLE_WORK,
    type ALDurableWorkOwnership
} from '@shared/alm/work/al-durable-work-ownership.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    readInboundTestWorkRows,
    runInboundWorkDueNow,
    yieldToStorage,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';

export const T0 = Date.UTC(2026, 11, 17, 12);
export const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];
/** How far one step moves the fake clock while a started engine runs by itself. */
export const ENGINE_STEP_MS = 20;
/** Turns of the event loop each step gives the store, more than one engine pass needs. */
/** Wall-clock time for one engine test: each 20 ms step gives the store its turns, slow on a loaded machine. */
export const ENGINE_TEST_TIMEOUT_MS = 30_000;
/** How late a started engine may run a look its lane reported: a few steps, far below the engine's 3 s idle ceiling. */
export const ENGINE_SLACK_MS = 200;
/** One round of a lane's list of its conversations where another tab may own the work too and tell it nothing. */
export const LIST_ROUND_MS = 3_000;

/** A tab that owns the session's work while another may too, as where the Locks API is missing: it lists every round. */
export const OWNED_BESIDE_ANOTHER_TAB: ALDurableWorkOwnership = { ...ALWAYS_OWNED_AL_DURABLE_WORK, ownsAlone: () => false };

/** One gap request this page sent: when, and its number. */
export interface SentAsk {
    readonly atMs: number;
    readonly number: number | undefined;
}

export interface PageInput {
    readonly name: string;
    readonly storage: InboundTestStorage;
    readonly dbName?: string;
    readonly stores?: CreateInboundTestRuntimeInput['stores'];
    /** Absent, the page has no memory pair: every copy takes `stores`. */
    readonly volatileStores?: CreateInboundTestRuntimeInput['volatileStores'];
    readonly random?: () => number;
    readonly canDispatchMessage?: (msg: ALMessage) => boolean;
    readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
    readonly gateDispatch?: (msg: ALMessage) => Promise<void>;
    readonly durableWorkOwnership?: CreateInboundTestRuntimeInput['durableWorkOwnership'];
    readonly plan?: CreateInboundTestRuntimeInput['plan'];
    readonly verifyPublicationProof?: CreateInboundTestRuntimeInput['verifyPublicationProof'];
}

export function createPage(input: PageInput): InboundTestRuntime {
    return createInboundTestRuntime({
        stores: input.stores ?? createInboundTestStores({
            namespace: 'look',
            storage: input.storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: input.dbName
        }),
        volatileStores: input.volatileStores,
        carrier: 'ws',
        effectWorkerId: input.name,
        random: input.random ?? (() => 0),
        canDispatchMessage: input.canDispatchMessage,
        onResyncRequired: input.onResyncRequired,
        gateDispatch: input.gateDispatch,
        durableWorkOwnership: input.durableWorkOwnership,
        plan: input.plan,
        verifyPublicationProof: input.verifyPublicationProof
    });
}

/** A page whose work engine runs by itself, stopped when the test finishes. */
export async function startPage(input: PageInput): Promise<InboundTestRuntime> {
    const page = createPage(input);
    page.queueEngine.start();
    onTestFinished(async () => {
        await page.queueEngine.stop();
    });
    await page.runtime.ready();
    return page;
}

/** `orderingKey`'s 1 is delivered; its 3, whose record names 2 as its prior, is held behind the gap at 2. */
export async function admitFirstAndThird(
    page: InboundTestRuntime,
    durability?: 'local-inbox',
    orderingKey = 'chat'
): Promise<void> {
    await page.runtime.admitIncomingMessage(session({ orderingKey, seq: 1, priorSeq: 0, durability }), INBOUND_TEST_SOURCE);
    await page.runtime.admitIncomingMessage(session({ orderingKey, seq: 3, priorSeq: 2, durability }), INBOUND_TEST_SOURCE);
}

export interface EngineRun {
    readonly asks: readonly SentAsk[];
    readonly deliveredAtMs: number;
    readonly timerRows: number;
}

/** Moves the fake clock in small steps while the started engine runs alone, until 3 is delivered or `untilMs`. */
export async function runEngineUntilDelivered(page: InboundTestRuntime, untilMs: number): Promise<EngineRun> {
    const asks: SentAsk[] = [...toNewGapNacks(page, 0, 0)];
    let timerRows = 0;
    while (!deliveredSeqs(page).includes(3) && Date.now() - T0 <= untilMs) {
        await advanceEngineStep();
        asks.push(...toNewGapNacks(page, asks.length, Date.now() - T0));
        timerRows = Math.max(timerRows, await countTimerRows(page));
    }
    return { asks, deliveredAtMs: Date.now() - T0, timerRows };
}

/** Moves the fake clock in small steps to `untilMs` after `T0` while started engines run alone; `onStep` after each. */
export async function advanceEngineTo(untilMs: number, onStep?: (atMs: number) => Promise<void> | void): Promise<void> {
    while (Date.now() - T0 < untilMs) {
        await advanceEngineStep();
        await onStep?.(Date.now() - T0);
    }
}

async function advanceEngineStep(): Promise<void> {
    await vi.advanceTimersByTimeAsync(ENGINE_STEP_MS);
    await yieldToStorage();
}

export function expectAtOrSoonAfter(atMs: number | undefined, dueAtMs: number): void {
    expect(atMs).toBeGreaterThanOrEqual(dueAtMs);
    expect(atMs).toBeLessThanOrEqual(dueAtMs + ENGINE_SLACK_MS);
}

/** The gap NACKs this page sent after the first `known`, each stamped `atMs`. */
export function toNewGapNacks(page: InboundTestRuntime, known: number, atMs: number): readonly SentAsk[] {
    return page.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control?.type === 'nack' && control.payload.reason === 'gap'
            ? [{ atMs, number: control.payload.gapRequestNumber }]
            : [];
    }).slice(known);
}

/** The gap NACKs this page sent about `orderingKey`'s conversation, by their numbers. */
export function toGapNackNumbers(page: InboundTestRuntime, orderingKey: string): readonly (number | undefined)[] {
    return page.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control?.type === 'nack' && control.payload.reason === 'gap' &&
                control.payload.msgId.startsWith(`${orderingKey}-`)
            ? [control.payload.gapRequestNumber]
            : [];
    });
}

export function deliveredSeqs(page: InboundTestRuntime, orderingKey = 'chat'): readonly number[] {
    return page.deliveredMessages.flatMap((msg) => msg.ordering?.seq === undefined || msg.ordering.orderingKey !== orderingKey ? [] : [msg.ordering.seq]);
}

export async function countTimerRows(page: InboundTestRuntime): Promise<number> {
    return (await readInboundTestWorkRows(page.stores)).filter((row) => row.payload.kind === 'renew-gap').length;
}

/** The members of the inbound store a test replaces; each override is handed the store's own member, bound. */
export interface AdmissionStoreOverrides {
    readonly readOrderingTrack?: (
        read: ALInboundAdmissionStore['readOrderingTrack'],
        input: ReadALInboundOrderingTrackInput
    ) => ReturnType<ALInboundAdmissionStore['readOrderingTrack']>;
    readonly listConversations?: (
        list: ALInboundAdmissionStore['listConversations'],
        nowMs: number
    ) => ReturnType<ALInboundAdmissionStore['listConversations']>;
    readonly commitConversationStep?: (
        commit: ALInboundAdmissionStore['commitConversationStep'],
        step: ALInboundCommitBundle
    ) => ReturnType<ALInboundAdmissionStore['commitConversationStep']>;
    readonly commitDeliveryCompletion?: (
        commit: ALInboundAdmissionStore['commitDeliveryCompletion'],
        completion: ALInboundDeliveryCompletion
    ) => ReturnType<ALInboundAdmissionStore['commitDeliveryCompletion']>;
    readonly commitBundle?: (
        commit: ALInboundAdmissionStore['commitBundle'],
        bundle: ALInboundCommitBundle
    ) => ReturnType<ALInboundAdmissionStore['commitBundle']>;
    readonly writeBrokenConversation?: (
        write: ALInboundAdmissionStore['writeBrokenConversation'],
        trackKey: string,
        nowMs: number
    ) => ReturnType<ALInboundAdmissionStore['writeBrokenConversation']>;
}

/** Stores whose inbound store answers through `overrides` where given, and as itself everywhere else. */
export function overrideAdmissionStore(
    stores: ALInboundRuntimeStores,
    overrides: AdmissionStoreOverrides
): ALInboundRuntimeStores {
    const store = stores.admissionStore;
    const { readOrderingTrack, listConversations, commitConversationStep, commitDeliveryCompletion, commitBundle, writeBrokenConversation } = overrides;
    const admissionStore = new Proxy(store, {
        get(target, key) {
            if (key === 'readOrderingTrack' && readOrderingTrack !== undefined) {
                return (input: ReadALInboundOrderingTrackInput) => readOrderingTrack(target.readOrderingTrack.bind(target), input);
            }
            if (key === 'listConversations' && listConversations !== undefined) {
                return (nowMs: number) => listConversations(target.listConversations.bind(target), nowMs);
            }
            if (key === 'commitConversationStep' && commitConversationStep !== undefined) {
                return (step: ALInboundCommitBundle) => commitConversationStep(target.commitConversationStep.bind(target), step);
            }
            if (key === 'commitDeliveryCompletion' && commitDeliveryCompletion !== undefined) {
                return (completion: ALInboundDeliveryCompletion) => commitDeliveryCompletion(target.commitDeliveryCompletion.bind(target), completion);
            }
            if (key === 'commitBundle' && commitBundle !== undefined) {
                return (bundle: ALInboundCommitBundle) => commitBundle(target.commitBundle.bind(target), bundle);
            }
            if (key === 'writeBrokenConversation' && writeBrokenConversation !== undefined) {
                return (trackKey: string, nowMs: number) => writeBrokenConversation(target.writeBrokenConversation.bind(target), trackKey, nowMs);
            }
            const member = Reflect.get(target, key, target);
            return typeof member === 'function' ? member.bind(target) : member;
        }
    });
    return { ...stores, admissionStore };
}
