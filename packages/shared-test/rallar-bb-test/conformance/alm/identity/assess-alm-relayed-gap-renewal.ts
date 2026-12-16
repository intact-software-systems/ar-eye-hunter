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

/** The lowest request number a relay must have forwarded, and each page's record of the forwards it relayed. */
interface AlmRelayedGapRenewalForwards {
    readonly requestNumber: number;
    readonly records: readonly AlmRelayedGapRenewalRecord[];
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
            `${cell}: the relayed gap renewal pin does not name its request number and each page's forward record.`
        ];
    }
    return forwards.records.some((record) =>
            toForwardEvents(record, input.participants).some((events) =>
                isRelayedForward(events, forwards.requestNumber)
            )
        )
        ? []
        : [
            `${cell}: no page forwarded a gap request numbered ${forwards.requestNumber} or later toward its origin ` +
            'for another page, so no renewal was relayed.'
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
    const results = isJsonRecordValue(group) && Array.isArray(group.results) ? group.results : [];
    const toMatchedData = (name: string) => {
        const child = results.find((result) =>
            isJsonRecordValue(result) && typeof result.originalCommandId === 'string' &&
            result.originalCommandId.includes(`-${name}-`)
        );
        const value = toAlmJsonPathValue(child, 'result.value');
        return isJsonRecordValue(value) && value.matched === true
            ? toAlmJsonPathValue(value, 'event.payload.data')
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
function isRelayedForward(events: AlmRelayedForwardEvents, requestNumber: number): boolean {
    const { rejected, associated, forwarded } = events;
    if (!isJsonRecordValue(rejected) || !isJsonRecordValue(associated) || !isJsonRecordValue(forwarded)) {
        return false;
    }
    const incoming = associated.incoming;
    return rejected.outcome === 'rejected' && rejected.nackReason === 'gap' &&
        typeof rejected.nackGapRequestNumber === 'number' && rejected.nackGapRequestNumber >= requestNumber &&
        typeof rejected.nackOrderingKey === 'string' &&
        isJsonRecordValue(incoming) && incoming.control === 'nack' && incoming.controlMsgId === rejected.msgId &&
        toCommittedForwards(associated).some(({ ownerPeerId, nack }) =>
            nack.controlMsgId === forwarded.msgId && nack.toPeerId === ownerPeerId &&
            String(rejected.nackOrderingKey).includes(`:${ownerPeerId}:`) &&
            nack.fromPeerId === incoming.toPeerId && nack.fromPeerId !== nack.logicalRecipientPeerId &&
            nack.logicalRecipientPeerId === rejected.nackLogicalRecipientPeerId
        ) &&
        forwarded.kind === 'claim-settled' && forwarded.payloadKind === 'send-control' &&
        forwarded.outcome === 'completed';
}

/** Each NACK the association generated in an attempt whose commit went through, with the owner the attempt named. */
function toCommittedForwards(
    associated: Readonly<Record<string, unknown>>
): readonly { readonly ownerPeerId: unknown; readonly nack: Record<string, unknown>; }[] {
    const attempts = Array.isArray(associated.attempts) ? associated.attempts : [];
    return attempts.flatMap((attempt: unknown) => {
        const candidate = isJsonRecordValue(attempt) && attempt.commit === 'committed' ? attempt.candidate : undefined;
        if (!isJsonRecordValue(candidate) || !Array.isArray(candidate.generated)) {
            return [];
        }
        const ownerPeerId = candidate.ownerPeerId;
        return candidate.generated.filter((control: unknown) => isJsonRecordValue(control) && control.control === 'nack')
            .map((nack: Record<string, unknown>) => ({ ownerPeerId, nack }));
    });
}

function isAlmRelayedGapRenewalForwards(value: unknown): value is AlmRelayedGapRenewalForwards {
    return isJsonRecordValue(value) && typeof value.requestNumber === 'number' &&
        Number.isInteger(value.requestNumber) && value.requestNumber > 0 && Array.isArray(value.records) &&
        value.records.length > 0 &&
        value.records.every((record) =>
            isJsonRecordValue(record) && typeof record.role === 'string' && isAlmConformanceRole(record.role) &&
            typeof record.commandId === 'string'
        );
}
