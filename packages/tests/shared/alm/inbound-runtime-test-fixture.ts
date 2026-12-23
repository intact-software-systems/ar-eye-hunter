import { Temporal } from '@js-temporal/polyfill';
import { onTestFinished, vi } from 'vitest';

import { createTestALInboundWorkPort } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    planALMessageHandling,
    type ALDurabilityAlgo,
    type ALMessageHandlingPlan,
    type ALQosPolicyRequest
} from '@shared/al-contracts/al-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { normalizeALRuntimeStoreRetention, type ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
import { computeALInboundAdmission } from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import {
    createALInboundAdmissionStore,
    createVolatileALInboundAdmissionStore,
    type ALInboundAdmissionRead,
    type ALInboundAdmissionStore,
    type ALInboundCommitBundle,
    type ALInboundPlanner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundHeldClaim } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import type { ALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { ALInboundMessageAdmission } from '@shared/alm/inbound/al-inbound-message-admission.ts';
import {
    ALInboundMessageRuntime,
    type ALInboundRuntimeStores,
    type ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { ALInboundOrderedDelivery } from '@shared/alm/inbound/al-inbound-ordered-delivery.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundRuntimeDiagnosticsEvent, ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toALDeliveryCarrier } from '@shared/alm/inbound/al-inbound-source-validation.ts';
import { decodeALInboundWorkEntry, type ALPersistedInboundEffect } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import {
    readALInboundEffectFacts,
    type ALInboundEffectPreparationDependencies
} from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import type { ALInboundReceiptProofs } from '@shared/alm/inbound/receipt-proof/sign-al-inbound-receipt-controls.ts';
import {
    AL_SESSION_NO_APP_HAND_OVERS,
    type ALSessionAppHandOvers
} from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import { RtcReceiptProofSigner } from '@shared/multicast/receipt-proof/rtc-receipt-proof-signer.ts';
import type { IndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbStringPersistenceProvider } from '@shared/persistence/indexed-db-string-persistence-provider.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    SLOW_SIGN_MS,
    toPublicationCryptoSigningWith,
    toSlowlySigningPublicationCrypto,
    type AvailablePublicationCrypto
} from '../signature/publication-crypto-fixtures.ts';
import { readInboundTestDueLooks, readInboundTestWorkDueAtMs } from '../wait-for-al-inbound-work.ts';

export const INBOUND_TEST_SELF_PEER_ID = 'receiver';
export const INBOUND_TEST_SENDER_PEER_ID = 'sender';
const INBOUND_TEST_ORDERING_KEY = 'chat';
/** Event-loop turns a fake IndexedDB pass is given before a fake clock moves on. */
const STORAGE_TURNS_PER_STEP = 100;
/** The claim a delivery a case runs outside a lane holds: taken over from no one, its lease not ending in the case. */
export const INBOUND_TEST_HELD_CLAIM: ALInboundHeldClaim = {
    recovered: false,
    getLeaseUntilMs: () => Number.MAX_SAFE_INTEGER
};

export const INBOUND_TEST_SOURCE: ALInboundMessageRuntime.Source = {
    kind: 'ws-client',
    peerId: INBOUND_TEST_SENDER_PEER_ID,
    /** This shared fixture represents an authenticated connection, not a legacy stored source. */
    authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
};

/** The policy's own plan for `selfPeerId`, from the peer `readFromPeerId` names. */
function createInboundTestPlanner(
    selfPeerId: string,
    readFromPeerId: (msg: ALMessage, source: ALInboundMessageRuntime.Source) => string
): ALInboundPlanner {
    return (msg, source, observations) => planALMessageHandling(msg, { ...observations, selfPeerId, fromPeerId: readFromPeerId(msg, source) });
}

/** The policy's own plan for the fixture's two peers: what every inbound owner here admits with. */
export const planInboundTestMessage: ALInboundPlanner = createInboundTestPlanner(
    INBOUND_TEST_SELF_PEER_ID,
    () => INBOUND_TEST_SENDER_PEER_ID
);

export const CARRIER_AUTHENTICATED_RECEIPT_PROOFS: ALInboundReceiptProofs = { kind: 'carrier-authenticated' };

export const INBOUND_TEST_EFFECT_PREPARATION: ALInboundEffectPreparationDependencies = {
    newControlId: crypto.randomUUID.bind(crypto),
    selfPeerId: INBOUND_TEST_SELF_PEER_ID,
    createInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
};

export interface InboundTestDecision {
    readonly read: ALInboundAdmissionRead;
    readonly plan: ALMessageHandlingPlan;
    readonly bundle: ALInboundCommitBundle;
}

export type InboundTestStorage = 'memory' | 'indexeddb';

export interface CreateInboundTestStoresInput {
    readonly namespace: string;
    readonly storage: InboundTestStorage;
    /** The IndexedDB backend's observer; a memory store has no operations to observe. */
    readonly observer: IndexedDbOperationObserver;
    /** A database another pair shares, as a second tab would; absent, the pair opens one of its own. */
    readonly dbName?: string;
    /** A backend another pair's store is over, as a second tab's store object is; absent, the pair opens its own. */
    readonly backend?: ALAdmissionWorkBackend;
    /** The store's ordering-track cap; absent, the store keeps every track, as the server's stores do. */
    readonly maxOrderingTracks?: number;
    /** Hears each count a capped store states after a new track; absent, the store states nothing. */
    readonly reportOrderingTracks?: (tracks: number) => void;
    /** The store's delivered-marker cap; absent, the store keeps every marker until its expiry, as the server's do. */
    readonly maxDeliveredMarkers?: number;
    /** Hears each marker count the store states after a new marker; absent, the store states nothing. */
    readonly reportDeliveredMarkers?: (markers: number) => void;
    /** Absent keeps the default retention. */
    readonly retention?: ALRuntimeStoreRetentionConfig;
    /** How long a track lives from its last progress; absent, a minute. */
    readonly orderingTrackTtlMs?: number;
    /** Absent, a durable store, as the server's; `volatile`, the store a browser's volatile lane keeps. */
    readonly durability?: 'volatile';
}

export interface InboundTestBackendStores {
    readonly backend: ALAdmissionWorkBackend;
    readonly stores: ALInboundRuntimeStores;
}

export function createInboundTestBackendStores(input: CreateInboundTestStoresInput): InboundTestBackendStores {
    const backend = input.backend ?? (input.storage === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now)
        : new IndexedDbAdmissionBackend({
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: input.dbName ?? `${input.namespace}-${crypto.randomUUID()}`,
            storeName: IndexedDbStringPersistenceProvider.DEFAULT_STORE_NAME,
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: input.observer
        }));
    return {
        backend,
        stores: {
            admissionStore: (input.durability === 'volatile'
                ? createVolatileALInboundAdmissionStore
                : createALInboundAdmissionStore)({
                    nowMs: Date.now,
                    namespace: input.namespace,
                    backend,
                    orderingTrackTtlMs: input.orderingTrackTtlMs ?? 60_000,
                    supersedenceTrackTtlMs: 60_000,
                    retention: normalizeALRuntimeStoreRetention(input.retention),
                    maxOrderingTracks: input.maxOrderingTracks,
                    reportOrderingTracks: input.reportOrderingTracks,
                    maxDeliveredMarkers: input.maxDeliveredMarkers,
                    reportDeliveredMarkers: input.reportDeliveredMarkers
                }),
            workQueue: backend.workQueue
        }
    };
}

export function createInboundTestStores(input: CreateInboundTestStoresInput): ALInboundRuntimeStores {
    return createInboundTestBackendStores(input).stores;
}

export type InboundTestEffectCall = 'dispatched' | 'control-sent';

/** A tab's record of the messages its app was handed, as the layer above the runtime keeps it: each as it is handed. */
export class InboundTestAppHandOvers implements ALSessionAppHandOvers {
    private readonly handed = new Set<string>();

    noteHanded(message: ALInboundMessageReference): void {
        this.handed.add(JSON.stringify([message.senderId, message.msgId]));
    }

    isHanded(message: ALInboundMessageReference): boolean {
        return this.handed.has(JSON.stringify([message.senderId, message.msgId]));
    }
}

export interface InboundTestRuntime {
    readonly runtime: ALInboundMessageRuntime;
    /** The tab's record of what its app was handed. */
    readonly appHandOvers: InboundTestAppHandOvers;
    /** The carrier whose rows the runtime claims. */
    readonly carrier: ALDeliveryCarrier;
    /** Only a session (`addressed`) looks at its conversations; the WS server keeps its gaps' timers as rows. */
    readonly orderingObserver: ALOrderingObserver;
    readonly stores: ALInboundRuntimeStores;
    readonly queueEngine: InboxOutboxEngine;
    readonly diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[];
    /** One entry per dispatched message, so an absent delivery reads as an empty list. */
    readonly delivered: readonly string[];
    /** Each dispatched message, in dispatch order. */
    readonly deliveredMessages: readonly ALMessage[];
    /** One entry per port call in run order, so a batch's dispatch-before-control order is visible. */
    readonly sequence: readonly InboundTestEffectCall[];
    /** The control messages of each control-send call, so the sends one call carried stay together. */
    readonly controlSends: readonly (readonly ALMessage[])[];
    /** The receipt signatures the runtime started, which settle on no turn of the event loop. */
    readonly receiptSignatures: InboundTestReceiptSignatures;
}

export interface CreateInboundTestRuntimeInput {
    readonly stores: ALInboundRuntimeStores;
    /** Absent keeps one backend: every admission goes to `stores`. */
    readonly volatileStores?: ALVolatileInboundRuntimeStores;
    /** The carrier of the sources the test admits, so the runtime claims the rows they write. */
    readonly carrier: ALDeliveryCarrier;
    readonly effectWorkerId: string;
    /** Absent leaves the runtime's own default: every planned local delivery may be dispatched. */
    readonly canDispatchMessage?: (msg: ALMessage) => boolean;
    /** Absent leaves the policy's plan as it stands; `msg` is the very object planned. */
    readonly plan?: (plan: ALMessageHandlingPlan, msg: ALMessage) => ALMessageHandlingPlan;
    /** Absent verifies no publication proof, as a carrier whose planner reads no proof verdict. */
    readonly verifyPublicationProof?: ALInboundMessageRuntime.Dependencies['verifyPublicationProof'];
    /** Absent lets every dispatch complete; `retry` reschedules the claim that ran it. */
    readonly dispatchOutcome?: 'completed' | 'retry';
    /** Absent leaves a retained admission's replay authorized by the source it captured. */
    readonly readPendingAdmissionAuthority?: ALInboundMessageRuntime.Dependencies['readPendingAdmissionAuthority'];
    /** Absent hands no replay's admission over, as a runtime without a receipt owner does. */
    readonly onReplayAdmitted?: ALInboundMessageRuntime.Dependencies['onReplayAdmitted'];
    /** Absent settles every dispatch immediately; a message this awaits holds that claim's batch open until it resolves. */
    readonly gateDispatch?: (msg: ALMessage) => Promise<void>;
    /** Absent, the runtime is a tab of its own; another runtime's record makes it the same tab, connected again. */
    readonly appHandOvers?: InboundTestAppHandOvers;
    /**
     * Absent, each dispatch reaches the tab's message listeners, which note it handed as `rallar.messages` does; `false`
     * hands it to a consumer that notes nothing, as the room and state events do.
     */
    readonly handsToMessageListeners?: false;
    /** Absent sends every control; a call carrying a message this names throws, the way a transport refusal does. */
    readonly failControlSend?: (msg: ALMessage) => boolean;
    /** Absent leaves the runtime owning its durable work, as every runtime without a session claim does. */
    readonly durableWorkOwnership?: ALDurableWorkOwnership;
    /** Absent composes the runtime as the server does: no recovery owner is told of a resynchronization. */
    readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
    /** Absent, the test hears no skip. */
    readonly onOrderingSkip?: ALInboundMessageRuntime.Dependencies['onOrderingSkip'];
    /** Absent preserves uncaptured diagnostics; a measurement may observe the actual batch publication boundary. */
    readonly acknowledgementCapture?: ALInboundRuntimeDiagnosticsSink['acknowledgementCapture'];
    /** Absent captures every diagnostic event; `false` composes no sink, as a server composed without an observer. */
    readonly observesDiagnostics?: false;
    /** Absent counts no lost park, as a browser runtime does. */
    readonly parkLosses?: ALInboundParkLosses;
    /** Absent authenticates every control by its carrier, so none is signed. */
    readonly receiptProofs?: ALInboundReceiptProofs;
    /** Absent leaves the runtime unable to forward, so no admission here relays its message. */
    readonly forwardMessage?: ALInboundMessageRuntime.Dependencies['forwardMessage'];
    /** Absent composes the fixture's receiver, planned against the fixture's sender. */
    readonly selfPeerId?: string;
    /** Absent observes only the copies addressed to this session, as a browser session does. */
    readonly orderingObserver?: ALOrderingObserver;
    /** Absent leaves the runtime's own default random source. */
    readonly random?: () => number;
    /** Absent, no upstream peer resolves, as on a runtime with no overlay. */
    readonly readUpstreamPeerId?: ALInboundMessageRuntime.Dependencies['readUpstreamPeerId'];
    /** Absent, the lane routes over no layout, as a WS lane does. */
    readonly isRoutedPeerReady?: ALInboundMessageRuntime.Dependencies['isRoutedPeerReady'];
    /** Absent, every gap NACK is granted the wire limit, as on a runtime with no overlay. */
    readonly readGapNackRelayHops?: ALInboundMessageRuntime.Dependencies['readGapNackRelayHops'];
    /** Absent, the runtime relays no origin-addressed ACK, as a browser session does. */
    readonly readRelayedAckRejection?: ALInboundMessageRuntime.Dependencies['readRelayedAckRejection'];
    /** Absent, the runtime relays no session's NACK or repair, as a browser session does. */
    readonly readRelayedRepairRequestRejection?: ALInboundMessageRuntime.Dependencies['readRelayedRepairRequestRejection'];
    /** Absent hands no control over, as a runtime without an outbound owner does. */
    readonly onControlMessage?: ALInboundMessageRuntime.Dependencies['onControlMessage'];
}

/** The runtime never owns its engine here: a test drives every round it runs beyond a commit's own. */
export function createInboundTestRuntime(input: CreateInboundTestRuntimeInput): InboundTestRuntime {
    const queueEngine = new InboxOutboxEngine();
    const receiptSignatures = new InboundTestReceiptSignatures();
    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const delivered: string[] = [];
    const deliveredMessages: ALMessage[] = [];
    const sequence: InboundTestEffectCall[] = [];
    const controlSends: (readonly ALMessage[])[] = [];
    const appHandOvers = input.appHandOvers ?? new InboundTestAppHandOvers();
    // Another receiving peer is planned from whichever peer the source names.
    const planner = input.selfPeerId === undefined ? planInboundTestMessage : createInboundTestPlanner(
        input.selfPeerId,
        (msg, source) => source.kind === 'trusted-server' ? msg.id.senderId : source.peerId
    );
    const runtime = new ALInboundMessageRuntime({
        orderingObserver: input.orderingObserver ?? 'addressed',
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: input.selfPeerId ?? INBOUND_TEST_SELF_PEER_ID,
            stores: input.stores,
            volatileStores: input.volatileStores,
            queueEngine,
            random: input.random,
            toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant()),
            durableWorkOwnership: input.durableWorkOwnership
        }),
        carrier: input.carrier,
        planIncomingMessage: (msg, source, observations) => {
            const plan = planner(msg, source, observations);
            return input.plan?.(plan, msg) ?? plan;
        },
        canDispatchMessage: input.canDispatchMessage,
        verifyPublicationProof: input.verifyPublicationProof,
        forwardMessage: input.forwardMessage,
        readUpstreamPeerId: input.readUpstreamPeerId ?? (() => undefined),
        readGapNackRelayHops: input.readGapNackRelayHops ?? (() => AL_GAP_NACK_RELAY_HOP_LIMIT),
        isLayoutChildPeer: () => false,
        isRoutedPeerReady: input.isRoutedPeerReady ?? (() => false),
        readPendingAdmissionAuthority: input.readPendingAdmissionAuthority,
        readRelayedAckRejection: input.readRelayedAckRejection,
        readRelayedRepairRequestRejection: input.readRelayedRepairRequestRejection,
        onControlMessage: input.onControlMessage,
        onReplayAdmitted: input.onReplayAdmitted,
        dispatchInboxEntry: async (entry) => {
            const msg = decodePersistedALMessage(entry.resource);
            if (input.handsToMessageListeners !== false) {
                appHandOvers.noteHanded(msg.id);
            }
            await input.gateDispatch?.(msg);
            delivered.push('dispatched');
            deliveredMessages.push(msg);
            sequence.push('dispatched');
            return input.dispatchOutcome;
        },
        sendControlMessages: async (msgs) => {
            sequence.push('control-sent');
            controlSends.push(msgs);
            if (msgs.some((msg) => input.failControlSend?.(msg) === true)) {
                throw new NonRetryableException('The control transport refused this message');
            }
        },
        onResyncRequired: input.onResyncRequired,
        onOrderingSkip: input.onOrderingSkip ?? (() => {}),
        appHandOvers,
        receiptProofs: receiptSignatures.toObservedReceiptProofs(input.receiptProofs ?? CARRIER_AUTHENTICATED_RECEIPT_PROOFS),
        diagnostics: input.observesDiagnostics === false ? undefined : Object.assign((event: ALInboundRuntimeDiagnosticsEvent) => {
            diagnostics.push(event);
        }, {
            acknowledgementCapture: input.acknowledgementCapture
        }),
        parkLosses: input.parkLosses,
        effectWorkerId: input.effectWorkerId
    });
    onTestFinished(() => runtime.dispose());
    return {
        runtime,
        appHandOvers,
        carrier: input.carrier,
        orderingObserver: input.orderingObserver ?? 'addressed',
        stores: input.stores,
        queueEngine,
        diagnostics,
        delivered,
        deliveredMessages,
        sequence,
        controlSends,
        receiptSignatures
    };
}

/**
 * Holds each signature it observes until it settles: every receipt proof a runtime's signer started, and, through
 * `toObservedPublicationCrypto`, every WebCrypto signature of a page's key, receipt and publication proofs alike.
 * WebCrypto signs outside the event loop, so a signature may outlast any number of the store's turns: on a loaded
 * machine, a run that counted turns alone ended before the control it signed was written.
 */
export class InboundTestReceiptSignatures {
    /** Each pending signature's settlement, whichever way it settles. */
    private readonly pending = new Set<Promise<void>>();

    toObservedReceiptProofs(receiptProofs: ALInboundReceiptProofs): ALInboundReceiptProofs {
        if (receiptProofs.kind !== 'signed') {
            return receiptProofs;
        }
        const { signer } = receiptProofs;
        return { kind: 'signed', signer: { signReceiptProof: (control) => this.hold(signer.signReceiptProof(control)) } };
    }

    /**
     * `crypto` whose every WebCrypto signature this holds, whatever it signs: an RTC session signs its receipts, and its
     * own publications, with its page key.
     */
    toObservedPublicationCrypto(crypto: AvailablePublicationCrypto): AvailablePublicationCrypto {
        return toPublicationCryptoSigningWith(crypto, (algorithm, key, data) => this.hold(crypto.subtle.sign(algorithm, key, data)));
    }

    /** Waits for every signature started so far, with no bound; false when none was pending. */
    async settle(): Promise<boolean> {
        if (this.pending.size === 0) {
            return false;
        }
        await Promise.all([...this.pending]);
        return true;
    }

    private hold<T>(signature: Promise<T>): Promise<T> {
        const settled = signature.then(() => {}, () => {});
        this.pending.add(settled);
        void settled.then(() => this.pending.delete(settled));
        return signature;
    }
}

/**
 * A clock step `advanceSettlingReceiptSignatures` waits for signatures after: far shorter than any wait a receipt or a
 * gap arms, so a signature started inside a long advance arms its timers before they are passed.
 */
export const RECEIPT_SIGNATURE_STEP_MS = 250;

/** The most settlements one step waits for before the signatures it started count as never ending. */
const SETTLE_MAX_ROUNDS = 100;

/** Receipt proofs signed with `crypto`'s key, each signature settling `SLOW_SIGN_MS` of real time late. */
export function toSlowlySignedReceiptProofs(crypto: AvailablePublicationCrypto): ALInboundReceiptProofs {
    return { kind: 'signed', signer: new RtcReceiptProofSigner({ crypto: toSlowlySigningPublicationCrypto(crypto, SLOW_SIGN_MS) }) };
}

/**
 * Moves the fake clock on by `milliseconds` in steps of at most `stepMs`, and after each step waits for every signature
 * `signatures` holds, running the timers each settlement left due. WebCrypto signs on no turn of the event loop: one long
 * advance passes the times a control signed late would have armed, before it is written. An advance of 0 is one step:
 * it runs the timers due now and waits for the signatures they start.
 */
export async function advanceSettlingReceiptSignatures(
    signatures: InboundTestReceiptSignatures,
    milliseconds: number,
    stepMs: number
): Promise<void> {
    if (milliseconds < 0) {
        throw new Error(`An advance cannot go back: milliseconds ${milliseconds}`);
    }
    if (stepMs <= 0) {
        throw new Error(`An advance needs a positive step: stepMs ${stepMs}`);
    }
    let advanced = 0;
    do {
        const step = Math.min(stepMs, milliseconds - advanced);
        await vi.advanceTimersByTimeAsync(step);
        await settleReceiptSignaturesAndDueTimers(signatures);
        advanced += step;
    }
    while (advanced < milliseconds);
}

async function settleReceiptSignaturesAndDueTimers(signatures: InboundTestReceiptSignatures): Promise<void> {
    for (let round = 0; await signatures.settle(); round += 1) {
        if (round === SETTLE_MAX_ROUNDS) {
            throw new Error(`The receipt signatures were still pending after ${SETTLE_MAX_ROUNDS} settlements at ${new Date().toISOString()}`);
        }
        await vi.advanceTimersByTimeAsync(0);
    }
}

/**
 * Runs the runtime's engine rounds until, two rounds in a row, the engine claimed nothing or its work queue held no row
 * due now, and its store no session record due a look but as the round before left it: what the engine's own wakes
 * would leave once the lane advertises nothing it can claim. A row due now that the engine does not claim does not keep
 * the run going; a receipt signature the round left pending does, once it settled, since the control it signs is
 * written after it. A batch a commit woke, such as the one a look's release rows wake, is not awaited by the run that
 * woke it, so each round gives the store its turns before it reads. A session's look is no row: a record due a look
 * that a round left as it was is blocked, and waits for its own next time.
 */
export async function runInboundWorkDueNow(
    fixture: Pick<InboundTestRuntime, 'queueEngine' | 'stores' | 'carrier' | 'orderingObserver' | 'receiptSignatures'>
): Promise<void> {
    let settledRounds = 0;
    let dueLooks: string | undefined;
    for (let round = 0; round < 100 && settledRounds < 2; round += 1) {
        const claimed = await fixture.queueEngine.runOnce();
        await yieldToStorage();
        const signed = await fixture.receiptSignatures.settle();
        const dueAtMs = await readInboundTestWorkDueAtMs(fixture.stores.workQueue);
        const looks = fixture.orderingObserver === 'addressed'
            ? await readInboundTestDueLooks(fixture.stores.admissionStore, [fixture.carrier])
            : undefined;
        const waiting = !claimed || dueAtMs === undefined || dueAtMs > Date.now();
        const quiet = !signed && waiting && (looks === undefined || looks === dueLooks);
        dueLooks = looks;
        settledRounds = quiet ? settledRounds + 1 : 0;
    }
}

/**
 * Lets an engine's pass finish its IndexedDB requests before a fake clock moves on: the store schedules each step on a
 * real immediate, which the fake clock does not run. Counted in turns of the event loop, not in time.
 */
export async function yieldToStorage(): Promise<void> {
    for (let turn = 0; turn < STORAGE_TURNS_PER_STEP; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

/** Every work row the lane's store holds, decoded. */
export async function readInboundTestWorkRows(stores: ALInboundRuntimeStores): Promise<readonly ALPersistedInboundEffect[]> {
    const { workQueue, admissionStore } = stores;
    const rows = await Promise.all((await workQueue.getAllKeys()).map(async (key) => await workQueue.getItem(key)));
    return rows.flatMap((row) => row === undefined || row === null ? [] : [decodeALInboundWorkEntry(row, admissionStore.namespace)]);
}

/**
 * Marks every work row completed in place, so a slot that names one stands with no delivery left to complete it: a
 * session can no longer order the track past it, and answers the delivery after it `resync-required`.
 */
export async function completeEveryWorkRow(workQueue: ALInboundRuntimeStores['workQueue']): Promise<void> {
    for (const key of await workQueue.getAllKeys()) {
        const row = await workQueue.getItem(key);
        if (row !== undefined && row !== null) {
            await workQueue.replaceIfObserved(row, { ...row, status: EntityStatus.COMPLETED });
        }
    }
}

export interface InboundTestMessageInput {
    readonly msgId: string;
    /** Absent sends from the fixture's own sender peer. */
    readonly senderId?: string;
    /** Absent leaves the message unordered, so it carries no ordering track. */
    readonly seq?: number;
    /** Absent leaves the message untracked, so its admission reads no supersedence pair. */
    readonly supersedenceKey?: string;
    /** Absent leaves the message unacknowledged, so its admission writes no `send-control` row. */
    readonly acknowledged?: boolean;
    /** Absent leaves the envelope's durability to the policy default. */
    readonly durability?: ALDurabilityAlgo;
    /** Absent mints a fresh trace, as a sender with no earlier operation does. */
    readonly traceId?: string;
    /** Absent gives the message a 60 s deadline. */
    readonly ttlMs?: number;
}

export function createInboundTestMessage(input: InboundTestMessageInput): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: input.senderId ?? INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: INBOUND_TEST_ORDERING_KEY, resourceId: input.msgId, contextId: 'room' },
            toPeerId: INBOUND_TEST_SELF_PEER_ID,
            typeId: 'chat.private-text.v1',
            resource: { text: input.msgId },
            options: { ttlMs: input.ttlMs ?? 60_000, qos: toInboundTestQos(input), traceId: input.traceId }
        }
    );
    return {
        ...message,
        id: { ...message.id, msgId: input.msgId },
        ordering: input.seq === undefined
            ? undefined
            : { orderingKey: INBOUND_TEST_ORDERING_KEY, seq: input.seq }
    };
}

function toInboundTestQos(input: InboundTestMessageInput): ALQosPolicyRequest | undefined {
    if (input.supersedenceKey === undefined && input.acknowledged !== true && input.durability === undefined) {
        return undefined;
    }
    return {
        ...(input.durability === undefined ? {} : { durability: { algo: input.durability } }),
        ...(input.supersedenceKey === undefined ? {} : {
            supersedence: { algo: 'latest-wins', opts: { supersedenceKey: input.supersedenceKey } }
        }),
        ...(input.acknowledged === true ? { ack: { algo: 'hop' } } : {})
    };
}

export async function readInboundTestDecisionSurface(
    admissionStore: ALInboundAdmissionStore,
    msg: ALMessage,
    nowMs = Date.now()
): Promise<ALInboundAdmissionRead> {
    return await readInboundTestDecisionSurfaceAs({ admissionStore, msg, nowMs, orderingObserver: 'addressed' });
}

interface ReadInboundTestDecisionSurfaceInput {
    readonly admissionStore: ALInboundAdmissionStore;
    readonly msg: ALMessage;
    readonly nowMs: number;
    readonly orderingObserver: ALOrderingObserver;
}

async function readInboundTestDecisionSurfaceAs(input: ReadInboundTestDecisionSurfaceInput): Promise<ALInboundAdmissionRead> {
    const { admissionStore, msg, nowMs, orderingObserver } = input;
    return await admissionStore.readIncomingMessage({
        selfPeerId: INBOUND_TEST_SELF_PEER_ID,
        orderingObserver,
        msg,
        source: INBOUND_TEST_SOURCE,
        nowMs,
        prePlan: planInboundTestMessage(msg, INBOUND_TEST_SOURCE, { nowMs, copy: 'arriving' })
    });
}

/**
 * The real admission path's own bundle, so every row it leaves behind is a real one: one clock
 * reading threaded through the read, the plan it feeds, and the effect facts, exactly as
 * `ALInboundMessageAdmission.attempt` threads its own.
 */
export async function readInboundTestAdmission(
    admissionStore: ALInboundAdmissionStore,
    msg: ALMessage,
    orderingObserver: ALOrderingObserver = 'addressed'
): Promise<ALInboundCommitBundle> {
    const nowMs = Date.now();
    const read = await readInboundTestDecisionSurfaceAs({ admissionStore, msg, nowMs, orderingObserver });
    const plan = planInboundTestMessage(msg, INBOUND_TEST_SOURCE, computeALInboundPlanningObservations(read));
    const facts = readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT);
    return computeALInboundAdmission({
        read,
        plan,
        facts,
        canForward: false,
        recordedParentPresent: true,
        gapRenewalStretch: 1,
        retriedCopyNextHopPeerIds: []
    });
}

/** The admission the runtime composes, over the caller's own stores, so a pin can drive it directly. */
export function createInboundTestAdmission(stores: ALInboundRuntimeStores): ALInboundMessageAdmission {
    const admission = new ALInboundMessageAdmission({
        gapRenewalStretch: 1,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        orderingObserver: 'addressed',
        diagnostics: undefined,
        receiptProofs: CARRIER_AUTHENTICATED_RECEIPT_PROOFS,
        effectWorkerId: 'al-inbound:test',
        admissionStore: stores.admissionStore,
        clock: { nowMs: Date.now },
        effectPreparation: INBOUND_TEST_EFFECT_PREPARATION,
        planIncomingMessage: planInboundTestMessage,
        workPort: createTestALInboundWorkPort({
            ...stores,
            nowMs: Date.now,
            carrier: toALDeliveryCarrier(INBOUND_TEST_SOURCE)
        })
    });
    onTestFinished(() => admission.dispose());
    return admission;
}

export interface CreateInboundTestOrderedDeliveryInput {
    /** Absent plans with the fixture's own planner. */
    readonly planIncomingMessage?: ALInboundPlanner;
    /** Absent never aborts, as a runtime that is not disposed. */
    readonly signal?: AbortSignal;
    /** Absent verifies no publication proof, as a runtime given no verifier. */
    readonly verifyPublicationProof?: (msg: ALMessage) => Promise<boolean>;
    /** Absent observes a browser session's own tracks. */
    readonly orderingObserver?: ALOrderingObserver;
}

/**
 * The ordered delivery the runtime composes, over the caller's own store, so a pin can release or complete a delivery
 * directly.
 */
export function createInboundTestOrderedDelivery(
    admissionStore: ALInboundAdmissionStore,
    input: CreateInboundTestOrderedDeliveryInput = {}
): ALInboundOrderedDelivery {
    return new ALInboundOrderedDelivery({
        admissionStore,
        planIncomingMessage: input.planIncomingMessage ?? planInboundTestMessage,
        verifyPublicationProof: input.verifyPublicationProof,
        clock: { nowMs: Date.now },
        effectPreparation: INBOUND_TEST_EFFECT_PREPARATION,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        receiptProofs: CARRIER_AUTHENTICATED_RECEIPT_PROOFS,
        diagnostics: undefined,
        orderingObserver: input.orderingObserver ?? 'addressed',
        signal: input.signal ?? new AbortController().signal,
        conversationLook: { noteNotice: () => undefined },
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS
    });
}

/**
 * A competing commit of a row `bundle` observed that leaves its message unadmitted: another sender's message under the
 * same id names its acknowledging peer in the id's control owner index. Not the message's own provenance row: while
 * that lives, every copy of the message is a duplicate.
 */
export function toInboundTestCompetingCommit(bundle: ALInboundCommitBundle): ALInboundCommitBundle {
    const observed = bundle.observations.controlOwners?.values ?? [];
    const competing = { peerId: `competing-peer-${observed.length}`, senderId: 'competing-sender' };
    return {
        ...bundle,
        mutations: [{
            kind: 'set-control-owners',
            msgId: bundle.observations.msgId,
            value: { ambiguous: bundle.observations.controlOwners?.ambiguous ?? false, values: [...observed, competing] },
            expireAtTimestamp: Date.now() + 60_000
        }],
        durableEffects: []
    };
}

/**
 * Lands a competing commit (`toInboundTestCompetingCommit`) between the next admission's read and its conditional
 * write, so the conflict that follows is the store's own fence rejecting a stale decision. Only the
 * interleaving belongs to the caller: both commits are the store's own, and the suite's
 * `vi.restoreAllMocks()` removes the seam.
 */
export function setNextInboundCommitConflicted(admissionStore: ALInboundAdmissionStore): void {
    const commitBundle = admissionStore.commitBundle.bind(admissionStore);
    vi.spyOn(admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
        const competing = await commitBundle(toInboundTestCompetingCommit(bundle));
        if (competing !== 'committed') {
            throw new Error(`The competing writer left the surface unmoved: ${competing}`);
        }
        const status = await commitBundle(bundle);
        if (status !== 'conflict') {
            throw new Error(`The store's fence let the stale decision through: ${status}`);
        }
        return status;
    });
}

/**
 * From now on every write of `admissionStore` is lost: `commitBundle` answers `conflict` and writes nothing, after
 * any once-answers a seam queued before this call. However many attempts an owner makes, each loses, so an
 * admission ends parked and a replay or a release ends retried. Answers the function that restores the store's
 * own commit; call it before the step that must commit.
 */
export function loseInboundWritesFromNowOn(admissionStore: ALInboundAdmissionStore): () => void {
    const commitBundle = vi.spyOn(admissionStore, 'commitBundle').mockImplementation(async () => 'conflict');
    return () => commitBundle.mockRestore();
}

/**
 * Whether `bundle` is a data admission's write of the message `id` names, whether it stores the message or drops it:
 * not another message's write, nor the control or finalization bookkeeping written about it later.
 */
export function isInboundAdmissionWriteOf(bundle: ALInboundCommitBundle, id: Pick<ALMessage['id'], 'msgId' | 'senderId'>): boolean {
    return bundle.observations.msgId === id.msgId && bundle.observations.senderId === id.senderId &&
        bundle.admissionExpiresAtMs !== null;
}

/**
 * From now on every admission write of `msg` is lost: `commitBundle` answers `conflict` and writes nothing, while every
 * other write goes to `commit`, the store's own commit bound before any seam was armed on it. Answers the restore
 * function.
 */
export function loseInboundAdmissionWritesOf(
    admissionStore: ALInboundAdmissionStore,
    msg: ALMessage,
    commit: ALInboundAdmissionStore['commitBundle']
): () => void {
    const commitBundle = vi.spyOn(admissionStore, 'commitBundle').mockImplementation(async (bundle) =>
        isInboundAdmissionWriteOf(bundle, msg.id) ? 'conflict' : await commit(bundle)
    );
    return () => commitBundle.mockRestore();
}

export interface InboundAdmissionWriteLoss {
    readonly msg: ALMessage;
    /** How many of its admission writes lose; every later one is the store's own. */
    readonly count: number;
    /** Absent does nothing; runs as each write is lost, before its `conflict` is answered. */
    readonly onLoss?: () => void;
}

/**
 * The next `loss.count` admission writes of `loss.msg` lose: `commitBundle` answers `conflict` and writes nothing, after
 * `loss.onLoss` ran. Every other write, and every later one, goes to the store's commit as it stands when this is armed.
 */
export function loseNextInboundAdmissionWritesOf(admissionStore: ALInboundAdmissionStore, loss: InboundAdmissionWriteLoss): void {
    const commit = admissionStore.commitBundle.bind(admissionStore);
    let lost = 0;
    vi.spyOn(admissionStore, 'commitBundle').mockImplementation(async (bundle) => {
        if (lost === loss.count || !isInboundAdmissionWriteOf(bundle, loss.msg.id)) {
            return await commit(bundle);
        }
        lost += 1;
        loss.onLoss?.();
        return 'conflict';
    });
}

/** The `admission-outcome` events stated about one message, in the order they were stated. */
export function toInboundTestAdmissionOutcomes(diagnostics: readonly ALInboundRuntimeDiagnosticsEvent[], message: ALMessage) {
    return diagnostics.flatMap((event) =>
        event.kind === 'admission-outcome' && event.msgId === message.id.msgId
            ? [{ workerId: event.workerId, outcome: event.outcome, reason: event.reason, traceId: event.traceId, corrId: event.corrId }]
            : []
    );
}

/**
 * The next admission is parked: its first write loses to a real competing commit
 * (`setNextInboundCommitConflicted`), and every later one is answered `conflict` without a write. Answers the restore
 * function. The competing commit is the store's commit as it stands, so a seam still armed on it must be restored first.
 */
export function setNextInboundAdmissionParked(admissionStore: ALInboundAdmissionStore): () => void {
    setNextInboundCommitConflicted(admissionStore);
    return loseInboundWritesFromNowOn(admissionStore);
}

/**
 * Runs `restoreWrites` as the next retained row is written to `stores.workQueue`: after the parked arrival's last
 * attempt and before the batch its retention schedules can claim the row, so that replay commits as the store's own.
 * Arm it before any other seam on `stores.workQueue.enqueueIfAbsent`: it binds the method as it stands, so on a method
 * already spied its write would run that spy, and a once queued there would be taken by this write.
 */
export function restoreInboundWritesOnRetention(stores: ALInboundRuntimeStores, restoreWrites: () => void): void {
    const enqueueIfAbsent = stores.workQueue.enqueueIfAbsent.bind(stores.workQueue);
    vi.spyOn(stores.workQueue, 'enqueueIfAbsent').mockImplementationOnce(async (entry) => {
        const retained = await enqueueIfAbsent(entry);
        restoreWrites();
        return retained;
    });
}

/**
 * Lands a complete second write between the next write phase's fence snapshot and its
 * conditional write: the callback has computed its mutations and nothing has committed yet,
 * which is the exact window a store-global revision turns into a false conflict.
 */
export function setNextAdmissionWritePhaseInterleaved(
    backend: ALAdmissionWorkBackend,
    interleave: () => Promise<void>
): void {
    const write = backend.write.bind(backend);
    vi.spyOn(backend, 'write').mockImplementationOnce(
        async (operation, executionExpiresAtMs) =>
            await write(async (transaction) => {
                const result = await operation(transaction);
                await interleave();
                return result;
            }, executionExpiresAtMs)
    );
}
