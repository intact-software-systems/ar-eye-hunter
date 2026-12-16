import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { RallarBlackBoxTestRecipe } from '../../../rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';
import { isAlmConformanceRole, type AlmConformanceRole } from '../alm-conformance-roles.ts';
import type { RecordedAlmConformanceParticipant } from './assess-alm-conformance-identity.ts';
import { toAlmJsonPathValue, toRecordedAlmResultValue } from './to-recorded-alm-result-value.ts';

export interface AlmRelayedGapRenewalInput {
    /** The sender recipe carries the pin. */
    readonly sender: RecordedAlmConformanceParticipant;
    readonly participants: readonly RecordedAlmConformanceParticipant[];
}

/**
 * The lowest request number a relay must have forwarded, each page's record of the forwards it relayed, and the handle
 * reads whose receipt may end either way.
 */
interface AlmRelayedGapRenewalForwards {
    readonly requestNumber: number;
    readonly records: readonly AlmRelayedGapRenewalRecord[];
    readonly eitherEndReads: readonly AlmRelayedGapRenewalRecord[];
}

interface AlmRelayedGapRenewalRecord {
    readonly role: AlmConformanceRole;
    readonly commandId: string;
}

/** The three events one group of a record read, each by the one before it, as the page stated them. */
interface AlmRelayedForwardEvents {
    readonly rejected: ApiJsonValue | undefined;
    readonly associated: ApiJsonValue | undefined;
    readonly forwarded: ApiJsonValue | undefined;
}

/** The sender recipe names every page's record of the forwards it relayed in `almRelayedGapRenewalForwards`. */
export function hasAlmRelayedGapRenewalPin(recipe: RallarBlackBoxTestRecipe): boolean {
    return recipe.metadata?.almRelayedGapRenewalForwards !== undefined;
}

/**
 * A cell that pins a relayed gap renewal fails unless some page's record shows it forwarded, toward the origin, a gap
 * NACK numbered at or past the pinned number that another page sent: a page whose outbound lane refused the NACK as not
 * the owner of its message, whose association of that control committed a generated NACK for the same receiver toward
 * the message's origin, and whose claim of that generated NACK settled. Requests every receiver sent its origin itself
 * prove nothing about a relay, and a later request is a later renewal, so it proves the same.
 */
export function assessAlmRelayedGapRenewal(input: AlmRelayedGapRenewalInput): readonly string[] {
    const recipe = input.sender.participant.recipe;
    const forwards = recipe.metadata?.almRelayedGapRenewalForwards;
    if (forwards === undefined) {
        return [];
    }
    const cell = typeof recipe.metadata?.scenarioId === 'string' ? recipe.metadata.scenarioId : recipe.recipeId;
    if (!isAlmRelayedGapRenewalForwards(forwards)) {
        return [
            `${cell}: the relayed gap renewal pin does not name its request number, each page's forward record and ` +
            'its either-end handle reads.'
        ];
    }
    const relayed = forwards.records.some((record) =>
        toForwardEvents(record, input.participants).some((events) => isRelayedForward(events, forwards.requestNumber))
    );
    return [
        ...(relayed ? [] : [
            `${cell}: no page forwarded a gap request numbered ${forwards.requestNumber} or later toward its origin ` +
            'for another page, so no renewal was relayed.'
        ]),
        ...forwards.eitherEndReads.flatMap((read) => assessEitherEnd(cell, read, input.participants))
    ];
}

/**
 * The receipt ended `acknowledged`, or `failed` because it was exhausted (the maintainer's ruling of 2026-12-16,
 * "Receipt"); no other end, and no other failure.
 */
function assessEitherEnd(
    cell: string,
    read: AlmRelayedGapRenewalRecord,
    participants: readonly RecordedAlmConformanceParticipant[]
): readonly string[] {
    const participant = participants.find((candidate) => candidate.participant.role === read.role);
    const command = participant?.participant.recipe.commands.find((candidate) =>
        candidate.commandId === read.commandId
    );
    const handle = participant === undefined ? undefined : toRecordedAlmResultValue(participant, command);
    const state = toText(handle, 'state');
    const failure = toText(handle, 'failure.kind');
    return state === 'acknowledged' || (state === 'failed' && failure === 'receipt-exhausted')
        ? []
        : [
            `${cell}: ${read.commandId} read ${state ?? 'no state'}` +
            `${failure === undefined ? '' : ` (${failure})`}, neither acknowledged nor exhausted.`
        ];
}

/** The events each group of the page's record matched; a child that matched nothing reads `undefined`. */
function toForwardEvents(
    record: AlmRelayedGapRenewalRecord,
    participants: readonly RecordedAlmConformanceParticipant[]
): readonly AlmRelayedForwardEvents[] {
    const participant = participants.find((candidate) => candidate.participant.role === record.role);
    const command = participant?.participant.recipe.commands.find((candidate) =>
        candidate.commandId === record.commandId
    );
    const groups = participant === undefined ? undefined : toAlmJsonPathValue(
        toRecordedAlmResultValue(participant, command),
        'groups'
    );
    return Array.isArray(groups) ? groups.map(toGroupEvents) : [];
}

function toGroupEvents(group: ApiJsonValue): AlmRelayedForwardEvents {
    const results = toAlmJsonPathValue(group, 'results');
    const toMatchedData = (name: string) => {
        const child = Array.isArray(results)
            ? results.find((result) => toText(result, 'originalCommandId')?.includes(`-${name}-`) === true)
            : undefined;
        return toAlmJsonPathValue(child, 'result.value.matched') === true
            ? toAlmJsonPathValue(child, 'result.value.event.payload.data')
            : undefined;
    };
    return {
        rejected: toMatchedData('relay-rejected'),
        associated: toMatchedData('relay-associated'),
        forwarded: toMatchedData('relay-forwarded')
    };
}

/**
 * The NACK was refused as another owner's at or past the number. Its association committed, toward the owner of the
 * message, a generated NACK that the relay sent for the same receiver; the refused NACK's ordering key names that owner,
 * so the request went toward the track's origin. That generated NACK's send settled.
 */
function isRelayedForward(
    { rejected, associated, forwarded }: AlmRelayedForwardEvents,
    requestNumber: number
): boolean {
    const number = toAlmJsonPathValue(rejected, 'nackGapRequestNumber');
    const orderingKey = toText(rejected, 'nackOrderingKey');
    const refusedMsgId = toText(rejected, 'msgId');
    const relay = toText(associated, 'incoming.toPeerId');
    return toText(rejected, 'outcome') === 'rejected' && toText(rejected, 'nackReason') === 'gap' &&
        typeof number === 'number' && number >= requestNumber && orderingKey !== undefined &&
        toText(associated, 'incoming.control') === 'nack' && refusedMsgId !== undefined &&
        toText(associated, 'incoming.controlMsgId') === refusedMsgId && relay !== undefined &&
        toCommittedForwards(associated).some((forward) =>
            forward.controlMsgId !== undefined && forward.controlMsgId === toText(forwarded, 'msgId') &&
            forward.logicalRecipientPeerId !== undefined && forward.toPeerId === forward.ownerPeerId &&
            orderingKey.includes(`:${forward.ownerPeerId}:`) && forward.fromPeerId === relay &&
            forward.fromPeerId !== forward.logicalRecipientPeerId &&
            forward.logicalRecipientPeerId === toText(rejected, 'nackLogicalRecipientPeerId')
        ) &&
        toText(forwarded, 'kind') === 'claim-settled' && toText(forwarded, 'payloadKind') === 'send-control' &&
        toText(forwarded, 'outcome') === 'completed';
}

/** A NACK an association generated in an attempt whose commit went through, and the owner that attempt named. */
interface AlmCommittedForward {
    readonly ownerPeerId: string;
    readonly controlMsgId: string | undefined;
    readonly fromPeerId: string | undefined;
    readonly toPeerId: string | undefined;
    readonly logicalRecipientPeerId: string | undefined;
}

function toCommittedForwards(associated: ApiJsonValue | undefined): readonly AlmCommittedForward[] {
    const attempts = toAlmJsonPathValue(associated, 'attempts');
    return (Array.isArray(attempts) ? attempts : []).flatMap((attempt) => {
        const ownerPeerId = toText(attempt, 'candidate.ownerPeerId');
        const generated = toAlmJsonPathValue(attempt, 'candidate.generated');
        if (toText(attempt, 'commit') !== 'committed' || ownerPeerId === undefined || !Array.isArray(generated)) {
            return [];
        }
        return generated.filter((control) => toText(control, 'control') === 'nack').map((nack) => ({
            ownerPeerId,
            controlMsgId: toText(nack, 'controlMsgId'),
            fromPeerId: toText(nack, 'fromPeerId'),
            toPeerId: toText(nack, 'toPeerId'),
            logicalRecipientPeerId: toText(nack, 'logicalRecipientPeerId')
        }));
    });
}

function toText(value: ApiJsonValue | undefined, path: string): string | undefined {
    const text = toAlmJsonPathValue(value, path);
    return typeof text === 'string' ? text : undefined;
}

function isAlmRelayedGapRenewalForwards(value: unknown): value is AlmRelayedGapRenewalForwards {
    return isJsonRecordValue(value) && typeof value.requestNumber === 'number' &&
        Number.isInteger(value.requestNumber) && value.requestNumber > 0 && Array.isArray(value.records) &&
        value.records.length > 0 &&
        value.records.every(isRelayedGapRenewalRecord) && Array.isArray(value.eitherEndReads) &&
        value.eitherEndReads.every(isRelayedGapRenewalRecord);
}

function isRelayedGapRenewalRecord(value: unknown): value is AlmRelayedGapRenewalRecord {
    return isJsonRecordValue(value) && typeof value.role === 'string' && isAlmConformanceRole(value.role) &&
        typeof value.commandId === 'string';
}
