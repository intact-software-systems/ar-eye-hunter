import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { Either } from '../../../resilience/Either.ts';
import type { ALOutboundAdmissionMutation } from '../admission/al-outbound-admission-mutations.ts';
import type { ALOutboundMessageReadDto } from '../admission/al-outbound-admission-store.ts';

/** The requester a budgeted repair is charged to, how many attempts each requester may spend, and the request's number. */
export interface ALOutboundRepairBudget {
    readonly requesterKey: string;
    readonly maxAttempts: number;
    /**
     * The receiver's gap request number the repair answers; `undefined` for a hint that carries no number, the
     * repair of the message itself.
     */
    readonly requestNumber: number | undefined;
}

/** A repair budget a dispatch found spent, as the message's `repair-exhausted` settlement states it. */
export interface ALOutboundRepairExhaustion {
    readonly detail: string;
}

/**
 * The one charge a budgeted repair makes to its requester, or the exhaustion it finds instead. An attempt is charged
 * at most once: a dispatch whose message's sent row already names a send of its attempt charges nothing, so a hint
 * re-executed after a conflict or an expired lease charges nothing more, whatever copy it plans now; a copy re-planned
 * from a changed layout is still written. A numbered request is charged once, whichever hop reported it: the
 * requester's count is the highest request number charged, so a number the count covers is the same request another
 * hop already reported and charges nothing, while its sends are still written; a higher number within the budget sets
 * the count to that number. The budget is the requester's requests numbered 1 to `maxAttempts`: a number past it
 * finds the budget spent whatever the count, so no count passes `maxAttempts`. A request without a number adds one to
 * the same count, once for its attempt, and a numbered request the count covers is free, so per message a requester
 * draws at most `maxAttempts` numbered attempts and at most `maxAttempts` unnumbered ones, each one frame per route
 * that reports it, and one more uncharged frame when that route's hint runs again and re-plans its copy: a hint's
 * first two claims send what they plan, and a later claim no new copy (`isALOutboundRepairDispatchSkipped`, D1107).
 * The claims are counted whatever they sent, so a route whose hint's first two claims failed before they dispatched
 * draws no frame once another route's hint has sent for the attempt: the limit D1107 states.
 * Each requester has its own budget; a new requester past the row's bound of requesters is refused.
 */
export function computeALOutboundRepairAttemptCharge<TPrepared>(
    read: ALOutboundMessageReadDto<TPrepared>,
    repairBudget: ALOutboundRepairBudget | undefined
): Either<ALOutboundRepairExhaustion, readonly ALOutboundAdmissionMutation[]> {
    if (!repairBudget || read.repairAttemptCommitted) {
        return Either.ofRight([]);
    }
    const { requesterKey, maxAttempts, requestNumber } = repairBudget;
    const msgId = read.msg.id.msgId;
    const attemptsByRequester = read.repairAttempt?.attemptsByRequester ?? {};
    const isKnownRequester = Object.hasOwn(attemptsByRequester, requesterKey);
    // Own-key access only: a requester named like an Object.prototype member must read as a new requester.
    const attempts = isKnownRequester ? attemptsByRequester[requesterKey] ?? 0 : 0;
    if (requestNumber !== undefined && requestNumber <= attempts) {
        return Either.ofRight([]);
    }
    const requesterCount = Object.keys(attemptsByRequester).length;
    if (!isKnownRequester && requesterCount >= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries) {
        return Either.ofLeft({
            detail:
                `The repair of ${msgId} is refused to a new requester: ${requesterCount} requesters already hold its budget.`
        });
    }
    if (attempts >= maxAttempts) {
        return Either.ofLeft({
            detail: `The repair of ${msgId} ran out of retransmits after ${attempts} of ${maxAttempts}.`
        });
    }
    if (requestNumber !== undefined && requestNumber > maxAttempts) {
        return Either.ofLeft({
            detail:
                `The repair of ${msgId} ran out of retransmits: request ${requestNumber} is past its ${maxAttempts}.`
        });
    }
    return Either.ofRight([{
        kind: 'set-repair-attempt',
        snapshot: {
            msgId,
            attemptsByRequester: { ...attemptsByRequester, [requesterKey]: requestNumber ?? attempts + 1 }
        }
    }]);
}
