import { vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';
import { session } from './session-copies.ts';
import {
    checkGaps,
    createCaseState,
    createConversation,
    recordAdmitted,
    recordToldSkip,
    type CaseState,
    type Conversation
} from './session-gap-rule-checks.ts';
import { createRandom, type SessionGapRuleCase, type Staging } from './session-gap-rule-staging.ts';
import { toToldSkipListener } from './told-skip-port.ts';

/**
 * The page a case runs: its lanes on their stores with the case's store faults and plans, how a copy is handed to it,
 * and how its lanes are run and its stored positions read.
 */

export const START_MS = Date.UTC(2026, 11, 16, 12);
export const REFUSED_KEY = 'chat-refused';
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
    /** Messages a plan refused as not yet in sync, since the last copy was handed to the page. */
    readonly refusedNotInSync: Set<string>;
    readonly laneDraw: () => number;
    readonly commitDraw: () => number;
    pageLives: number;
    /** Under `closed-while-telling`: armed, then the page closing from its first skip's notice, then done. */
    closeWhileTelling: 'armed' | { readonly page: 0 | 1; } | 'done';
}

export function createCaseRun(input: SessionGapRuleCase, staging: Staging): CaseRun {
    const state = createCaseState(START_MS);
    const keys = staging.stages.has('two-conversations') ? ['chat', 'chat-2'] : ['chat'];
    const sent = keys.map((key) => createSentConversation(key, staging));
    state.conversations.push(...sent);
    if (staging.stages.has('refused-at-delivery')) {
        state.conversations.push(createConversation(REFUSED_KEY, toTrackKey(REFUSED_KEY)));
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
        refusedNotInSync: new Set(),
        laneDraw: createRandom(input.seed + 31),
        commitDraw: createRandom(input.seed + 61),
        pageLives: 0,
        closeWhileTelling: staging.stages.has('closed-while-telling') ? 'armed' : 'done'
    };
    openPages(run, [0, 1]);
    return run;
}

function createSentConversation(orderingKey: string, staging: Staging): Conversation {
    const conversation = createConversation(orderingKey, toTrackKey(orderingKey));
    conversation.lastSeq = staging.lastSeq;
    conversation.ownLastSeq = staging.ownLastSeq;
    staging.forOthers.forEach((seq) => conversation.forOthers.add(seq));
    for (const arrival of staging.arrivals) {
        conversation.ttlMsBySeq.set(arrival.seq, arrival.ttlMs);
        if (arrival.replaceable) {
            conversation.replaceable.add(arrival.seq);
        }
    }
    return conversation;
}

function toTrackKey(orderingKey: string): string {
    return toALOrderingTrackKey(session({ orderingKey, seq: 1, priorSeq: 0 }))!;
}

/** A store life's stores: the first, then fresh ones after each reload that keeps none. */
export function toStores(input: SessionGapRuleCase, staging: Staging, life: number): ALInboundRuntimeStores {
    const name = `gap-rule-${input.storage}-${input.receivers}-${input.seed}-${life}`;
    return createInboundTestStores({
        namespace: name,
        storage: input.storage,
        observer: createPassThroughIndexedDbOperationObserver(),
        dbName: name,
        orderingTrackTtlMs: staging.trackTtlMs
    });
}

/** Opens each lane of the pages named, as a new life of its page. */
export function openPages(run: CaseRun, pages: readonly (0 | 1)[]): void {
    for (const page of pages) {
        run.pageLives += 1;
        for (const lane of run.lanes.filter((each) => each.page === page)) {
            lane.pageLife = run.pageLives;
            lane.fixture = createLane(run, lane);
        }
    }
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
        stores: withStoreFaults(run.stores[lane.page], run),
        random: () => lane.stretchDraw,
        effectWorkerId: `gap-rule-${run.input.storage}-${run.input.receivers}-${run.input.seed}-${lane.carrier}-${lane.pageLife}`,
        canDispatchMessage: () => state.listening,
        plan: (plan, msg) => toStagedPlan(run, plan, msg),
        gateDispatch: async (msg) => {
            const orderingKey = msg.ordering!.orderingKey!;
            const life = state.conversations[0]!.lives.length - 1;
            state.delivered.push({ orderingKey, seq: msg.ordering!.seq!, page: lane.pageLife, life });
            if (orderingKey === 'chat-2') {
                state.fired.add('two-conversations');
            }
        },
        onResyncRequired: () => {
            state.resyncs += 1;
        },
        ...toToldSkipListener((skip) => {
            if (run.closeWhileTelling === 'armed') {
                run.closeWhileTelling = { page: lane.page };
                state.closedWhileTellingAtLook = state.looks;
                state.fired.add('closed-while-telling');
            }
            if (run.closeWhileTelling !== 'done') {
                return;
            }
            const conversation = state.conversations.find((each) => each.trackKey === skip.trackKey);
            if (conversation === undefined) {
                state.faults.add('told-unknown-conversation');
                return;
            }
            recordToldSkip(conversation, skip, state);
        })
    });
}

/** The page refuses the sender's copies while not in sync with the room, and a fenced message at its delivery. */
function toStagedPlan(run: CaseRun, plan: ALMessageHandlingPlan, msg: ALMessage): ALMessageHandlingPlan {
    if (run.state.notInSync) {
        run.refusedNotInSync.add(msg.id.msgId);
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
 * Refuses three in ten commits as a conflict where the case stages it, and fails every call while the store fails, as
 * each call reaches the store.
 */
function withStoreFaults(stores: ALInboundRuntimeStores, run: CaseRun): ALInboundRuntimeStores {
    const { state } = run;
    const store = stores.admissionStore;
    const refusing = run.staging.stages.has('refuses-commits') ? toRefusingCommits(store, run) : undefined;
    const admissionStore = new Proxy(store, {
        get(target, property) {
            const member = target[property as keyof ALInboundAdmissionStore];
            if (typeof member !== 'function') {
                return member;
            }
            if (state.storeFails) {
                state.failedRuns += 1;
                throw new Error('The page store failed');
            }
            if (refusing !== undefined && (property === 'commitBundle' || property === 'commitDeliveryCompletion')) {
                return refusing[property];
            }
            return member.bind(target);
        }
    });
    return { ...stores, admissionStore };
}

function toRefusingCommits(
    store: ALInboundAdmissionStore,
    run: CaseRun
): Pick<ALInboundAdmissionStore, 'commitBundle' | 'commitDeliveryCompletion'> {
    const refuses = (): boolean => {
        const refused = run.commitDraw() < 0.3;
        if (refused) {
            run.state.fired.add('refuses-commits');
        }
        return refused;
    };
    return {
        commitBundle: async (...args) => refuses() ? 'conflict' : await store.commitBundle(...args),
        commitDeliveryCompletion: async (completion) => {
            if (refuses()) {
                run.state.conversations.find((each) => each.trackKey === completion.trackKey)?.refusedCompletions.add(completion.seq);
                return 'conflict';
            }
            return await store.commitDeliveryCompletion(completion);
        }
    };
}

export interface HandedCopy {
    readonly lane: Lane;
    readonly conversation: Conversation;
    readonly msg: ALMessage;
    readonly foundThrough: number;
}

/** Hands a copy to a lane of the page; it reached the page's store unless a plan refused it as not yet in sync. */
export async function admitCopy(run: CaseRun, copy: HandedCopy): Promise<void> {
    run.refusedNotInSync.clear();
    await copy.lane.fixture!.runtime.admitIncomingMessage(copy.msg, copy.lane.carrier === 'ws' ? INBOUND_TEST_SOURCE : RTC_SOURCE);
    if (!run.refusedNotInSync.has(copy.msg.id.msgId)) {
        recordAdmitted(copy.conversation, { seq: copy.msg.ordering!.seq!, foundThrough: copy.foundThrough });
    }
}

/**
 * Runs every lane until no row is claimed or due now, twice in a row, then reads the open gaps. While the app does not
 * listen, every delivery is refused and comes due again at once, so two rounds show as much as eighty. A page that
 * closed while telling its app of a skip opens again first; until then no app hears a notice.
 */
export async function settleAndLook(run: CaseRun): Promise<void> {
    const rounds = run.state.listening ? 80 : 2;
    let quietRounds = 0;
    for (let round = 0; round < rounds && quietRounds < 2; round += 1) {
        await Promise.all(run.lanes.map(async (lane) => await lane.fixture!.queueEngine.runOnce()));
        await new Promise((resolve) => setTimeout(resolve, 0));
        quietRounds = await isWorkDue(run.stores) ? 0 : quietRounds + 1;
    }
    if (typeof run.closeWhileTelling === 'object') {
        await closePages(run, [run.closeWhileTelling.page]);
        openPages(run, [run.closeWhileTelling.page]);
        run.closeWhileTelling = 'done';
    }
    await look(run);
}

async function isWorkDue(stores: readonly ALInboundRuntimeStores[]): Promise<boolean> {
    for (const { workQueue } of new Set(stores)) {
        for (const key of await workQueue.getAllKeys()) {
            const entry = await workQueue.getItem(key);
            if (entry === undefined || entry === null || entry.audit.expiryTs.epochMilliseconds <= Date.now()) {
                continue;
            }
            const pending = entry.status === EntityStatus.NEW || entry.status === EntityStatus.RETRY;
            if (entry.status === EntityStatus.RESERVED || (pending && (entry.dequeueAudit.nextTs?.epochMilliseconds ?? 0) <= Date.now())) {
                return true;
            }
        }
    }
    return false;
}

export async function look(run: CaseRun): Promise<void> {
    const positions = await Promise.all(
        run.state.conversations.map(async (conversation) =>
            [conversation, await run.stores[0].admissionStore.readOrderingSnapshot(conversation.trackKey, Date.now())] as const
        )
    );
    checkGaps(run.state, new Map(positions));
}

export async function readFinalPositions(run: CaseRun): Promise<void> {
    for (const conversation of run.state.conversations) {
        const position = await run.stores[0].admissionStore.readOrderingSnapshot(conversation.trackKey, Date.now());
        conversation.lives.at(-1)!.position = position?.lastContiguousSeq;
    }
}
