import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey, type ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { AL_SESSION_LOOK_RETRY_MS } from '@shared/alm/inbound/session-conversation/al-session-look-memory.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';

import { readInboundTestDueLooks, readInboundTestWorkDueAtMs } from '../../wait-for-al-inbound-work.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    yieldToStorage,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';
import { session } from './session-copies.ts';
import {
    checkGaps,
    createCaseState,
    createConversation,
    recordAdmitted,
    recordDelivered,
    recordToldSkip,
    type CaseState,
    type Conversation,
    type TrackWrite
} from './session-gap-rule-checks.ts';
import { createRandom, type SessionGapRuleCase, type StagedConversation, type Staging } from './session-gap-rule-staging.ts';
import { toToldSkipListener } from './told-skip-port.ts';

/**
 * The page a case runs: its lanes on their stores with the case's store faults and plans, how a copy is handed to it,
 * and how its lanes are run and its stored positions read.
 */

export const START_MS = Date.UTC(2026, 11, 16, 12);
export const REFUSED_KEY = 'chat-refused';
export const UNFINISHED_KEY = 'chat-unfinished';
export const HELD_KEY = 'chat-held';
const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: 'sender' };

/** One lane of a page: its carrier, which page and store it belongs to, and the draw that sets its stretch. */
export interface Lane {
    readonly carrier: 'ws' | 'rtc';
    readonly page: 0 | 1;
    readonly stretchDraw: number;
    /** Which page life it delivers for; a reload starts a new one. */
    pageLife: number;
    fixture: InboundTestRuntime | undefined;
}

/** A copy the app's handler holds: its sequence, and how to return it while the handler holds it. */
export interface HeldCopy {
    readonly seq: number;
    end: (() => void) | undefined;
}

export interface CaseRun {
    readonly input: SessionGapRuleCase;
    readonly staging: Staging;
    readonly state: CaseState;
    readonly lanes: readonly Lane[];
    /** The stores of each page; the same for both but where two pages keep a database each. */
    stores: readonly [ALInboundRuntimeStores, ALInboundRuntimeStores];
    /** The conversations the sender sends its schedule in: one, or two under `two-conversations`. */
    readonly sent: readonly Conversation[];
    /** Messages the page refuses at their delivery, from once they were admitted. */
    readonly fenced: Set<string>;
    /** The messages the app's handler takes and then refuses for good, under `delivery-ends`. */
    readonly unfinished: Set<string>;
    /** The messages the app's handler holds until the stage returns them, under `held-past-lifetime`. */
    readonly held: Map<string, HeldCopy>;
    /** The copies handed to the page that no commit has stored yet, by message: each arrives when one does. */
    readonly handed: Map<string, HandedCopy>;
    readonly laneDraw: () => number;
    readonly commitDraw: () => number;
    pageLives: number;
    /** Under `closed-while-telling`: armed, then the page closing, its store failing, from its first notice; done. */
    closeWhileTelling: 'armed' | { readonly page: 0 | 1; } | 'done';
}

export function createCaseRun(input: SessionGapRuleCase, staging: Staging): CaseRun {
    const state = createCaseState(START_MS);
    const sent = staging.conversations.map((staged) => createSentConversation(staged, staging));
    state.conversations.push(...sent);
    if (staging.stages.has('refused-at-delivery')) {
        state.conversations.push(createConversation(REFUSED_KEY, toTrackKey(REFUSED_KEY)));
    }
    if (staging.stages.has('delivery-ends')) {
        state.conversations.push(createConversation(UNFINISHED_KEY, toTrackKey(UNFINISHED_KEY)));
    }
    if (staging.stages.has('held-past-lifetime')) {
        state.conversations.push(createConversation(HELD_KEY, toTrackKey(HELD_KEY)));
    }
    const stores = toStores(input, staging, 0);
    const lanes: Lane[] = [{ carrier: 'ws', page: 0, stretchDraw: 0, pageLife: 0, fixture: undefined }];
    if (input.receivers !== 'one') {
        lanes.push({ carrier: 'rtc', page: input.receivers === 'pages' ? 1 : 0, stretchDraw: 0.999, pageLife: 0, fixture: undefined });
    }
    const run: CaseRun = {
        input,
        staging,
        state,
        lanes,
        stores: [stores, input.receivers === 'pages' ? toStores(input, staging, 0) : stores],
        sent,
        fenced: new Set(),
        unfinished: new Set(),
        held: new Map(),
        handed: new Map(),
        laneDraw: createRandom(input.seed + 31),
        commitDraw: createRandom(input.seed + 61),
        pageLives: 0,
        closeWhileTelling: staging.stages.has('closed-while-telling') ? 'armed' : 'done'
    };
    openPages(run, [0, 1]);
    return run;
}

function createSentConversation(staged: StagedConversation, staging: Staging): Conversation {
    const conversation = createConversation(staged.orderingKey, toTrackKey(staged.orderingKey));
    conversation.lastSeq = staging.lastSeq;
    conversation.ownLastSeq = staged.ownLastSeq;
    staged.forOthers.forEach((seq) => conversation.forOthers.add(seq));
    for (const arrival of staged.arrivals) {
        conversation.ttlMsBySeq.set(arrival.seq, arrival.ttlMs);
        if (arrival.replaceable) {
            conversation.replaceable.add(arrival.seq);
        }
        if (!arrival.repairs) {
            conversation.withoutRepair.add(arrival.seq);
        }
    }
    return conversation;
}

function toTrackKey(orderingKey: string): string {
    return toALOrderingTrackKey(session({ orderingKey, seq: 1, priorSeq: 0 }))!;
}

/** How long a page of `retention-ends` keeps a delivery. */
export const RETENTION_ENDS_MS = 1_000;

/** A store life's stores: the first, then fresh ones after each reload that keeps none. */
export function toStores(input: SessionGapRuleCase, staging: Staging, life: number): ALInboundRuntimeStores {
    const name = `gap-rule-${input.storage}-${input.receivers}-${input.seed}-${life}`;
    return createInboundTestStores({
        namespace: name,
        storage: input.storage,
        observer: createPassThroughIndexedDbOperationObserver(),
        dbName: name,
        orderingTrackTtlMs: staging.trackTtlMs,
        ...(staging.stages.has('retention-ends') ? { retention: { durableEffectTtlMs: RETENTION_ENDS_MS } } : {})
    });
}

/** Opens each lane of the pages named, as a new life of its page, its store working while it opens. */
export function openPages(run: CaseRun, pages: readonly (0 | 1)[]): void {
    const { storeFails } = run.state;
    run.state.storeFails = false;
    for (const page of pages) {
        run.pageLives += 1;
        for (const lane of run.lanes.filter((each) => each.page === page)) {
            lane.pageLife = run.pageLives;
            lane.fixture = createLane(run, lane);
        }
    }
    run.state.storeFails = storeFails;
}

export async function closePages(run: CaseRun, pages: readonly (0 | 1)[]): Promise<void> {
    await Promise.all(
        run.lanes.filter((lane) => pages.includes(lane.page)).map(async (lane) => await lane.fixture!.runtime.dispose())
    );
}

function createLane(run: CaseRun, lane: Lane): InboundTestRuntime {
    const { state } = run;
    return createInboundTestRuntime({
        carrier: lane.carrier,
        orderingObserver: 'addressed',
        stores: withStoreFaults(run, lane),
        random: () => lane.stretchDraw,
        effectWorkerId: `gap-rule-${run.input.storage}-${run.input.receivers}-${run.input.seed}-${lane.carrier}-${lane.pageLife}`,
        canDispatchMessage: () => state.listening,
        plan: (plan, msg) => toStagedPlan(run, plan, msg),
        gateDispatch: async (msg) => {
            const orderingKey = msg.ordering!.orderingKey!;
            const life = state.conversations[0]!.lives.length - 1;
            recordDelivered(state, { orderingKey, seq: msg.ordering!.seq!, page: lane.pageLife, life });
            if (orderingKey === 'chat-2') {
                state.fired.add('two-conversations');
            }
            await holdCopy(run, msg);
            if (run.unfinished.has(msg.id.msgId)) {
                state.conversations.find((each) => each.orderingKey === UNFINISHED_KEY)!.unfinishedAtDelivery.add(msg.ordering!.seq!);
                state.fired.add('delivery-ends');
                throw new NonRetryableException('The app cannot take this message');
            }
        },
        onResyncRequired: () => {
            state.resyncs += 1;
        },
        // The page closes as its app hears the first notice: its store fails, and its notices are lost, until it opens.
        ...toToldSkipListener((skip) => {
            if (run.closeWhileTelling === 'armed') {
                run.closeWhileTelling = { page: lane.page };
                state.fired.add('closed-while-telling');
            }
            if (typeof run.closeWhileTelling !== 'object' || run.closeWhileTelling.page !== lane.page) {
                recordToldSkip(skip, state, toTeller(lane));
            }
        })
    });
}

/** A tab of the page: a lane in one life of its page. */
function toTeller(lane: Lane): string {
    return `${lane.carrier}-${lane.page}-${lane.pageLife}`;
}

/**
 * A copy of the held conversation handed while one below it is with the handler is a fault; a copy the stage holds stays
 * with the handler until the stage returns it.
 */
async function holdCopy(run: CaseRun, msg: ALMessage): Promise<void> {
    if (msg.ordering!.orderingKey !== HELD_KEY) {
        return;
    }
    const seq = msg.ordering!.seq!;
    if ([...run.held.values()].some((each) => each.end !== undefined && each.seq < seq)) {
        run.state.faults.add('handed-past-held');
    }
    const held = run.held.get(msg.id.msgId);
    if (held === undefined) {
        return;
    }
    run.state.fired.add('held-past-lifetime');
    await new Promise<void>((resolve) => {
        held.end = () => {
            held.end = undefined;
            resolve();
        };
    });
}

/** The page refuses the sender's copies while not in sync with the room, and a fenced message at its delivery. */
function toStagedPlan(run: CaseRun, plan: ALMessageHandlingPlan, msg: ALMessage): ALMessageHandlingPlan {
    if (run.state.notInSync) {
        run.state.fired.add('away-sender');
        return { ...plan, dropReason: 'not yet in sync', dropReasonCode: 'not-yet-in-sync' };
    }
    if (!run.fenced.has(msg.id.msgId)) {
        return plan;
    }
    run.state.conversations.find((each) => each.orderingKey === REFUSED_KEY)!.refusedAtDelivery.add(msg.ordering!.seq!);
    run.state.fired.add('refused-at-delivery');
    return { ...plan, dropReason: 'membership-fenced: the sender has no session at this roster', dropReasonCode: 'membership-fenced' };
}

/**
 * Fails every call while the store fails or its page closes, as each call reaches the store; where the case stages
 * it, refuses three in ten calls of every commit method, each one the store has whose name starts with `commit`, as a
 * conflict. Records the progress each of the lane's conversation steps commits.
 */
function withStoreFaults(run: CaseRun, lane: Lane): ALInboundRuntimeStores {
    const { state } = run;
    const { page } = lane;
    const stores = run.stores[page];
    const refuses = run.staging.stages.has('refuses-commits');
    const admissionStore = new Proxy(stores.admissionStore, {
        get(target, property) {
            const member = target[property as keyof ALInboundAdmissionStore];
            if (typeof member !== 'function') {
                return member;
            }
            if (state.storeFails || isClosing(run, page)) {
                state.failedRuns += 1;
                throw new Error('The page store failed');
            }
            if (String(property).startsWith('commit')) {
                const commit = member as (...args: CommitArgs) => Promise<string>;
                return async (...args: CommitArgs) => {
                    const status = refuses && isRefused(run, args[0]) ? 'conflict' : await commit.apply(target, args);
                    if (property === 'commitDeliveryCompletion') {
                        recordDeliveryWrite(state, args[0], status);
                    }
                    if (property === 'commitConversationStep') {
                        recordLookCommit(state, args[0], status);
                        recordTrackWrite(state, toTeller(lane), { committed: args[0], status });
                    }
                    if (status === 'committed') {
                        recordStored(run, args[0]);
                    }
                    return status;
                };
            }
            return member.bind(target);
        }
    });
    return { ...stores, admissionStore };
}

/** A completion's write of a delivery, refused or committed (`Conversation.deliveryWrites`). */
function recordDeliveryWrite(state: CaseState, committed: CommitArgs[0], status: string): void {
    if (!('seq' in committed) || committed.dropped !== null || committed.undeliveredOwner !== null) {
        return;
    }
    const writes = state.conversations.find((each) => each.trackKey === committed.trackKey)?.deliveryWrites;
    if (writes !== undefined && writes.get(committed.seq) !== 'committed') {
        writes.set(committed.seq, status === 'committed' ? 'committed' : 'refused');
    }
}

/** A refused conversation step's commit, owed a retry by each conversation whose track one of its mutations writes. */
function recordLookCommit(state: CaseState, committed: CommitArgs[0], status: string): void {
    if (status === 'committed' || !('mutations' in committed)) {
        return;
    }
    const written = new Set(committed.mutations.flatMap((mutation) => 'trackKey' in mutation ? [mutation.trackKey] : []));
    const nowMs = Date.now();
    for (const { trackKey } of state.conversations.filter((conversation) => written.has(conversation.trackKey))) {
        state.lookRetries.set(trackKey, {
            fromMs: state.lookRetries.get(trackKey)?.fromMs ?? nowMs,
            untilMs: nowMs + AL_SESSION_LOOK_RETRY_MS
        });
    }
}

/** A tab's accepted conversation step write to a track: a telling claim, its renewal, or a notice's removal. */
function recordTrackWrite(
    state: CaseState,
    teller: string,
    step: Readonly<{ committed: CommitArgs[0]; status: string; }>
): void {
    if (step.status !== 'committed' || !('mutations' in step.committed)) {
        return;
    }
    const atMs = Date.now();
    const writes = step.committed.mutations.flatMap((mutation): TrackWrite[] => {
        switch (mutation.kind) {
            case 'set-delivery-progress':
                return [{ trackKey: mutation.trackKey, completedThrough: mutation.value.completedThrough, atMs }];
            case 'set-ordering':
                return [{ trackKey: mutation.trackKey, completedThrough: null, atMs }];
            default:
                return [];
        }
    });
    state.trackWrites.set(teller, [...(state.trackWrites.get(teller) ?? []), ...writes]);
}

/** A copy arrives when a commit first stores its slot: a refused or failed admission stored nothing. */
function recordStored(run: CaseRun, committed: CommitArgs[0]): void {
    if (!('mutations' in committed)) {
        return;
    }
    for (const mutation of committed.mutations) {
        const handed = mutation.kind === 'set-buffered' ? run.handed.get(mutation.snapshot.msg.id.msgId) : undefined;
        if (handed !== undefined) {
            run.handed.delete(handed.msg.id.msgId);
            recordAdmitted(handed.conversation, { seq: handed.msg.ordering!.seq!, foundThrough: handed.foundThrough });
        }
    }
}

function isClosing(run: CaseRun, page: 0 | 1): boolean {
    return typeof run.closeWhileTelling === 'object' && run.closeWhileTelling.page === page;
}

type CommitArgs = Parameters<ALInboundAdmissionStore[Extract<keyof ALInboundAdmissionStore, `commit${string}`>]>;

/** Whether a commit is refused; a delivery completion's sequence is then one its store does not know was delivered. */
function isRefused(run: CaseRun, committed: CommitArgs[0]): boolean {
    if (run.commitDraw() >= 0.3) {
        return false;
    }
    run.state.fired.add('refuses-commits');
    if ('seq' in committed) {
        run.state.conversations.find((each) => each.trackKey === committed.trackKey)?.refusedCompletions.push(committed.seq);
    }
    return true;
}

export interface HandedCopy {
    readonly lane: Lane;
    readonly conversation: Conversation;
    readonly msg: ALMessage;
    readonly foundThrough: number;
}

/** Hands a copy to a lane of the page; it arrives once a commit stores it (`recordStored`). */
export async function admitCopy(run: CaseRun, copy: HandedCopy): Promise<void> {
    run.handed.set(copy.msg.id.msgId, copy);
    const admission = copy.lane.fixture!.runtime.admitIncomingMessage(copy.msg, copy.lane.carrier === 'ws' ? INBOUND_TEST_SOURCE : RTC_SOURCE);
    await admission.catch((error: Error) => isClosing(run, copy.lane.page) ? undefined : Promise.reject(error));
}

/**
 * Runs every lane until, twice in a row, no row is claimed or due now and no conversation is due a look but as the
 * round before left it and no lane's receipt signature was pending, then reads the open gaps: the rule
 * `runInboundWorkDueNow` keeps for one lane. A batch a commit woke is not awaited by the run that woke it, so each
 * round gives the stores their turns before it reads; a look is no row, and one that left its record as it was is
 * blocked. While the app does not listen, every delivery is refused and comes due again at once, so two rounds show as
 * much as eighty. A page that closed while telling its app of a skip opens again first.
 */
export async function settleAndLook(run: CaseRun): Promise<void> {
    const rounds = run.state.listening ? 80 : 2;
    let quietRounds = 0;
    let dueLooks: string | undefined;
    for (let round = 0; round < rounds && quietRounds < 2; round += 1) {
        await Promise.all(run.lanes.map(async (lane) => {
            await lane.fixture!.queueEngine.runOnce();
            if (lane.fixture!.diagnostics.some(isUndecodableRecordLook)) {
                run.state.faults.add('record-undecodable');
            }
        }));
        await yieldToStorage();
        const signed = await settleReceiptSignatures(run.lanes);
        const looks = await readDueLooks(run);
        const quiet = !signed && !await isWorkDue(run.stores) && (looks === undefined || looks === dueLooks);
        quietRounds = quiet ? quietRounds + 1 : 0;
        dueLooks = looks;
    }
    if (typeof run.closeWhileTelling === 'object') {
        const { page } = run.closeWhileTelling;
        run.closeWhileTelling = 'done';
        await closePages(run, [page]);
        openPages(run, [page]);
    }
    await look(run);
}

/** Waits for every signature each lane started; true when any was pending, since the control it signs is written after it. */
async function settleReceiptSignatures(lanes: readonly Lane[]): Promise<boolean> {
    const settled = await Promise.all(lanes.map(async (lane) => await lane.fixture!.receiptSignatures.settle()));
    return settled.some((signed) => signed);
}

async function isWorkDue(stores: readonly ALInboundRuntimeStores[]): Promise<boolean> {
    for (const { workQueue } of new Set(stores)) {
        const dueAtMs = await readInboundTestWorkDueAtMs(workQueue);
        if (dueAtMs !== undefined && dueAtMs <= Date.now()) {
            return true;
        }
    }
    return false;
}

/** The conversations a lane of each page is due to look at now, by store, as their text. */
async function readDueLooks(run: CaseRun): Promise<string | undefined> {
    const looks = await Promise.all([0, 1].map((page) =>
        readInboundTestDueLooks(
            run.stores[page]!.admissionStore,
            run.lanes.filter((lane) => lane.page === page).map((lane) => lane.carrier)
        )
    ));
    return looks.every((due) => due === undefined) ? undefined : JSON.stringify(looks);
}

export async function look(run: CaseRun): Promise<void> {
    const positions = await Promise.all(
        run.state.conversations.map(async (conversation) => [conversation, await readPosition(run, conversation)] as const)
    );
    checkGaps(run.state, new Map(positions));
}

/** The position each conversation's store life reached, and how far it passed its sequences (`StoreLife`). */
export async function readFinalPositions(
    run: CaseRun,
    ending: 'case' | 'life',
    conversations: readonly Conversation[]
): Promise<void> {
    const store = run.stores[0].admissionStore;
    for (const conversation of conversations) {
        const position = (await readPosition(run, conversation))?.lastContiguousSeq;
        const completed = position === undefined || ending === 'case'
            ? undefined
            : (await store.readOrderedDelivery(conversation.trackKey, position + 1, 'addressed')).completedThrough;
        const life = conversation.lives.at(-1)!;
        life.position = position;
        life.passedThrough = completed === undefined ? position : Math.min(position!, completed);
    }
}

/** A conversation's stored position on the first page's store; one that does not decode is the fault, and unread. */
async function readPosition(run: CaseRun, conversation: Conversation): Promise<ALOrderingTrackSnapshot | undefined> {
    try {
        return await run.stores[0].admissionStore.readOrderingSnapshot(conversation.trackKey, Date.now());
    }
    catch (error) {
        if (!(error instanceof ALAdmissionCorruptionError)) {
            throw error;
        }
        run.state.faults.add('record-undecodable');
        return undefined;
    }
}

/** A look that failed because the conversation record it read does not decode: no case writes a corrupt row itself. */
function isUndecodableRecordLook(event: ALInboundRuntimeDiagnosticsEvent): boolean {
    return event.kind === 'session-look-failed' && event.error.startsWith('Stored AL admission record is invalid');
}
