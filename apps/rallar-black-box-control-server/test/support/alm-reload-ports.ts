import { expect } from 'bun:test';
import assert from 'node:assert/strict';

import type { BlackBoxRallarDeliveryObservation } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import { decodeBlackBoxRallarConfigFields } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/decode-black-box-rallar-connection-config.ts';
import type { RallarBlackBoxTestMessagesReceivedResultValue } from '@shared-test/rallar-bb-test/alm/rallar-black-box-alm-result-values.ts';
import { ALM_TOLD_SKIP_TOPIC } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-diagnostic-waits.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestCommandOutcome,
    RallarBlackBoxTestFaultInjectCommand,
    RallarBlackBoxTestMessagesReplayCommand,
    RallarBlackBoxTestMessagesSendCommand,
    RallarBlackBoxTestRuntime,
    RallarBlackBoxTestRuntimeEventInput,
    RallarBlackBoxTestTransportFaultInjectCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import { resolveLatestWaitEvent } from '@shared-test/rallar-bb-test/wait/wait-event-match.ts';
import { computeWaitDeadlineEpochMs } from '@shared-test/rallar-bb-test/wait/wait-for-event.ts';
import { AL_CONTROL_ACK_TYPE_ID, AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '@shared/al-contracts/al-message-resource-limits.ts';
import { resolveALOutboundStoreDurability } from '@shared/al-contracts/al-policy.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALMessageTrace } from '@shared/al-contracts/trace/to-al-message-trace.ts';
import { AL_CHECKPOINT_DEFAULT_SETTINGS } from '@shared/alm/checkpoint/al-checkpoint-default-settings.ts';
import type { ALDeliveryFailure } from '@shared/alm/delivery/al-delivery-failure.ts';
import {
    createInitialALDeliveryLifecycle,
    isALDeliveryTerminal,
    isALDeliveryTerminalState,
    type ALDeliveryCarrierFallback,
    type ALDeliveryDurabilityDowngrade,
    type ALDeliveryLifecycle,
    type ALDeliveryReceiptEvidence,
    type ALDeliveryRelayRejection,
    type ALDeliverySettlement,
    type ALDeliveryState
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    computeALDeliveryDeadline,
    computeALDeliveryLifecycle
} from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { computeALGapRenewalDelayMs } from '@shared/alm/inbound/gap-renewal/compute-al-inbound-gap-renewal.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import { AlmReloadLiveArrivals } from './alm-reload-live-arrivals.ts';
import {
    AlmReloadPublicationLane,
    decodeAlmReloadPublicationLimits,
    toAlmReloadLiveCommand
} from './alm-reload-publication-lane.ts';
import { AlmReloadVolatileSession } from './alm-reload-volatile-session.ts';

type MessagesPortKind =
    | 'messages.send'
    | 'messages.observe'
    | 'messages.cancel'
    | 'messages.receipts'
    | 'messages.received';

/** A page of the run; `recipient-b` is the second recipient of a three-agent cell. */
type PortRole = 'sender' | 'receiver' | 'recipient-b';

type PortCommand<TKind extends RallarBlackBoxTestCommand['kind']> = Extract<
    RallarBlackBoxTestCommand,
    Readonly<{ kind: TKind; }>
>;

/** A `local-checkpoint` row: in memory until a checkpoint saves it, lost if its page ends first. */
type PortCheckpoint = 'unsaved' | 'saved' | 'lost';

type PortCheckpointHealth = 'healthy' | 'delayed' | 'failing';

export interface AlmReloadParticipant {
    readonly role: PortRole;
    readonly sessionId: string;
    readonly principalId: string;
}

export interface PortMessage {
    readonly command: RallarBlackBoxTestMessagesSendCommand;
    readonly msgId: string;
    readonly admittedAtMs: number;
    /** Undefined for every send that is not an admitted `local-checkpoint` one. */
    checkpoint: PortCheckpoint | undefined;
    state: ALDeliveryState;
    submitted: boolean;
    activeCarrier: ALDeliveryCarrier;
    recipientRoles: readonly PortRole[];
    deliveredRecipientRoles: readonly PortRole[];
    receiptEvidence: ALDeliveryReceiptEvidence;
    /** An ordered send the receiver holds back behind a gap: submitted, but handed to no channel yet. */
    buffered: boolean;
    /** The order the receiver's channel saw it in; undefined until it did. */
    deliveredIndex: number | undefined;
    /** The gap requests the sender admitted for this message while it stayed missing, in admission order. */
    gapRequests: PortGapRequest[];
    /** When an arrival first revealed this message missing; undefined until one did. */
    gapRevealedAtMs: number | undefined;
    /** A receiver that is a browser session gave this missing message up, so it no longer holds its successors. */
    givenUp: boolean;
    /** The roster the sender's room snapshot held when it sent, which its room target carries. */
    readonly rosterVersion: number;
    /** The snapshot floor the send states; undefined for a send that states none. */
    readonly floor: number | undefined;
    attemptCarriers: readonly ('rtc' | 'ws')[];
    attemptOutcomes: readonly ('not-ready' | 'sent')[];
    /**
     * The volatile bound's refusal, a refused durable send under a storage quota, or a repair budget spent while the
     * message stayed held; undefined for every send admitted and delivered.
     */
    failure: ALDeliveryFailure | undefined;
    reason: string | undefined;
    /** The trusted server's refusal of a send from a sender no longer in the group; undefined otherwise. */
    relayRejection: ALDeliveryRelayRejection | undefined;
    carrierFallback: ALDeliveryCarrierFallback | undefined;
    /** A durable send a volatile channel admitted volatile while its storage was full. */
    readonly durabilityDowngrade: ALDeliveryDurabilityDowngrade | undefined;
}

/** A gap request the sender admitted for a held message. */
interface PortGapRequest {
    /** The receiver that misses the sequence; over WS the server orders the track and is its one requester. */
    readonly requester: PortRole | 'server';
    /** 1 for an arrival's own report, then each renewal's number. */
    readonly requestNumber: number;
    /** `repaired` charged one retransmit; `exhausted` found the requester's budget spent. */
    readonly outcome: 'repaired' | 'exhausted';
}

/**
 * The group as the server holds it. A read returns its versions; a member that leaves or rejoins moves the roster and
 * the snapshot by one, as every roster write does.
 */
interface PortGroup {
    snapshotVersion: number;
    rosterVersion: number;
    readonly left: Set<PortRole>;
    /** The group's creator and only owner, whose own leave the server refuses `last-owner`. */
    owner: PortRole;
}

interface HandedOverOutcome {
    readonly outcome: 'committed' | 'not-handled';
    readonly reason: 'admitted' | 'duplicate';
    /** The last outcome of each carrier's attempt row: a `not-ready` run ends the RTC leg of a dropped send. */
    readonly attemptOutcomes: readonly ('not-ready' | 'sent')[];
    readonly fallbackReason: 'not-ready' | 'receipt-exhausted';
}

/**
 * D56: the first RTC leg of these sends never completes (its frames are dropped, or the receiver withholds its ACK until
 * the receipt runs out), so each hands over to WS. The receiver admits the WS copy, or refuses it as a duplicate of the
 * RTC copy it already delivered. An addressed `unicast-fallback` hands over the same way.
 */
const HANDED_OVER_WS_OUTCOMES: Readonly<Record<string, HandedOverOutcome>> = {
    'fallback-within-deadline': {
        outcome: 'committed',
        reason: 'admitted',
        attemptOutcomes: ['not-ready', 'sent'],
        fallbackReason: 'not-ready'
    },
    'receipt-exhausted-fallback': {
        outcome: 'not-handled',
        reason: 'duplicate',
        attemptOutcomes: ['sent', 'sent'],
        fallbackReason: 'receipt-exhausted'
    },
    'unicast-fallback': {
        outcome: 'committed',
        reason: 'admitted',
        attemptOutcomes: ['not-ready', 'sent'],
        fallbackReason: 'not-ready'
    }
};

/**
 * A transport hold the sender's page keeps: every frame of a type, the one message a send returned, or a control
 * type, which holds no data frame of the fixture's.
 */
type PortHold =
    | Readonly<{ kind: 'type'; typeId: string; }>
    | Readonly<{ kind: 'message'; msgId: string; }>
    | Readonly<{ kind: 'control'; controlType: string | undefined; carrier: 'rtc' | 'ws'; }>;

/** A browser session gives a gap up once every renewal interval passed after it opened, unstretched here. */
const SESSION_GIVE_UP_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.reduce(
    (sum, intervalMs) => sum + intervalMs,
    0
);
const HELD_ORIGINAL_MARKERS = ['delivery-reload', 'durable-takeover', 'checkpoint-recovery', 'flush-on-hide'];

const HOLD_MSG_ID_REFERENCE = /^\{resultCache\.(.+)\.value\.msgId\}$/u;

interface AlmReloadAdmissionPayload {
    readonly marker: string | undefined;
    readonly seq: number | undefined;
}

interface AlmReloadSendAdmission {
    readonly message: PortMessage;
    readonly capacityRefused: boolean;
    readonly durable: boolean;
    readonly checkpointed: boolean;
    readonly quotaHeld: boolean;
    readonly storageRefused: boolean;
    readonly rejected: boolean;
}

/** What the page's stores and the payload say of one send before its row exists. */
interface AlmReloadSendStorageVerdict {
    readonly requestedDurability: NonNullable<RallarBlackBoxTestMessagesSendCommand['durability']>;
    readonly durable: boolean;
    readonly checkpointed: boolean;
    readonly quotaHeld: boolean;
    readonly storageRefused: boolean;
    readonly downgraded: boolean;
    readonly cause: 'checkpoint-lag' | 'quota';
    readonly rejected: boolean;
}

interface AlmReloadPortMessageInput extends AlmReloadSendStorageVerdict {
    readonly command: RallarBlackBoxTestMessagesSendCommand;
    readonly payload: AlmReloadAdmissionPayload;
    readonly msgId: string;
    readonly capacityRefused: boolean;
    /** The sender's own RTC origin refuses the room send of a page that read its own leave (D1104). */
    readonly refusedAtOrigin: boolean;
}

/** The page identity a port command answers with. */
interface PortIdentity {
    readonly document: { readonly origin: string; readonly timeOrigin: number; };
    readonly session: { readonly clientId: PortRole; readonly sessionId: string; };
}

/** Controlled external facts prove recipe/control composition, never native storage or transport behavior. */
export class AlmReloadPorts {
    now = 1_000;
    senderDocument = 100;
    /** IndexedDB admission writes per page since its last reset: only a send that opts into a durability writes. */
    readonly writes: Record<PortRole, number> = { sender: 1, receiver: 1, 'recipient-b': 1 };
    /** The lane connects the receiver before recipient-b and the sender, so the receiver creates the group. */
    readonly group: PortGroup = { snapshotVersion: 7, rosterVersion: 4, left: new Set(), owner: 'receiver' };
    readonly inboxAdmitted = new Set<string>();
    readonly messages: PortMessage[] = [];
    readonly handles = new Map<string, PortMessage>();
    readonly holds = new Map<string, PortHold>();
    /** The handles of the sends a recipient page made itself. */
    private readonly memberSendHandles = new Set<string>();
    /** Whether the receiver's connect installed the recording recovery owner on its channel. */
    recoveryOwnerInstalled = false;
    /** The pages whose connect installed the recording track break listener, which alone state a told skip. */
    private readonly trackBreakListeners = new Set<PortRole>();
    private deliveries = 0;
    private readonly volatileSessions: Readonly<Record<PortRole, AlmReloadVolatileSession>> = {
        sender: new AlmReloadVolatileSession(AL_VOLATILE_SESSION_LIMITS),
        receiver: new AlmReloadVolatileSession(AL_VOLATILE_SESSION_LIMITS),
        'recipient-b': new AlmReloadVolatileSession(AL_VOLATILE_SESSION_LIMITS)
    };
    /** A held admission quota fault fails every durable admission of the sender's page; its id names the failure. */
    storageQuotaFaultId: string | undefined = undefined;
    storageFailing = false;
    /** The page's checkpoint store health, stated on its transitions only. */
    checkpointHealth: PortCheckpointHealth = 'healthy';
    /** Whether a held fallback send's RTC leg hands it to WS at all. */
    handsOverHeldFallback = true;
    /** Whether a cancel of a durable send stores its end, which the page then states. */
    storesCancelledEnds = true;
    lastQuotaFaultId = '';
    readonly receiver: RallarBlackBoxTestRuntime;
    readonly recipientB: RallarBlackBoxTestRuntime;
    sender: RallarBlackBoxTestRuntime;
    private absence: { duration: number; release: () => void; } | undefined;
    private entered = Promise.withResolvers<void>();
    private holdNextSleep = false;
    private readonly replacesDocument: boolean;
    private readonly participants: readonly AlmReloadParticipant[];
    private readonly receiverBarrierFaults = new Map<string, readonly RallarBlackBoxTestFaultInjectCommand[]>();
    private readonly publicationLane: AlmReloadPublicationLane;
    private readonly liveArrivals = new AlmReloadLiveArrivals();
    /** This transport fixture has a fixed ready cohort; each connect starts its page's observation clock. */
    private readonly acceptedLayoutSince = new Map<PortRole, number>();

    constructor(replacesDocument: boolean, participants: readonly AlmReloadParticipant[]) {
        this.participants = [...participants];
        this.replacesDocument = replacesDocument;
        this.publicationLane = new AlmReloadPublicationLane({
            clock: { nowMs: () => this.now, setNowMs: (nowMs) => this.now = nowMs },
            submit: (msgIds) => msgIds.forEach((msgId) => this.routeAdmitted(this.findMessage(msgId))),
            settle: (settlement) => this.settleStaged(settlement),
            diagnostics: (event) => recordOutboundDiagnostic(this.sender, event),
            idleLimits: AL_PUBLICATION_STAGE_LIMITS
        });
        this.receiver = this.createRuntime('receiver');
        this.recipientB = this.createRuntime('recipient-b');
        this.sender = this.createRuntime('sender');
    }

    /** Sequential control replay still arms the recipient's actual faults before its paired sender is released. */
    prepareReceiverBarriers(commands: readonly RallarBlackBoxTestCommand[]): void {
        let faults: RallarBlackBoxTestFaultInjectCommand[] = [];
        for (const command of commands) {
            if (command.kind === 'fault.inject') {
                faults.push(command);
            }
            else if (command.kind === 'barrier') {
                this.receiverBarrierFaults.set(command.barrierId, faults);
                faults = [];
            }
        }
    }

    beginAbsence(): Promise<void> {
        this.entered = Promise.withResolvers<void>();
        this.holdNextSleep = true;
        return this.entered.promise;
    }

    finishAbsence(): void {
        assert(this.absence);
        expect(this.absence.duration).toEqual(17_000);
        this.absence.release();
        this.absence = undefined;
    }

    /** The page's lifecycle flush: every unsaved checkpoint row is written at once, unless the quota fault fails it. */
    flushCheckpoints(): void {
        this.writeCheckpoints(this.messages.filter(isUnsavedCheckpoint));
    }

    replaceSenderDocument(): void {
        if (this.replacesDocument) {
            this.senderDocument += 100;
        }
        this.acceptedLayoutSince.delete('sender');
        this.volatileSessions.sender.close();
        this.handles.clear();
        this.holds.clear();
        this.writes.sender = 1;
        for (const message of this.messages.filter(isUnsavedCheckpoint)) {
            message.checkpoint = 'lost';
        }
        this.checkpointHealth = 'healthy';
        this.publicationLane.close();
        this.sender = this.createRuntime('sender');
    }

    private createRuntime(role: PortRole): RallarBlackBoxTestRuntime {
        return createDefaultRallarBlackBoxTestRuntime({
            now: () => this.now,
            sleep: async (duration) => {
                if (!this.holdNextSleep) {
                    await this.publicationLane.advanceTo(this.now + duration, () => false);
                    this.settleCheckpoints();
                    this.settleGapRenewals();
                    return;
                }
                this.holdNextSleep = false;
                const pending = Promise.withResolvers<void>();
                this.absence = { duration, release: pending.resolve };
                this.entered.resolve();
                await pending.promise;
                // The page returns from its absence with every lane opportunity due meanwhile run at its own time.
                await this.publicationLane.advanceTo(this.now + duration, () => false);
            },
            readAlmUsage: async () =>
                this.volatileSessions[role].readUsage(this.now, this.publicationLane.readReport()),
            commandRunner: (command) => this.runPortCommand(role, command)
        });
    }

    private runPortCommand(
        role: PortRole,
        command: RallarBlackBoxTestCommand
    ): RallarBlackBoxTestCommandOutcome | Promise<RallarBlackBoxTestCommandOutcome | undefined> | undefined {
        this.settleCheckpoints();
        this.settleGapRenewals();
        const { document, session } = this.readPortIdentity(role);
        switch (command.kind) {
            case 'http.request':
                return this.requestGroup(role, command);
            case 'rooms.leave':
                return this.leaveRoomPort(role);
            case 'rtc.connect':
                return this.connectPort(role, command, { document, session });
            case 'formation.readiness':
                return this.readFormationReadiness(role);
            case 'health':
                return { status: 'ok', value: { rallar: { document, session } } };
            case 'storage.counters':
                return this.readStorageCounters(role, command.reset === true);
            case 'fault.inject':
                return this.injectFault(command);
            case 'messages.send':
            case 'messages.observe':
            case 'messages.cancel':
            case 'messages.receipts':
            case 'messages.received':
                return this.runMessagesPortCommand(role, command);
            case 'close':
                return this.closePort(role);
            case 'barrier':
                return this.releaseBarrier(role, command.barrierId);
            case 'wait':
                return this.prepareWait(role, command);
            case 'assert':
            case 'loop':
                return undefined; // These acceptance and composite commands execute in the real runtime.
            default:
                throw new Error(`Unexpected external fixture port: ${command.kind}`);
        }
    }

    private readPortIdentity(role: PortRole): PortIdentity {
        const document = { origin: 'https://fixture.test', timeOrigin: role === 'sender' ? this.senderDocument : 50 };
        const participant = this.participants.find((participant) => participant.role === role);
        assert(participant);
        const session = { clientId: role, sessionId: participant.sessionId };
        return { document, session };
    }

    private connectPort(
        role: PortRole,
        command: PortCommand<'rtc.connect'>,
        { document, session }: PortIdentity
    ): RallarBlackBoxTestCommandOutcome {
        this.volatileSessions[role].connect(
            decodeBlackBoxRallarConfigFields(command.rallar ?? {}).almVolatileLimits ??
                AL_VOLATILE_SESSION_LIMITS
        );
        this.acceptedLayoutSince.set(role, this.now);
        if (role === 'receiver') {
            this.recoveryOwnerInstalled = command.rallar?.recoveryOwner === 'record';
        }
        if (command.rallar?.trackBreakListener === 'record') {
            this.trackBreakListeners.add(role);
        }
        else {
            this.trackBreakListeners.delete(role);
        }
        if (role === 'sender') {
            const namedLimits = command.rallar?.almPublicationLimits;
            if (namedLimits === undefined) {
                this.publicationLane.connect(AL_PUBLICATION_STAGE_LIMITS);
            }
            else {
                const limits = decodeAlmReloadPublicationLimits(namedLimits);
                assert(limits.right);
                this.publicationLane.connect(limits.right);
            }
        }
        this.reportStoreRecoveries(role, session.sessionId);
        this.deliverRecoveredOriginals(role);
        return { status: 'ok', value: { document, ...session } };
    }

    /** The page leaves through its own page, so it reads its own member `left` from its leave's answer. */
    private leaveRoomPort(role: PortRole): RallarBlackBoxTestCommandOutcome {
        expect(role).not.toEqual(this.group.owner);
        this.moveRoster(role, true);
        return { status: 'ok', value: { roomId: 'room-alm', memberStatus: 'left' } };
    }

    private closePort(role: PortRole): RallarBlackBoxTestCommandOutcome {
        this.volatileSessions[role].close();
        this.acceptedLayoutSince.delete(role);
        if (role === 'sender') {
            this.publicationLane.close();
        }
        return { status: 'ok', value: { status: 'closed' } };
    }

    /** Advance only the fixture-owned publication clock and unread arrivals; the real runtime judges the wait. */
    private async prepareWait(role: PortRole, command: PortCommand<'wait'>): Promise<undefined> {
        if (command.absent === true) {
            return undefined;
        }
        const runtime = this.toRuntime(role);
        const matched = (): boolean => resolveLatestWaitEvent(runtime.state().events, command.match) !== undefined;
        if (command.match.topic === 'rallar.browser.alm.outbound_diagnostics') {
            const deadline = computeWaitDeadlineEpochMs(command, this.now);
            await this.publicationLane.advanceTo(deadline, matched);
        }
        const typeId = command.match.payloadFields?.['data.typeId'];
        if (command.match.kind === 'message' && typeof typeId === 'string') {
            this.liveArrivals.readUntil(role, typeId, matched);
        }
        return undefined;
    }

    private readFormationReadiness(role: PortRole): RallarBlackBoxTestCommandOutcome {
        const acceptedHeldSinceEpochMs = this.acceptedLayoutSince.get(role);
        assert(acceptedHeldSinceEpochMs !== undefined);
        return {
            status: 'ok',
            value: {
                readyAtEpochMs: this.now,
                hasPendingLayout: false,
                acceptedHeldSinceEpochMs,
                acceptedHeldForMs: this.now - acceptedHeldSinceEpochMs,
                heldReshape: { reading: 'none', readAtEpochMs: this.now },
                formation: {}
            }
        };
    }

    private async releaseBarrier(role: PortRole, barrierId: string): Promise<RallarBlackBoxTestCommandOutcome> {
        if (role === 'sender') {
            for (const fault of this.receiverBarrierFaults.get(barrierId) ?? []) {
                const result = await this.receiver.run(fault);
                assert(result.ok);
            }
        }
        // Control-recipe-barrier.test.ts proves the real control barrier; this owner supplies paired external facts.
        return { status: 'ok', value: { barrierId, outcome: 'released', arrivedAgentIds: [role] } };
    }

    /** Every message port first runs the lane opportunities due by now, as the page's engine would have. */
    private async runMessagesPortCommand(
        role: PortRole,
        command: PortCommand<MessagesPortKind>
    ): Promise<RallarBlackBoxTestCommandOutcome> {
        await this.publicationLane.runDueOpportunities();
        switch (command.kind) {
            case 'messages.send':
                if ('replayOnCarrier' in command) {
                    return this.replay(command);
                }
                if (role !== 'sender') {
                    return this.publishMemberSend(role, command);
                }
                return command.purpose === 'live' ? this.stageLive(command) : this.send(command);
            case 'messages.observe':
                return await this.observe(command);
            case 'messages.cancel':
                return this.cancel(command);
            case 'messages.receipts':
                return this.readReceipts(command);
            case 'messages.received':
                return this.readReceived(role, command);
        }
    }

    /**
     * A recipient page's own send is a WS room publication, a cue: every other page of the room reads it at once and
     * its handle has left the page. It rides no ordering track and holds no receipt, so the sender's model never sees
     * it; a recipient send of any other shape is one this port does not model.
     */
    private publishMemberSend(
        role: PortRole,
        command: RallarBlackBoxTestMessagesSendCommand
    ): RallarBlackBoxTestCommandOutcome {
        assert(command.handleId);
        assert(
            command.carrier === 'ws' && command.ack === 'none' && command.orderingKey === undefined &&
                command.seq === undefined && command.toPeer === undefined && command.recipientPeers === undefined,
            `${command.commandId}: a recipient's send is modelled only as an unordered, unreceipted WS room cue`
        );
        this.memberSendHandles.add(command.handleId);
        const msgId = `port-member-message-${command.handleId}`;
        for (const { role: reader } of this.participants.filter((participant) => participant.role !== role)) {
            this.toRuntime(reader).recordEvent(toMemberMessageEvent(reader, msgId, command));
        }
        return {
            status: 'ok',
            value: { msgId, handleId: command.handleId, carrier: command.carrier, status: 'accepted' }
        };
    }

    private toRuntime(role: PortRole): RallarBlackBoxTestRuntime {
        return role === 'sender' ? this.sender : role === 'receiver' ? this.receiver : this.recipientB;
    }

    private async observe(command: PortCommand<'messages.observe'>): Promise<RallarBlackBoxTestCommandOutcome> {
        if (this.memberSendHandles.has(command.handleId)) {
            const observation = toPortDeliveryObservation(command.handleId, undefined);
            return { status: 'ok', value: { ...observation, state: 'transport-accepted', submitted: true } };
        }
        const message = this.handles.get(command.handleId);
        if (message === undefined) {
            return { status: 'ok', value: toPortDeliveryObservation(command.handleId, message) };
        }
        const reached = (): boolean => {
            const lifecycle = this.readDeliveryLifecycle(message);
            return isALDeliveryTerminal(lifecycle) || command.state.includes(lifecycle.state);
        };
        if (!reached()) {
            assert(command.timeoutMs !== undefined);
            const budgetMs = Math.min(command.timeoutMs, Math.max(0, (command.deadlineEpochMs ?? Infinity) - this.now));
            const expiresAtMs = this.readDeliveryLifecycle(message).expiresAtMs ?? Infinity;
            await this.publicationLane.advanceTo(
                this.now + Math.min(budgetMs, Math.max(0, expiresAtMs - this.now)),
                reached
            );
            this.settleCheckpoints();
            this.settleGapRenewals();
        }
        return { status: reached() ? 'ok' : 'failed', value: toPortDeliveryObservation(command.handleId, message) };
    }

    private cancel(command: PortCommand<'messages.cancel'>): RallarBlackBoxTestCommandOutcome {
        const message = this.handles.get(command.handleId);
        assert(message);
        const terminal = isALDeliveryTerminal(this.readDeliveryLifecycle(message));
        if (!terminal && !this.publicationLane.cancel(message.msgId) && !message.submitted) {
            message.state = 'cancelled';
        }
        // Only the durable lane's stored end is modelled: the one end a recipe waits for before its page closes.
        const durable = message.command.durability === 'local-outbox' && message.durabilityDowngrade === undefined;
        if (!terminal && durable && this.storesCancelledEnds) {
            recordOutboundDiagnostic(this.sender, {
                kind: 'message-end-stored',
                msgId: message.msgId,
                endedReason: 'cancelled',
                landing: 'committed'
            });
        }
        return {
            status: 'ok',
            value: { handleId: command.handleId, state: message.state, submitted: message.submitted }
        };
    }

    private readReceipts(command: PortCommand<'messages.receipts'>): RallarBlackBoxTestCommandOutcome {
        const message = this.handles.get(command.handleId);
        assert(message);
        this.readDeliveryLifecycle(message);
        const value = toPortDeliveryObservation(command.handleId, message);
        this.advanceHeldFallback(message);
        return { status: 'ok', value };
    }

    /**
     * A held fallback send's RTC attempts hand it to WS a moment after admission, and its held WS attempt follows once
     * the WS row commits, a moment later again: each read precedes the next step.
     */
    private advanceHeldFallback(message: PortMessage): void {
        if (
            !this.handsOverHeldFallback || message.command.carrier !== 'rtc-with-ws-fallback' || message.submitted ||
            !this.isHeld(message) || isALDeliveryTerminalState(message.state, message.command.ack ?? 'receiver')
        ) {
            return;
        }
        if (message.carrierFallback === undefined) {
            message.activeCarrier = 'ws';
            message.carrierFallback = {
                from: 'rtc',
                to: 'ws',
                reason: 'not-ready',
                atMs: this.now,
                detail: 'The held RTC leg handed the send over to WS.'
            };
            return;
        }
        message.attemptCarriers = ['rtc', 'ws'];
        message.attemptOutcomes = ['not-ready', 'not-ready'];
    }

    private readReceived(role: PortRole, command: PortCommand<'messages.received'>): RallarBlackBoxTestCommandOutcome {
        this.liveArrivals.read(role, command.typeId, command.absent === true ? undefined : command.count);
        // A command addressed to the server reaches no member of the room; a buffered one has not reached its channel.
        const arrived = this.messages.filter((message) =>
            message.command.typeId === command.typeId && message.submitted && !message.buffered &&
            message.deliveredRecipientRoles.includes(role) && !this.liveArrivals.isUnread(role, message.msgId)
        );
        this.admitReceiverInbox(arrived);
        const observed = arrived.length;
        const absent = command.absent === true;
        const passed = absent ? observed < command.count : observed >= command.count;
        const value: RallarBlackBoxTestMessagesReceivedResultValue = {
            typeId: command.typeId,
            ...(command.msgId === undefined ? {} : { msgId: command.msgId }),
            count: command.count,
            observed,
            absent,
            received: arrived.map((message) => ({
                msgId: message.msgId,
                ...toPortMessageTrace(message),
                transport: message.activeCarrier
            }))
        };
        return { status: passed ? 'ok' : 'failed', value };
    }

    /** The receiver admits a local-inbox arrival to IndexedDB on its own timeline: when its page reads the arrival. */
    private admitReceiverInbox(arrived: readonly PortMessage[]): void {
        for (const message of arrived) {
            if (message.command.durability === 'local-inbox' && !this.inboxAdmitted.has(message.msgId)) {
                this.inboxAdmitted.add(message.msgId);
                this.writes.receiver += 1;
            }
        }
    }

    private readStorageCounters(role: PortRole, reset: boolean): RallarBlackBoxTestCommandOutcome {
        const writes = this.writes[role];
        if (reset) {
            this.writes[role] = 0;
        }
        return {
            status: 'ok',
            value: {
                total: writes * 2,
                byOwner: { 'al-admission': writes, 'al-work': writes },
                byKind: writes === 0 ? {} : { write: writes, 'work-read': writes },
                workProbeCount: 0,
                workNonProbeCount: writes,
                reset
            }
        };
    }

    /** The next page of the sender's session, a reloaded document or a successor page, sends what the last one held. */
    private deliverRecoveredOriginals(role: PortRole): void {
        if (role !== 'sender') {
            return;
        }
        for (const message of this.messages.filter(isHeldOriginal)) {
            this.deliver(message);
        }
    }

    /**
     * Every durable store of the page reports what it restored once its first batch ran, the session inbound store once
     * per carrier lane; the fixture runs it at connect. An outbound store claims the originals the last page held in it.
     */
    private reportStoreRecoveries(role: PortRole, sessionId: string): void {
        if (role !== 'sender') {
            return;
        }
        for (const message of this.messages) {
            this.readDeliveryLifecycle(message);
        }
        const retained = this.messages.filter(isStoredOriginal);
        const durable = retained.filter((message) => message.checkpoint === undefined);
        const checkpointed = retained.filter((message) => message.checkpoint === 'saved');
        const overRtc = (message: PortMessage) => message.command.carrier === 'rtc';
        const stores = [
            { storeId: `browser-session-inbound:${sessionId}/ws`, rows: [] },
            { storeId: `browser-session-inbound:${sessionId}/rtc`, rows: [] },
            {
                storeId: `browser-ws-client:${sessionId}`,
                rows: durable.filter((message) => !overRtc(message))
            },
            { storeId: `browser-rtc-overlay:${sessionId}`, rows: durable.filter(overRtc) },
            {
                storeId: `browser-ws-client-checkpoint:${sessionId}`,
                rows: checkpointed.filter((message) => !overRtc(message))
            },
            { storeId: `browser-rtc-overlay-checkpoint:${sessionId}`, rows: checkpointed.filter(overRtc) }
        ];
        for (const { storeId, rows } of stores) {
            this.reportStoreRecovery(storeId, rows);
        }
    }

    private reportStoreRecovery(storeId: string, rows: readonly PortMessage[]): void {
        this.sender.recordEvent({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.storage',
            payload: {
                data: {
                    kind: 'recovery',
                    storeId,
                    outcome: {
                        kind: 'restored',
                        claimed: rows.filter(isHeldOriginal).length,
                        expired: rows.filter((message) => message.state === 'expired').length
                    }
                }
            }
        });
    }

    /** The checkpoint timer, run on every fixture step and sleep: a row unsaved for one interval is written. */
    private settleCheckpoints(): void {
        this.writeCheckpoints(
            this.messages.filter((message) =>
                isUnsavedCheckpoint(message) &&
                this.now - message.admittedAtMs >= AL_CHECKPOINT_DEFAULT_SETTINGS.intervalMs
            )
        );
    }

    /**
     * A positive wait runs on the real clock, so the fixture states the lag at once: a row admitted while the quota
     * fault fails every write reads its store `delayed`, then `failing` past the bound.
     */
    private reportCheckpointLag(row: PortMessage): void {
        this.reportCheckpointHealth(row, 'delayed');
        this.reportCheckpointHealth(row, 'failing');
    }

    /** One readwrite saves every row it captured, counted as one admission write of the page. */
    private writeCheckpoints(rows: readonly PortMessage[]): void {
        if (rows.length === 0 || this.storageQuotaFaultId !== undefined) {
            return;
        }
        for (const message of rows) {
            message.checkpoint = 'saved';
        }
        this.writes.sender += 1;
        this.reportCheckpointHealth(rows[0], 'healthy');
    }

    /** The checkpoint store of the lane holding the row: a held fallback send has moved to WS, an unheld one has not. */
    private reportCheckpointHealth(row: PortMessage, status: PortCheckpointHealth): void {
        if (status === this.checkpointHealth) {
            return;
        }
        this.checkpointHealth = status;
        const overRtc = row.command.carrier === 'rtc' ||
            (row.command.carrier === 'rtc-with-ws-fallback' && !this.isHeld(row));
        this.sender.recordEvent({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.storage',
            payload: {
                data: {
                    kind: 'health',
                    storeId: `${
                        overRtc ? 'browser-rtc-overlay-checkpoint' : 'browser-ws-client-checkpoint'
                    }:sender-stored-session`,
                    status,
                    lastFailure: status === 'delayed'
                        ? undefined
                        : {
                            cause: 'checkpoint-lag',
                            detail: `The oldest unsaved change passed ${AL_CHECKPOINT_DEFAULT_SETTINGS.lagBoundMs} ms.`
                        },
                    lastRecoveryPointAtMs: undefined
                }
            }
        });
    }

    /** A store's health, stated on its transitions only. */
    private reportStoreHealth(status: 'failing' | 'healthy'): void {
        this.storageFailing = status === 'failing';
        this.sender.recordEvent({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.storage',
            payload: {
                data: {
                    kind: 'health',
                    storeId: 'browser-ws-client:sender-stored-session',
                    status,
                    lastFailure: {
                        cause: 'quota',
                        detail: `QuotaExceededError: Scripted storage quota fault ${this.lastQuotaFaultId}`
                    },
                    lastRecoveryPointAtMs: undefined
                }
            }
        });
    }

    private injectFault(command: RallarBlackBoxTestFaultInjectCommand): RallarBlackBoxTestCommandOutcome {
        if (command.carrier === 'product-socket') {
            throw new Error('The fixture holds no product socket to drop.');
        }
        if (command.carrier === 'storage') {
            if (command.match.owner === 'al-admission') {
                this.storageQuotaFaultId = command.remaining === 0 ? undefined : command.faultId;
                this.lastQuotaFaultId = command.faultId;
                this.writeCheckpoints(this.messages.filter(isUnsavedCheckpoint));
            }
            return { status: 'ok', value: { faultId: command.faultId } };
        }
        if (command.remaining === 0) {
            this.holds.delete(command.faultId);
        }
        else {
            this.holds.set(command.faultId, this.toPortHold(command));
        }
        for (const message of this.messages) {
            if (message.state === 'accepted') {
                this.routeAdmitted(message);
            }
        }
        return { status: 'ok', value: { faultId: command.faultId } };
    }

    private send(command: RallarBlackBoxTestMessagesSendCommand): RallarBlackBoxTestCommandOutcome {
        assert(isJsonRecordValue(command.payload));
        const { message, capacityRefused, durable, checkpointed, quotaHeld, storageRefused, rejected } = this
            .createSendAdmission(command, toAlmReloadAdmissionPayload(command.payload));
        if (!checkpointed && storageRefused && !this.storageFailing) {
            this.reportStoreHealth('failing');
        }
        if (durable && !checkpointed && !quotaHeld && this.storageFailing) {
            this.reportStoreHealth('healthy');
        }
        this.messages.push(message);
        assert(command.handleId);
        this.handles.set(command.handleId, message);
        if (durable && !checkpointed && !quotaHeld) {
            this.writes.sender += 1;
        }
        if (message.checkpoint === 'unsaved' && quotaHeld) {
            this.reportCheckpointLag(message);
        }
        if (command.payload.revision === 'replacement') {
            this.supersedeOldRevisions(command.typeId);
        }
        this.route(message, rejected);
        return {
            status: 'ok',
            value: {
                msgId: message.msgId,
                handleId: command.handleId,
                carrier: command.carrier,
                status: storageRefused ? 'failed' : rejected ? 'rejected' : 'accepted',
                reason: capacityRefused
                    ? 'The volatile session bound refused the admission.'
                    : rejected
                    ? 'Payload exceeds fixture carrier limit'
                    : undefined,
                ...toPortMessageTrace(message)
            }
        };
    }

    /** A replacement revision supersedes every older revision of its type. */
    private supersedeOldRevisions(typeId: RallarBlackBoxTestMessagesSendCommand['typeId']): void {
        for (const prior of this.messages) {
            if (
                prior.command.typeId === typeId && isJsonRecordValue(prior.command.payload) &&
                prior.command.payload.revision === 'old'
            ) {
                prior.state = 'superseded';
            }
        }
    }

    /**
     * A live send meets the first hop's verdicts as any send does; otherwise it stages on the sender's lane, which hands
     * it to the fixture carrier at the lane's opportunity.
     */
    private stageLive(command: RallarBlackBoxTestMessagesSendCommand): RallarBlackBoxTestCommandOutcome {
        const live = toAlmReloadLiveCommand(command);
        const { message } = this.createSendAdmission(live, toAlmReloadAdmissionPayload(live.payload));
        assert(live.handleId);
        message.state = 'submitted';
        this.messages.push(message);
        this.handles.set(live.handleId, message);
        const recipients = this.participants.filter(({ role }) => message.recipientRoles.includes(role));
        const recipientPeerIds = live.recipientPeers === undefined
            ? undefined
            : recipients.map(({ sessionId }) => sessionId);
        const trace = toPortMessageTrace(message);
        if (!this.routeAtFirstHop(message)) {
            const { msgId, activeCarrier: carrier } = message;
            this.publicationLane.stage({ command: live, msgId, traceId: trace.traceId, carrier, recipientPeerIds });
        }
        const status = message.failure?.kind === 'refused' ? 'rejected' : 'accepted';
        const { handleId } = live;
        return {
            status: 'ok',
            value: { msgId: message.msgId, handleId, carrier: live.carrier, status, reason: message.reason, ...trace }
        };
    }

    /** The stage's settlements land on the handle's lifecycle as the browser's delivery registry lands them. */
    private settleStaged(settlement: ALDeliverySettlement): void {
        const message = this.findMessage(settlement.msgId);
        const lifecycle = computeALDeliveryLifecycle(toPortDeliveryLifecycle(message), settlement);
        message.state = lifecycle.state;
        message.failure = lifecycle.evidence.failure;
        message.reason = lifecycle.evidence.reason;
    }

    private findMessage(msgId: string): PortMessage {
        const message = this.messages.find((candidate) => candidate.msgId === msgId);
        assert(message);
        return message;
    }

    /** Derive admission from the current page and room facts before publishing any fixture effects. */
    private createSendAdmission(
        command: RallarBlackBoxTestMessagesSendCommand,
        payload: AlmReloadAdmissionPayload
    ): AlmReloadSendAdmission {
        const msgId = `port-message-${this.messages.length + 1}`;
        const capacityRefused = !this.volatileSessions.sender.admit(command, msgId, this.now);
        const refusedAtOrigin = command.carrier !== 'ws' && this.group.left.has('sender');
        const verdict = this.computeSendStorageVerdict(command, payload, capacityRefused);
        const message = this.createPortMessage({
            ...verdict,
            command,
            payload,
            msgId,
            capacityRefused,
            refusedAtOrigin
        });
        return {
            message,
            capacityRefused,
            durable: verdict.durable,
            checkpointed: verdict.checkpointed,
            quotaHeld: verdict.quotaHeld,
            storageRefused: verdict.storageRefused,
            rejected: verdict.rejected || refusedAtOrigin
        };
    }

    private computeSendStorageVerdict(
        command: RallarBlackBoxTestMessagesSendCommand,
        payload: AlmReloadAdmissionPayload,
        capacityRefused: boolean
    ): AlmReloadSendStorageVerdict {
        const requestedDurability = command.durability ?? 'volatile';
        const durable = requestedDurability !== 'volatile';
        const checkpointed = command.durability === 'local-checkpoint';
        const quotaHeld = this.storageQuotaFaultId !== undefined;
        // The checkpoint tier's send path stores nothing: only a checkpoint lag past its bound makes it unavailable.
        const unavailable = checkpointed ? this.checkpointHealth === 'failing' : quotaHeld;
        const storageRefused = durable && unavailable && command.onStorageUnavailable !== 'volatile';
        const downgraded = durable && unavailable && command.onStorageUnavailable === 'volatile';
        const cause = checkpointed ? 'checkpoint-lag' : 'quota';
        const rejected = payload.marker === 'bounded-rejection' || capacityRefused || storageRefused;
        return { requestedDurability, durable, checkpointed, quotaHeld, storageRefused, downgraded, cause, rejected };
    }

    private createPortMessage(input: AlmReloadPortMessageInput): PortMessage {
        const { command, payload, msgId, capacityRefused, refusedAtOrigin, requestedDurability, cause } = input;
        const { checkpointed, storageRefused, downgraded } = input;
        const rejected = input.rejected || refusedAtOrigin;
        const recipientRoles = resolvePortRecipientRoles(command, this.participants, this.group);
        return {
            command,
            msgId,
            admittedAtMs: this.now,
            checkpoint: checkpointed && !storageRefused && !downgraded ? 'unsaved' : undefined,
            state: storageRefused ? 'failed' : rejected ? 'rejected' : payload.seq === 300 ? 'queued' : 'accepted',
            submitted: false,
            activeCarrier: command.carrier === 'ws' ? 'ws' : 'rtc',
            recipientRoles,
            deliveredRecipientRoles: [],
            receiptEvidence: createInitialPortReceiptEvidence(
                command,
                this.participants.filter((participant) => recipientRoles.includes(participant.role)),
                this.group.owner
            ),
            buffered: false,
            deliveredIndex: undefined,
            gapRequests: [],
            gapRevealedAtMs: undefined,
            givenUp: false,
            rosterVersion: this.group.rosterVersion,
            floor: toPortFloor(command.minSnapshotVersion, this.group.snapshotVersion),
            attemptCarriers: [],
            attemptOutcomes: [],
            relayRejection: undefined,
            failure: capacityRefused
                ? { kind: 'refused', reason: 'capacity' }
                : refusedAtOrigin
                ? { kind: 'refused', reason: 'unauthorized' }
                : storageRefused
                ? { kind: 'storage-unavailable', cause }
                : undefined,
            carrierFallback: undefined,
            reason: undefined,
            durabilityDowngrade: downgraded ? { requested: requestedDurability, cause } : undefined
        };
    }

    private route(message: PortMessage, rejected: boolean): void {
        const { command } = message;
        const handedOver = isJsonRecordValue(command.payload)
            ? HANDED_OVER_WS_OUTCOMES[String(command.payload.marker)]
            : undefined;
        if (this.routeAtFirstHop(message)) {
            return;
        }
        if (isJsonRecordValue(command.payload) && command.payload.seq === 300) {
            this.refuseGappedSend(message);
        }
        else if (handedOver !== undefined) {
            this.handOver(message, handedOver);
        }
        else if (!rejected) {
            this.routeAdmitted(message);
        }
    }

    /**
     * The first hop's verdicts that keep a send from the room's carriers: it refuses a fenced sender, holds a send above
     * its snapshot floor, and keeps a command addressed to the server. False when none applies.
     */
    private routeAtFirstHop(message: PortMessage): boolean {
        if (this.group.left.has('sender') && message.activeCarrier === 'ws') {
            this.refuseFenced(message);
        }
        else if (message.floor !== undefined && message.floor > this.group.snapshotVersion) {
            this.refuseNotYetInSync(message);
        }
        else if (message.command.toPeer === 'server') {
            this.acknowledgeByServer(message);
        }
        else {
            return false;
        }
        return true;
    }

    /** A held frame stays with its page; an ordered frame behind a held one is buffered at the receiver; the rest deliver. */
    private routeAdmitted(message: PortMessage): void {
        if (this.isHeld(message)) {
            return;
        }
        const held = this.findHeldPredecessor(message);
        if (held !== undefined) {
            this.bufferBehindGap(message, held);
            return;
        }
        this.deliver(message);
    }

    /** The earlier sequence of the message's ordering track that its sender still holds, if any. */
    private findHeldPredecessor(message: PortMessage): PortMessage | undefined {
        const { orderingKey, seq } = message.command;
        if (orderingKey === undefined || seq === undefined) {
            return undefined;
        }
        return this.messages.find((candidate) =>
            candidate.command.orderingKey === orderingKey && candidate.command.seq !== undefined &&
            candidate.command.seq < seq && !candidate.submitted && !candidate.givenUp && this.isHeld(candidate)
        );
    }

    /**
     * The hop reads the gap and, once per arrival that reveals it, NACKs the range of the held sequence: one hint per
     * revealing message, whatever controls that arrival raises, which the sender admits as `committed`. Each requester
     * of the gap reports it as its request numbered 1. The revealing frame waits at the receiver for the gap to close.
     */
    private bufferBehindGap(message: PortMessage, held: PortMessage): void {
        message.submitted = true;
        message.buffered = true;
        message.state = 'transport-accepted';
        this.recordSenderNack(message, 'committed');
        held.gapRevealedAtMs ??= this.now;
        for (const requester of toPortGapRequesters(held)) {
            this.admitGapRequest(held, requester, 1);
        }
    }

    /**
     * The requesters' gap timers, run on every fixture step and sleep: a sequence still missing is asked for again
     * after each renewal interval, unstretched, as a receiver that draws no stretch renews it.
     */
    private settleGapRenewals(): void {
        for (const held of this.messages) {
            let dueAtMs = held.gapRevealedAtMs;
            for (let requestNumber = AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER; dueAtMs !== undefined; requestNumber += 1) {
                const delayMs = computeALGapRenewalDelayMs(requestNumber, 1);
                dueAtMs = delayMs === undefined ? undefined : dueAtMs + delayMs;
                if (dueAtMs === undefined || dueAtMs > this.now) {
                    break;
                }
                for (const requester of toPortGapRequesters(held)) {
                    this.admitGapRequest(held, requester, requestNumber);
                }
            }
            this.giveUpSessionGap(held);
        }
    }

    /**
     * Over RTC each receiver is a browser session that gives a missing message up once every renewal interval passed
     * after the gap opened, unstretched, and hands on the successors it held behind it. The model gives up only once a
     * request found the sender's repair budget spent: its clock jumps past every interval before a repair that is
     * still owed lands, which a page does not see. Over WS the server orders the track and keeps waiting. Each receiver
     * still in the room tells its app the skip, which only a page whose connect installed the recording listener states.
     */
    private giveUpSessionGap(held: PortMessage): void {
        const { gapRevealedAtMs } = held;
        if (
            gapRevealedAtMs === undefined || held.givenUp || held.submitted || held.command.carrier === 'ws' ||
            !held.gapRequests.some((request) => request.outcome === 'exhausted') ||
            this.now < gapRevealedAtMs + SESSION_GIVE_UP_MS
        ) {
            return;
        }
        held.givenUp = true;
        for (const role of held.recipientRoles) {
            if (this.trackBreakListeners.has(role) && !this.group.left.has(role)) {
                this.recordToldGiveUp(role, held);
            }
        }
        this.releaseBuffered(held);
    }

    private recordToldGiveUp(role: PortRole, held: PortMessage): void {
        const { orderingKey, seq } = held.command;
        this.toRuntime(role).recordEvent({
            kind: 'diagnostic',
            topic: ALM_TOLD_SKIP_TOPIC,
            payload: {
                data: {
                    orderingKey,
                    senderId: 'sender',
                    epoch: 0,
                    fromSeq: seq,
                    throughSeq: seq,
                    reason: 'gave-up',
                    carrier: 'rtc'
                }
            }
        });
    }

    /**
     * The budget is per requester: the send's stated `maxRepairs`, or the product's, which no requester's requests
     * outnumber. A number its requester already sent charges nothing (D573), as a later arrival's report of the same gap
     * does; one past the budget commits the end of the message and settles it `skipped` as `repair-exhausted`, once; a
     * message delivered or settled is missing no more, so no later request is served.
     */
    private admitGapRequest(held: PortMessage, requester: PortGapRequest['requester'], requestNumber: number): void {
        const own = held.gapRequests.filter((request) => request.requester === requester);
        if (
            held.submitted || held.failure !== undefined ||
            own.some((request) => request.requestNumber === requestNumber)
        ) {
            return;
        }
        const outcome = own.length >= (held.command.maxRepairs ?? Infinity) ? 'exhausted' : 'repaired';
        held.gapRequests.push({ requester, requestNumber, outcome });
        this.recordRepairDispatch(held);
        if (outcome === 'exhausted') {
            held.state = 'failed';
            held.failure = { kind: 'skipped', reason: 'repair-exhausted' };
        }
    }

    /**
     * The hint served, or the exhausting request's commit that ends the message, stated before its settlement: the held
     * message's repair commit, stated as the sender's own commit while the hold stands.
     */
    private recordRepairDispatch(held: PortMessage): void {
        recordOutboundDiagnostic(this.sender, {
            kind: 'commit-phases',
            lane: 'durable',
            senderId: 'sender',
            msgId: held.msgId,
            typeId: held.command.typeId,
            origin: 'repair',
            readDurationMs: 0,
            readOperationCount: 0,
            commitDurationMs: 0,
            commitOutcome: 'committed',
            commitAttemptCount: 1,
            ...toPortMessageTrace(held)
        });
    }

    /** The receiver's channel reads the released sequence, then every buffered successor the gap no longer holds back. */
    private releaseBuffered(delivered: PortMessage): void {
        const orderingKey = delivered.command.orderingKey;
        if (orderingKey === undefined) {
            return;
        }
        const successors = this.messages
            .filter((candidate) => candidate.command.orderingKey === orderingKey && candidate.buffered)
            .sort((left, right) => (left.command.seq ?? 0) - (right.command.seq ?? 0));
        for (const successor of successors) {
            if (isALDeliveryTerminal(this.readDeliveryLifecycle(successor))) {
                continue;
            }
            if (this.findHeldPredecessor(successor) !== undefined) {
                return;
            }
            successor.buffered = false;
            if (successor.command.carrier !== 'ws') {
                this.recordBufferedRelease(orderingKey, successor);
            }
            this.recordReceiverMessage(successor);
            this.acknowledgeDelivered(successor);
        }
    }

    /**
     * The claim that released one buffered sequence of the track `<ordering key>:<sender>:0`; it names no message.
     * Over WS the relay is the hop that buffers and releases, out of the receiver page's sight, so none is stated there.
     */
    private recordBufferedRelease(orderingKey: string, successor: PortMessage): void {
        recordInboundDiagnostic(this.receiver, {
            kind: 'claim-settled',
            lane: 'durable',
            workerId: 'receiver-inbound',
            effectId: `release:${encodeURIComponent(`${orderingKey}:sender:0`)}:${successor.command.seq}`,
            msgId: null,
            typeId: null,
            subjectMsgId: null,
            payloadKind: 'release-buffered',
            durationMs: 0,
            attempts: 1,
            outcome: 'completed',
            queueWaitMs: 0,
            dueAtMs: this.now,
            batchStartedAtMs: this.now,
            startedAtMs: this.now,
            traceId: null,
            corrId: null
        });
    }

    /** Delivered with an attempt on each carrier; the receiver states its verdict on the WS copy. */
    private handOver(message: PortMessage, handedOver: HandedOverOutcome): void {
        message.activeCarrier = 'ws';
        message.attemptCarriers = ['rtc', 'ws'];
        message.attemptOutcomes = handedOver.attemptOutcomes;
        message.carrierFallback = {
            from: 'rtc',
            to: 'ws',
            reason: handedOver.fallbackReason,
            atMs: this.now,
            detail: 'The RTC leg handed the send over to WS.'
        };
        this.deliver(message);
        recordInboundDiagnostic(this.receiver, {
            kind: 'admission-outcome',
            workerId: 'receiver-inbound',
            msgId: message.msgId,
            typeId: message.command.typeId,
            carrier: 'ws',
            outcome: handedOver.outcome,
            reason: handedOver.reason,
            fromPeerId: 'sender',
            ...toPortMessageTrace(message)
        });
    }

    /** The server keeps a command addressed to itself and answers it with its own ACK; no member receives it. */
    private acknowledgeByServer(message: PortMessage): void {
        message.submitted = true;
        message.state = 'transport-accepted';
        this.completeReceipt(message, ['server-peer']);
    }

    /**
     * The first hop's snapshot is below the send's floor. Over RTC the receiver is that hop: it refuses the copy, writes
     * nothing and states the refusal, and its NACK is committed at the sender. Over WS the server is, out of the receiver
     * page's sight: it retains the copy, and its advisory NACK reaches a sender that leaves it not handled. Either way
     * the copy waits for a roster move to reach the floor.
     */
    private refuseNotYetInSync(message: PortMessage): void {
        if (message.command.carrier === 'ws') {
            this.recordSenderNack(message, 'not-handled');
            return;
        }
        this.recordSenderNack(message, 'committed');
        recordInboundDiagnostic(this.receiver, {
            kind: 'admission-outcome',
            workerId: 'receiver-inbound',
            msgId: message.msgId,
            typeId: message.command.typeId,
            carrier: 'rtc',
            outcome: 'rejected',
            reason: 'not-yet-in-sync: Awaiting the required room snapshot version',
            fromPeerId: 'sender',
            ...toPortMessageTrace(message)
        });
    }

    /**
     * The WS server finds the sender no longer an active member at or beyond the send's roster: it refuses the send,
     * and its NACK settles the handle rejected by the trusted server. Over RTC the sender's own room authority refused
     * the send at its admission.
     */
    private refuseFenced(message: PortMessage): void {
        expect(message.command.carrier).toEqual('ws');
        const rejection: ALDeliveryRelayRejection = { relay: 'trusted-server', reason: 'membership-fenced' };
        this.recordSenderNack(message, 'committed');
        message.state = 'rejected';
        message.failure = { kind: 'relay-rejected', rejection };
        message.relayRejection = rejection;
    }

    private recordSenderNack(message: PortMessage, outcome: 'committed' | 'not-handled'): void {
        recordOutboundDiagnostic(this.sender, {
            kind: 'control-admission',
            msgId: `${message.msgId}-nack`,
            typeId: AL_CONTROL_NACK_TYPE_ID,
            targetMsgId: message.msgId,
            outcome,
            reason: 'none',
            admission: 'direct',
            ...toPortControlTrace(message, `${message.msgId}-nack`),
            durationMs: 0,
            turnWaitMs: 0
        });
    }

    /**
     * A read returns the group's versions; a leave or a rejoin moves both, which may lift a waiting send's floor. The
     * owner's own leave is refused, as the server refuses the last active owner's, and moves nothing.
     */
    private requestGroup(role: PortRole, command: PortCommand<'http.request'>): RallarBlackBoxTestCommandOutcome {
        const { method, body } = command.request;
        if (method === 'GET') {
            const { snapshotVersion, rosterVersion } = this.group;
            return { status: 'ok', value: { status: 200, body: { group: { snapshotVersion, rosterVersion } } } };
        }
        const leaves = method === 'PUT' && isJsonRecordValue(body) && body.status === 'left';
        if (leaves && role === this.group.owner) {
            return {
                status: 'failed',
                value: { status: 403 },
                error: {
                    code: 'RALLAR_BLACK_BOX_HTTP_STATUS_NOT_ACCEPTED',
                    message: 'http.request received status 403; the last active owner cannot leave the group.'
                }
            };
        }
        if (method === 'PUT' && isJsonRecordValue(body)) {
            this.moveRoster(role, leaves);
        }
        return { status: 'ok', value: { status: 200 } };
    }

    private moveRoster(role: PortRole, leaves: boolean): void {
        if (this.group.left.has(role) === leaves) {
            return;
        }
        if (leaves) {
            this.group.left.add(role);
        }
        else {
            this.group.left.delete(role);
        }
        this.group.snapshotVersion += 1;
        this.group.rosterVersion += 1;
        for (const message of this.messages.filter((candidate) => this.isFloorLifted(candidate))) {
            this.resolveKeptSendRecipients(message);
            this.deliver(message);
        }
    }

    /** The WS server admits the send it kept against the roster that lifted its floor, so it expects that roster. */
    private resolveKeptSendRecipients(message: PortMessage): void {
        if (message.activeCarrier !== 'ws') {
            return;
        }
        const recipientRoles = resolvePortRecipientRoles(message.command, this.participants, this.group);
        message.recipientRoles = recipientRoles;
        message.receiptEvidence = createInitialPortReceiptEvidence(
            message.command,
            this.participants.filter((participant) => recipientRoles.includes(participant.role)),
            this.group.owner
        );
    }

    /** A send its floor held back, which the WS server it waits at, or the RTC sender's retry, now delivers. */
    private isFloorLifted(message: PortMessage): boolean {
        return message.floor !== undefined && !message.submitted && message.state !== 'rejected' &&
            message.floor <= this.group.snapshotVersion;
    }

    /**
     * The first hop refuses a send past the repair window: over WS the relay NACKs the sender, which commits it as the
     * word of its trusted server (R-S2c-ii-5); over RTC the receiver refuses it.
     */
    private refuseGappedSend(message: PortMessage): void {
        if (message.command.carrier === 'ws') {
            this.recordSenderNack(message, 'committed');
            return;
        }
        recordInboundDiagnostic(this.receiver, {
            kind: 'admission-outcome',
            workerId: 'receiver-inbound',
            msgId: message.msgId,
            typeId: message.command.typeId,
            carrier: 'rtc',
            outcome: 'not-handled',
            reason: 'resync-required',
            fromPeerId: 'sender',
            ...toPortMessageTrace(message)
        });
        if (this.recoveryOwnerInstalled) {
            this.recordRecoveryOwnerInvocation(message);
        }
    }

    /** The receiver's channel owner is invoked once with the track's cursor and the browser states it on the storage port. */
    private recordRecoveryOwnerInvocation(message: PortMessage): void {
        this.receiver.recordEvent({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.storage',
            payload: {
                data: {
                    kind: 'recovery-owner-invoked',
                    orderingKey: message.command.orderingKey,
                    senderId: 'sender',
                    epoch: 0,
                    lastContiguousSeq: 1,
                    expectedSeq: 2,
                    observedSeq: message.command.seq,
                    carrier: 'rtc'
                }
            }
        });
    }

    /** The receiver's one inbound identity refuses the replayed copy as a duplicate, so nothing more is delivered. */
    private replay(
        { replayOnCarrier: replay }: RallarBlackBoxTestMessagesReplayCommand
    ): RallarBlackBoxTestCommandOutcome {
        const original = this.handles.get(replay.handleId);
        assert(original);
        recordInboundDiagnostic(this.receiver, {
            kind: 'admission-outcome',
            workerId: 'receiver-inbound',
            msgId: original.msgId,
            typeId: original.command.typeId,
            carrier: replay.carrier,
            outcome: 'not-handled',
            reason: 'duplicate',
            fromPeerId: 'sender',
            ...toPortMessageTrace(original)
        });
        return {
            status: 'ok',
            value: { handleId: replay.handleId, msgId: original.msgId, carrier: replay.carrier, verdict: 'admitted' }
        };
    }

    /** Over RTC the receiver's hop ACK reaches the sender, whose outbound owner commits it as the product does. */
    private admitReceiverAck(message: PortMessage): void {
        recordOutboundDiagnostic(this.sender, {
            kind: 'control-admission',
            msgId: `${message.msgId}-ack`,
            typeId: AL_CONTROL_ACK_TYPE_ID,
            targetMsgId: message.msgId,
            outcome: 'committed',
            reason: 'none',
            admission: 'direct',
            ...toPortControlTrace(message, `${message.msgId}-ack`),
            durationMs: 0,
            turnWaitMs: 0
        });
    }

    /** Over WS admission precedes completion; a missing logical recipient leaves the admitted receipt pending. */
    private admitServerReceipts(message: PortMessage): void {
        for (const phase of ['admitted', 'complete'] as const) {
            if (phase === 'complete' && message.state !== 'acknowledged') {
                return;
            }
            recordOutboundDiagnostic(this.sender, {
                kind: 'control-admission',
                msgId: `${message.msgId}-receipt-${phase}`,
                typeId: 'al.control.receipt.v1',
                targetMsgId: message.msgId,
                outcome: 'committed',
                reason: 'none',
                phase,
                admission: 'direct',
                ...toPortControlTrace(message, `${message.msgId}-receipt-${phase}`),
                durationMs: 0,
                turnWaitMs: 0
            });
        }
    }

    private isHeld(message: PortMessage): boolean {
        return [...this.holds.values()].some((hold) =>
            hold.kind === 'type'
                ? hold.typeId === message.command.typeId
                : hold.kind === 'message' && hold.msgId === message.msgId
        );
    }

    /**
     * The browser adapter resolves a `match.msgId` token against the recipe's result cache before it arms the fault;
     * this port reads the same identity from the send the token names.
     */
    private toPortHold(command: RallarBlackBoxTestTransportFaultInjectCommand): PortHold {
        const { match } = command;
        if ('msgId' in match && typeof match.msgId === 'string') {
            const sendCommandId = HOLD_MSG_ID_REFERENCE.exec(match.msgId)?.[1];
            const sent = this.messages.find((message) => message.command.commandId === sendCommandId);
            assert(sent);
            return { kind: 'message', msgId: sent.msgId };
        }
        return 'typeId' in match && typeof match.typeId === 'string'
            ? { kind: 'type', typeId: match.typeId }
            : {
                kind: 'control',
                controlType: 'controlType' in match ? match.controlType : undefined,
                carrier: command.carrier === 'ws' ? 'ws' : 'rtc'
            };
    }

    private deliver(message: PortMessage): void {
        if (isALDeliveryTerminal(this.readDeliveryLifecycle(message))) {
            return;
        }
        message.submitted = true;
        message.state = 'transport-accepted';
        this.recordReceiverMessage(message);
        this.acknowledgeDelivered(message);
        this.releaseBuffered(message);
    }

    /**
     * The delivered copy's acknowledgement, unless a fault holds it: the receiver's hop ACK over RTC, the server's
     * receipts over WS. A released copy is acknowledged the same way: over RTC by the release
     * (`computeBufferedAcknowledgements`), over WS by its recipient once the server's re-check sends the held row on.
     */
    private acknowledgeDelivered(message: PortMessage): void {
        const ackHeld = [...this.holds.values()].some((hold) =>
            hold.kind === 'control' && hold.controlType === 'ack' && hold.carrier === message.activeCarrier
        );
        if (ackHeld) {
            return;
        }
        this.completeReceipt(
            message,
            this.participants.filter((participant) => message.deliveredRecipientRoles.includes(participant.role))
                .map((participant) => participant.sessionId)
        );
        if (message.activeCarrier === 'rtc') {
            this.admitReceiverAck(message);
        }
        // S3a: a send that names no ack is receipted by default; only an explicit `none` ends at transport acceptance.
        else if (message.command.ack !== 'none') {
            this.admitServerReceipts(message);
        }
    }

    /** Reads and retains the canonical deadline transition before any observer or delivery owner acts. */
    private readDeliveryLifecycle(message: PortMessage): ALDeliveryLifecycle {
        const lifecycle = computeALDeliveryDeadline(toPortDeliveryLifecycle(message), this.now);
        if (lifecycle.state === 'expired' && message.state !== 'expired' && !message.submitted) {
            this.recordHeldSendExpired(message, lifecycle.expiresAtMs ?? this.now);
        }
        message.state = lifecycle.state;
        message.failure = lifecycle.evidence.failure;
        message.reason = lifecycle.evidence.reason;
        return lifecycle;
    }

    /** The sender's browser lane states a send it held to the deadline, as its watch does once the deadline passes. */
    private recordHeldSendExpired(message: PortMessage, deadlineAtMs: number): void {
        recordOutboundDiagnostic(this.sender, {
            kind: 'held-send-expired',
            lane: resolveALOutboundStoreDurability(message.command.durability ?? 'volatile'),
            msgId: message.msgId,
            effectKind: 'send-prepared',
            deadlineAtMs,
            ...toPortMessageTrace(message)
        });
    }

    private completeReceipt(message: PortMessage, acknowledgedPeerIds: readonly string[]): void {
        if (message.command.ack === 'none') {
            return;
        }
        const lifecycle = computePortAcknowledgement(
            message,
            toCompletedPortReceiptEvidence(message, acknowledgedPeerIds),
            this.now
        );
        message.receiptEvidence = lifecycle.evidence;
        message.state = lifecycle.state;
    }

    /** Every recipient still in the group reads the arrival, with the roster its room target carried. */
    private recordReceiverMessage(message: PortMessage): void {
        this.deliveries += 1;
        message.deliveredIndex = this.deliveries;
        const deliveredRecipientRoles = message.recipientRoles.filter((role) => !this.group.left.has(role));
        for (const role of deliveredRecipientRoles) {
            const recipient = role === 'receiver' ? this.receiver : this.recipientB;
            const record = (): void => recipient.recordEvent(toReceiverMessageEvent(message));
            if (message.command.purpose === 'live') {
                this.liveArrivals.hold({ role, typeId: message.command.typeId, msgId: message.msgId, record });
            }
            else {
                record();
            }
        }
        message.deliveredRecipientRoles = deliveredRecipientRoles;
    }
}

/** A member's own publication as another page's channel records it. */
function toMemberMessageEvent(
    reader: PortRole,
    msgId: string,
    command: RallarBlackBoxTestMessagesSendCommand
): RallarBlackBoxTestRuntimeEventInput {
    return {
        kind: 'message',
        connection: reader === 'sender' ? 'almConformanceSender' : 'almConformanceReceiver',
        topic: 'typed',
        payload: { data: { msgId, typeId: command.typeId, transport: 'ws', payload: command.payload } }
    };
}

/** The arrival as the recipient's page records it, with the roster its room target carried. */
function toReceiverMessageEvent(message: PortMessage): RallarBlackBoxTestRuntimeEventInput {
    return {
        kind: 'message',
        connection: 'almConformanceReceiver',
        topic: 'typed',
        payload: {
            data: {
                msgId: message.msgId,
                typeId: message.command.typeId,
                rosterVersion: message.rosterVersion,
                transport: message.activeCarrier,
                payload: message.command.payload,
                ...toPortMessageTrace(message)
            }
        }
    };
}

/** A page's AL outbound diagnostic, typed as the runtime states it so the double keeps the production shape. */
function recordOutboundDiagnostic(page: RallarBlackBoxTestRuntime, event: ALOutboundRuntimeDiagnosticsEvent): void {
    page.recordEvent({
        kind: 'diagnostic',
        topic: 'rallar.browser.alm.outbound_diagnostics',
        payload: { data: event }
    });
}

/** A page's AL inbound diagnostic, typed as the runtime states it so the double keeps the production shape. */
function recordInboundDiagnostic(page: RallarBlackBoxTestRuntime, event: ALInboundRuntimeDiagnosticsEvent): void {
    page.recordEvent({ kind: 'diagnostic', topic: 'rallar.browser.alm.inbound_diagnostics', payload: { data: event } });
}

/** A port message carries no actions, so it starts its own correlation under one literal trace. */
function toPortMessageTrace(message: PortMessage): ALMessageTrace {
    return { traceId: `trace-${message.msgId}`, corrId: message.msgId };
}

/** A control travels under the trace of the message it answers and correlates under its own id. */
function toPortControlTrace(message: PortMessage, controlMsgId: string): ALMessageTrace {
    return { traceId: toPortMessageTrace(message).traceId, corrId: controlMsgId };
}

/** The floor a send states, resolved against the snapshot its sender held when it sent. */
function toPortFloor(
    floor: RallarBlackBoxTestMessagesSendCommand['minSnapshotVersion'],
    snapshotVersion: number
): number | undefined {
    if (floor === undefined) {
        return undefined;
    }
    return 'absolute' in floor ? floor.absolute : snapshotVersion + floor.aboveCurrentBy;
}

/** Read the held lifecycle before the fixture advances its next carrier attempt. */
function toPortDeliveryObservation(
    handleId: string,
    message: PortMessage | undefined
): BlackBoxRallarDeliveryObservation {
    return {
        handleId,
        state: message?.state ?? 'unobservable',
        submitted: message?.submitted ?? false,
        receiptMode: message?.receiptEvidence.receiptMode,
        confirmedHopPeerIds: message?.receiptEvidence.confirmedHopPeerIds ?? [],
        unconfirmedHopPeerIds: message?.receiptEvidence.unconfirmedHopPeerIds ?? [],
        expectedRecipientPeerIds: message?.receiptEvidence.expectedRecipientPeerIds ?? [],
        confirmedRecipientPeerIds: message?.receiptEvidence.confirmedRecipientPeerIds ?? [],
        unconfirmedRecipientPeerIds: message?.receiptEvidence.unconfirmedRecipientPeerIds ?? [],
        refusedRecipientPeerIds: message?.receiptEvidence.refusedRecipientPeerIds ?? [],
        outsideAudienceRecipientPeerIds: message?.receiptEvidence.outsideAudienceRecipientPeerIds ?? [],
        attempts: message?.attemptCarriers.length ?? 0,
        attemptCarriers: message?.attemptCarriers ?? [],
        attemptOutcomes: message?.attemptOutcomes ?? [],
        attemptRefusalReasons: [],
        relayRejection: message?.relayRejection,
        carrierFallback: message?.carrierFallback,
        durabilityDowngrade: message?.durabilityDowngrade,
        failure: message?.failure,
        reason: message?.reason,
        backpressured: false,
        enqueued: message !== undefined && (message.command.durability ?? 'volatile') !== 'volatile' &&
            message.durabilityDowngrade === undefined && message.state !== 'failed'
    };
}

/** A durable original a page held when it ended, a reloaded document's or an ended owner page's, that its page saved. */
function isHeldOriginal(message: PortMessage): boolean {
    return isStoredOriginal(message) && !isALDeliveryTerminal(toPortDeliveryLifecycle(message));
}

/** The saved row inventory remains available to report expired retirement as well as live claims. */
function isStoredOriginal(message: PortMessage): boolean {
    const marker = isJsonRecordValue(message.command.payload) ? message.command.payload.marker : undefined;
    return HELD_ORIGINAL_MARKERS.includes(String(marker)) && !message.submitted && message.checkpoint !== 'lost';
}

function isUnsavedCheckpoint(message: PortMessage): boolean {
    return message.checkpoint === 'unsaved';
}

/** Admission reads only these typed facts from the opaque recipe payload. */
function toAlmReloadAdmissionPayload(
    payload: RallarBlackBoxTestMessagesSendCommand['payload']
): AlmReloadAdmissionPayload {
    assert(isJsonRecordValue(payload));
    return {
        marker: typeof payload.marker === 'string' ? payload.marker : undefined,
        seq: typeof payload.seq === 'number' ? payload.seq : undefined
    };
}

/** Over RTC each receiver orders the track and requests its own gaps; over WS the server does, for all of them. */
function toPortGapRequesters(held: PortMessage): readonly PortGapRequest['requester'][] {
    return held.activeCarrier === 'ws' ? ['server'] : held.recipientRoles;
}

function resolvePortRecipientRoles(
    command: RallarBlackBoxTestMessagesSendCommand,
    participants: readonly AlmReloadParticipant[],
    group: PortGroup
): readonly PortRole[] {
    if (command.toPeer === 'server') {
        return [];
    }
    return participants.filter((participant) => {
        const role = participant.role;
        if (role === 'sender' || group.left.has(role)) {
            return false;
        }
        if (command.toPeer === 'receiver') {
            return role === command.toPeer;
        }
        if (command.recipientPeers !== undefined) {
            return command.recipientPeers.some((recipientRole) => recipientRole === role);
        }
        if (command.recipientPrincipalIds !== undefined) {
            return command.recipientPrincipalIds.includes(participant.principalId);
        }
        return command.scope !== 'principal' || participant.principalId === command.principalId;
    }).map((participant) => participant.role);
}

function createInitialPortReceiptEvidence(
    command: RallarBlackBoxTestMessagesSendCommand,
    recipients: readonly AlmReloadParticipant[],
    owner: PortRole
): ALDeliveryReceiptEvidence {
    const receiptRecipients = command.ack === 'group-leader'
        ? recipients.filter((participant) => participant.role === owner)
        : recipients;
    const expectedRecipientPeerIds = command.ack === 'none'
        ? []
        : command.toPeer === 'server'
        ? ['server-peer']
        : receiptRecipients.map((participant) => participant.sessionId);
    return {
        receiptMode: undefined,
        confirmedHopPeerIds: [],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds,
        confirmedRecipientPeerIds: [],
        unconfirmedRecipientPeerIds: expectedRecipientPeerIds,
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: []
    };
}

function toCompletedPortReceiptEvidence(
    message: PortMessage,
    acknowledgedPeerIds: readonly string[]
): ALDeliveryReceiptEvidence {
    const confirmedRecipientPeerIds = message.receiptEvidence.expectedRecipientPeerIds.filter((peerId) =>
        acknowledgedPeerIds.includes(peerId)
    );
    return {
        ...message.receiptEvidence,
        receiptMode: message.command.ack === 'group-leader' ? 'leader' : 'receiver',
        confirmedHopPeerIds: message.activeCarrier === 'rtc' && message.command.toPeer === undefined
            ? message.deliveredRecipientRoles.slice(0, 1)
            : [],
        confirmedRecipientPeerIds,
        unconfirmedRecipientPeerIds: message.receiptEvidence.expectedRecipientPeerIds.filter((peerId) =>
            !confirmedRecipientPeerIds.includes(peerId)
        )
    };
}

function computePortAcknowledgement(
    message: PortMessage,
    receiptEvidence: ALDeliveryReceiptEvidence,
    atMs: number
): ALDeliveryLifecycle {
    const mode = receiptEvidence.receiptMode;
    assert(mode !== undefined);
    return computeALDeliveryLifecycle(toPortDeliveryLifecycle(message), {
        kind: 'acknowledgement',
        msgId: message.msgId,
        carrier: message.activeCarrier,
        atMs,
        mode,
        confirmedHopPeerIds: receiptEvidence.confirmedHopPeerIds,
        unconfirmedHopPeerIds: receiptEvidence.unconfirmedHopPeerIds,
        expectedRecipientPeerIds: receiptEvidence.expectedRecipientPeerIds,
        confirmedRecipientPeerIds: receiptEvidence.confirmedRecipientPeerIds,
        unconfirmedRecipientPeerIds: receiptEvidence.unconfirmedRecipientPeerIds,
        refusedRecipientPeerIds: receiptEvidence.refusedRecipientPeerIds,
        outsideAudienceRecipientPeerIds: receiptEvidence.outsideAudienceRecipientPeerIds,
        complete: receiptEvidence.unconfirmedRecipientPeerIds.length === 0,
        traceId: toPortMessageTrace(message).traceId
    });
}

/** Translate retained fixture facts once for acknowledgement, deadline and terminal policy. */
function toPortDeliveryLifecycle(message: PortMessage): ALDeliveryLifecycle {
    const previous = createInitialALDeliveryLifecycle({
        msgId: message.msgId,
        typeId: message.command.typeId,
        ackMode: message.command.ack ?? 'receiver',
        receiptAlgo: message.command.ack === 'none' ? 'none' : message.receiptEvidence.receiptMode ?? 'receiver',
        expiresAtMs: message.command.ttlMs === undefined ? undefined : message.admittedAtMs + message.command.ttlMs,
        submittedAtMs: message.admittedAtMs
    });
    return {
        ...previous,
        state: message.state,
        evidence: {
            ...previous.evidence,
            ...message.receiptEvidence,
            admittedAtMs: message.admittedAtMs,
            carrierFallback: message.carrierFallback,
            durabilityDowngrade: message.durabilityDowngrade,
            relayRejection: message.relayRejection,
            failure: message.failure,
            reason: message.reason
        }
    };
}
