import type { ALMessage } from '../al-contracts/al-contract.ts';
import {
    AL_CONTROL_ACK_TYPE_ID,
    AL_CONTROL_NACK_TYPE_ID,
    AL_CONTROL_REPAIR_TYPE_ID,
    isALControlTypeId
} from '../al-contracts/al-control-type-ids.ts';
import { decodeALMessageValue } from '../al-contracts/al-message-persistence-validation.ts';
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID,
    AL_EDGE_EVERY_WAY_COPY_TYPE_ID,
    AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID
} from '../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { toALMessageIdOfSender } from '../al-contracts/message-id/al-message-id.ts';
import { isEdgeConfirmationBundle } from '../alm/edge-delivery/edge-confirmation-bundle.ts';
import { decodeEdgeCopiedMessage } from '../alm/edge-delivery/edge-delivery-frames.ts';
import { isApiJsonObject, type ApiJsonObject } from '../api/api-json-value.ts';
import {
    isSeededTransportFaultAction,
    type TransportFaultJitter,
    type TransportFaultLoss
} from './seeded-transport-fault-action.ts';
import { SeededTransportFaultDraws } from './seeded-transport-fault-draws.ts';

export type TransportFaultCarrier = 'ws' | 'rtc';

/**
 * A forged sender keeps the origin's signature, so only a verifier that reads the named key can tell. An unsigned
 * forged sender carries no proof at all, as a member that signs nothing would send it.
 */
export type TransportFaultRewrite =
    | Readonly<{ kind: 'forge-sender'; senderId: string; keyId: string; }>
    | Readonly<{ kind: 'forge-unsigned-sender'; senderId: string; }>
    | Readonly<{ kind: 'strip-proof'; }>;

/** Only an RTC send meets `rewrite`: injection refuses a rewriting fault on any other carrier. */
export type TransportFaultDecision =
    | Readonly<{ kind: 'pass'; }>
    | Readonly<{ kind: 'drop'; faultId: string; }>
    | Readonly<{ kind: 'delay'; faultId: string; delayMs: number; }>
    | Readonly<{ kind: 'rewrite'; faultId: string; serialized: string; }>;

export interface TransportFaultPort {
    decideSend(carrier: TransportFaultCarrier, serialized: string): TransportFaultDecision;
    /** Whether the carrier reports itself backpressured for this message, whatever its channel or socket holds. */
    decideBackpressure(carrier: TransportFaultCarrier, message: ALMessage): boolean;
}

/** Decides eligibility before submission; scripted decisions consume their matching fault count. */
export interface WebSocketSubmissionReadinessFaultPort {
    decideSubmissionReadiness(serialized: string): 'ready' | 'not-ready';
}

export interface TransportFaultMatch {
    readonly controlType: 'ack' | 'nack' | 'repair' | undefined;
    readonly typeId: string | undefined;
    readonly msgId: string | undefined;
}

export interface ScriptedTransportFault {
    readonly faultId: string;
    readonly carrier: TransportFaultCarrier;
    readonly match: TransportFaultMatch;
    readonly action:
        | 'drop'
        | 'not-ready'
        | 'backpressure'
        | Readonly<{ delayMs: number; }>
        | Readonly<{ loss: TransportFaultLoss; }>
        | Readonly<{ jitter: TransportFaultJitter; }>
        | Readonly<{ rewrite: TransportFaultRewrite; }>;
    /** Counts the frames the fault acted on: a frame a seeded loss let pass is not one. */
    readonly remaining: number | 'until-cleared';
}

export interface TransportFaultObservation {
    readonly faultId: string;
    readonly carrier: TransportFaultCarrier;
    readonly decision: 'drop' | 'delay' | 'rewrite' | 'not-ready' | 'backpressure';
}

export interface ScriptedTransportFaultPort extends TransportFaultPort, WebSocketSubmissionReadinessFaultPort {
    inject(fault: ScriptedTransportFault): void;
    clear(): void;
    getObservations(): readonly TransportFaultObservation[];
}

/** Where a scripted fault acts: before submission, on the written frame, or on the carrier's backpressure read. */
type TransportFaultStage = 'readiness' | 'frame' | 'backpressure';

/**
 * Both carriers write `JSON.stringify(ALMessage)`, so these facts are read out of the AL envelope:
 * the typeId sits under `payload`, and a control payload's own identities are a JSON string in
 * `payload.resource`. A copy of edge delivery reads as the message it carries.
 */
interface SerializedFrameFacts {
    readonly typeId: string | undefined;
    readonly msgId: string | undefined;
    readonly referencedMsgId: string | undefined;
}

/** With edge delivery a recipient's confirmation takes the place of its ACK. */
const CONTROL_TYPE_IDS: Readonly<Record<NonNullable<TransportFaultMatch['controlType']>, readonly string[]>> = {
    ack: [AL_CONTROL_ACK_TYPE_ID, AL_EDGE_CONFIRMATION_TYPE_ID, AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID],
    nack: [AL_CONTROL_NACK_TYPE_ID],
    repair: [AL_CONTROL_REPAIR_TYPE_ID]
};

export function createPassThroughTransportFaultPort(): TransportFaultPort {
    return { decideSend: () => ({ kind: 'pass' }), decideBackpressure: () => false };
}

export function createPassThroughWebSocketSubmissionReadinessFaultPort(): WebSocketSubmissionReadinessFaultPort {
    return { decideSubmissionReadiness: () => 'ready' };
}

export function createScriptedTransportFaultPort(): ScriptedTransportFaultPort {
    return new ScriptedTransportFaults();
}

class ScriptedTransportFaults implements ScriptedTransportFaultPort {
    private readonly faults = new Map<string, ScriptedTransportFault>();
    private readonly seededDraws = new SeededTransportFaultDraws();
    private readonly observations: TransportFaultObservation[] = [];

    inject(fault: ScriptedTransportFault): void {
        assertTransportFaultCarrierAction(fault);
        this.seededDraws.rearm(
            fault.faultId,
            isSeededTransportFaultAction(fault.action) ? fault.action : undefined
        );
        this.faults.set(fault.faultId, fault);
    }

    clear(): void {
        this.faults.clear();
        this.seededDraws.clear();
        this.observations.length = 0;
    }

    getObservations(): readonly TransportFaultObservation[] {
        return [...this.observations];
    }

    decideSubmissionReadiness(serialized: string): 'ready' | 'not-ready' {
        const fault = this.findMatchingFault('ws', toSerializedFrameFacts(serialized), 'readiness');
        if (fault === undefined) {
            return 'ready';
        }
        this.consumeFault(fault, 'not-ready');
        return 'not-ready';
    }

    decideSend(carrier: TransportFaultCarrier, serialized: string): TransportFaultDecision {
        const fault = this.findMatchingFault(carrier, toSerializedFrameFacts(serialized), 'frame');
        const decision: TransportFaultDecision = fault === undefined
            ? { kind: 'pass' }
            : toFrameFaultDecision(fault, serialized, this.seededDraws);
        if (fault !== undefined && decision.kind !== 'pass') {
            this.consumeFault(fault, decision.kind);
        }
        return decision;
    }

    decideBackpressure(carrier: TransportFaultCarrier, message: ALMessage): boolean {
        const fault = this.findMatchingFault(carrier, decodeSerializedFrameFacts(message), 'backpressure');
        if (fault === undefined) {
            return false;
        }
        this.consumeFault(fault, 'backpressure');
        return true;
    }

    private findMatchingFault(
        carrier: TransportFaultCarrier,
        facts: SerializedFrameFacts | undefined,
        stage: TransportFaultStage
    ): ScriptedTransportFault | undefined {
        if (facts === undefined) {
            return undefined;
        }
        for (const fault of this.faults.values()) {
            if (
                fault.carrier === carrier && (fault.remaining === 'until-cleared' || fault.remaining > 0) &&
                toTransportFaultStage(fault.action) === stage && matchesFault(fault.match, facts)
            ) {
                return fault;
            }
        }
        return undefined;
    }

    private consumeFault(fault: ScriptedTransportFault, decision: TransportFaultObservation['decision']): void {
        if (fault.remaining !== 'until-cleared') {
            this.faults.set(fault.faultId, { ...fault, remaining: fault.remaining - 1 });
        }
        this.observations.push({ faultId: fault.faultId, carrier: fault.carrier, decision });
    }
}

function assertTransportFaultCarrierAction(fault: ScriptedTransportFault): void {
    if (fault.carrier !== 'rtc' && typeof fault.action === 'object' && 'rewrite' in fault.action) {
        throw new TypeError(`Transport fault ${fault.faultId} rewrites frames, which only the rtc carrier offers.`);
    }
}

/** A seeded action reads the next number of its own sequence in `seededDraws`; no other action reads it. */
function toFrameFaultDecision(
    fault: ScriptedTransportFault,
    serialized: string,
    seededDraws: SeededTransportFaultDraws
): TransportFaultDecision {
    const { faultId, action } = fault;
    if (action === 'drop') {
        return { kind: 'drop', faultId };
    }
    if (typeof action === 'string') {
        return { kind: 'pass' };
    }
    if (isSeededTransportFaultAction(action)) {
        const effect = seededDraws.decideFrame(faultId, action);
        return effect.kind === 'pass' ? effect : { ...effect, faultId };
    }
    return 'rewrite' in action
        ? { kind: 'rewrite', faultId, serialized: toRewrittenFrame(serialized, action.rewrite) }
        : { kind: 'delay', faultId, delayMs: action.delayMs };
}

/** The frame matched as an AL envelope, so it parses to a record; every field the rewrite does not name stays. */
function toRewrittenFrame(serialized: string, rewrite: TransportFaultRewrite): string {
    const { proof, ...unsigned }: ApiJsonObject = JSON.parse(serialized);
    if (rewrite.kind === 'strip-proof') {
        return JSON.stringify(unsigned);
    }
    const id = isApiJsonObject(unsigned.id) ? unsigned.id : {};
    const forged = {
        ...unsigned,
        id: {
            ...id,
            ...(typeof id.msgId === 'string' ? { msgId: toALMessageIdOfSender(id.msgId, rewrite.senderId) } : {}),
            senderId: rewrite.senderId
        }
    };
    if (rewrite.kind === 'forge-unsigned-sender') {
        return JSON.stringify(forged);
    }
    return JSON.stringify({
        ...forged,
        ...(proof === undefined ? {} : { proof: isApiJsonObject(proof) ? { ...proof, keyId: rewrite.keyId } : proof })
    });
}

function toTransportFaultStage(action: ScriptedTransportFault['action']): TransportFaultStage {
    switch (action) {
        case 'not-ready':
            return 'readiness';
        case 'backpressure':
            return 'backpressure';
        default:
            return 'frame';
    }
}

function matchesFault(match: TransportFaultMatch, facts: SerializedFrameFacts): boolean {
    if (
        match.controlType !== undefined &&
        (facts.typeId === undefined || !CONTROL_TYPE_IDS[match.controlType].includes(facts.typeId))
    ) {
        return false;
    }
    if (match.typeId !== undefined && facts.typeId !== match.typeId) {
        return false;
    }
    if (
        match.msgId !== undefined && facts.msgId !== match.msgId &&
        facts.referencedMsgId !== match.msgId
    ) {
        return false;
    }
    return true;
}

function toSerializedFrameFacts(serialized: string): SerializedFrameFacts | undefined {
    try {
        return decodeSerializedFrameFacts(JSON.parse(serialized));
    }
    catch {
        return undefined;
    }
}

function decodeSerializedFrameFacts(value: unknown): SerializedFrameFacts | undefined {
    const frame = isEdgeConfirmationBundle(value) ? value.first : value;
    if (!isApiJsonObject(frame)) {
        return undefined;
    }
    const id: ApiJsonObject = isApiJsonObject(frame.id) ? frame.id : {};
    const payload: ApiJsonObject = isApiJsonObject(frame.payload) ? frame.payload : {};
    const typeId = typeof payload.typeId === 'string' ? payload.typeId : undefined;
    if (typeId === AL_EDGE_COPY_TYPE_ID || typeId === AL_EDGE_EVERY_WAY_COPY_TYPE_ID) {
        const copied = decodeALMessageValue(frame).fold<ALMessage | undefined>(
            () => undefined,
            decodeEdgeCopiedMessage
        );
        return copied && { typeId: copied.payload.typeId, msgId: copied.id.msgId, referencedMsgId: undefined };
    }
    return {
        typeId,
        msgId: typeof id.msgId === 'string' ? id.msgId : undefined,
        referencedMsgId: typeId !== undefined && isALControlTypeId(typeId)
            ? decodeReferencedMsgId(payload.resource)
            : undefined
    };
}

/** An ack references the original message as `ackedMsgId`; a nack or repair references it as `msgId`. */
function decodeReferencedMsgId(resource: unknown): string | undefined {
    if (typeof resource !== 'string') {
        return undefined;
    }
    try {
        const control = JSON.parse(resource);
        if (!isApiJsonObject(control)) {
            return undefined;
        }
        if (typeof control.ackedMsgId === 'string') {
            return control.ackedMsgId;
        }
        return typeof control.msgId === 'string' ? control.msgId : undefined;
    }
    catch {
        return undefined;
    }
}
