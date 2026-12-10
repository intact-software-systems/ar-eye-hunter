import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { toALFreezeComparableMessage } from '../../al-contracts/al-frozen-multicast-audience.ts';
import {
    decodeALMessageRow,
    decodeALMessageValue,
    type ALMessageRejection
} from '../../al-contracts/al-message-persistence-validation.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import type { ALOutboundCommitBundle, ALOutboundMessageReadDto } from './admission/al-outbound-admission-store.ts';
import {
    toALOutboundRequestComparableMessage,
    toALOutboundUnmintedMessage
} from './admission/to-al-outbound-request-comparable-message.ts';
import type { ALOutboundDispatchPlan } from './al-outbound-message-runtime.ts';
import type { ALOutboundComputedDto } from './compute-al-outbound-dispatch.ts';

/** Checks the candidate against its captured read; never repairs or rewrites it. */
export function validateALOutboundDispatch<TPrepared>(
    read: ALOutboundMessageReadDto<TPrepared>,
    computed: ALOutboundComputedDto<TPrepared>
): Either<readonly ALMessageRejection[], ALOutboundComputedDto<TPrepared>> {
    const issues = [...validateALOutboundAdmittedMessage(read.originalMsg, read.msg)];
    const bundle = computed.bundle;
    if (!bundle) {
        return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(computed);
    }
    if (bundle.canonicalEntry) {
        const queueRejection = validateQueueMessage(bundle.canonicalEntry, read.msg);
        if (queueRejection) {
            issues.push(queueRejection);
        }
    }
    if (bundle.senderId !== read.msg.id.senderId || bundle.expectedVersion !== read.clientRecord?.version) {
        issues.push({ code: 'malformed', message: 'Outbound candidate differs from its observed sender fence' });
    }
    for (const mutation of bundle.mutations) {
        if (
            mutation.kind === 'set-supersedence-latest' &&
            (mutation.senderId !== read.msg.id.senderId || mutation.supersedenceKey !== read.supersedence.key ||
                !jsonEquals(mutation.expected, read.supersedence.latest))
        ) {
            issues.push({
                code: 'malformed',
                message: 'Outbound candidate differs from its observed shared supersedence'
            });
        }
    }
    issues.push(...validateDispatchEffects(bundle, read.msg));
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(computed);
}

/** A planner's message against its source: it may freeze a held audience, never add what only an admission adds. */
export function validateALOutboundPlannedMessage(
    original: ALMessage,
    planned: ALMessage
): readonly ALMessageRejection[] {
    return validateALOutboundMessageAuthority(original, planned, toALOutboundUnmintedMessage);
}

/** A plan that states served recipients states one set for each copy it prepares. */
export function validateALOutboundPlannedServedRecipients<TPrepared>(
    plan: Pick<ALOutboundDispatchPlan<TPrepared>, 'preparedMessages' | 'servedRecipientPeerIds'>
): readonly ALMessageRejection[] {
    const served = plan.servedRecipientPeerIds;
    return served === undefined || served.length === plan.preparedMessages.length
        ? []
        : [{ code: 'malformed', message: 'Outbound plan states served recipients for a copy it does not prepare' }];
}

/** An admitted copy against its request: it may also carry the sequence, record and proof its admission added. */
export function validateALOutboundAdmittedMessage(
    request: ALMessage,
    admitted: ALMessage
): readonly ALMessageRejection[] {
    return validateALOutboundMessageAuthority(request, admitted, toALOutboundRequestComparableMessage);
}

function validateALOutboundMessageAuthority(
    original: ALMessage,
    planned: ALMessage,
    toComparable: (original: ALMessage, candidate: ALMessage) => ALMessage
): readonly ALMessageRejection[] {
    const decoded = decodeALMessageValue(planned);
    if (decoded.left) {
        return [decoded.left];
    }
    const msg = decoded.right!;
    const deadline = resolveALMessageExpireAtMs(msg);
    if (
        !Number.isSafeInteger(deadline) ||
        (original.constraints?.expiresAtMs !== undefined && deadline! > original.constraints.expiresAtMs) ||
        !jsonEquals(
            toMessageAuthority(original),
            toMessageAuthority(
                toALFreezeComparableMessage(original, toComparable(original, msg))
            )
        ) ||
        !(original.diagnostics?.visitedPeerIds ?? []).every((peerId, index) =>
            msg.diagnostics?.visitedPeerIds?.[index] === peerId
        )
    ) {
        return [{ code: 'malformed', message: 'Outbound planned message changes original authority or deadline' }];
    }
    return [];
}

function validateDispatchEffects<TPrepared>(
    bundle: ALOutboundCommitBundle<TPrepared>,
    msg: ALMessage
): readonly ALMessageRejection[] {
    const issues: ALMessageRejection[] = [];
    const effectIds = new Set<string>();
    for (const effect of bundle.durableEffects) {
        if (
            effectIds.has(effect.effectId) || effect.retryAtMs === undefined ||
            !Number.isSafeInteger(effect.retryAtMs) || effect.retryAtMs < 0
        ) {
            issues.push({ code: 'malformed', message: 'Outbound candidate has invalid effect identity or retry time' });
        }
        effectIds.add(effect.effectId);
        const payload = effect.payload;
        const messageMatches = (payload.kind === 'send-prepared' || payload.kind === 'admit-message')
            ? payload.message.msgId === msg.id.msgId && payload.message.senderId === msg.id.senderId &&
                payload.message.expiresAtMs === resolveALMessageExpireAtMs(msg)
            : (payload.kind === 'admit-control' || payload.kind === 'dequeue-message')
            ? false
            : payload.msgId === msg.id.msgId;
        if (
            (payload.kind === 'send-prepared' || payload.kind === 'admit-message') &&
            (!Number.isSafeInteger(effect.expireAtTimestamp) ||
                effect.expireAtTimestamp !== resolveALMessageExpireAtMs(msg))
        ) {
            issues.push({ code: 'malformed', message: 'Outbound work deadline differs from its message' });
        }
        if (!messageMatches) {
            issues.push({ code: 'malformed', message: 'Outbound effect candidate differs from its message' });
        }
    }
    return issues;
}

function validateQueueMessage(entry: ResourceEntry, message: ALMessage): ALMessageRejection | undefined {
    const decoded = decodeALMessageRow(entry);
    if (decoded.left) {
        return decoded.left;
    }
    return jsonEquals(decoded.right, message) &&
            Number(entry.audit.expiryTs.epochMilliseconds) === resolveALMessageExpireAtMs(message)
        ? undefined
        : { code: 'malformed', message: 'Outbound queue candidate differs from its message' };
}

function toMessageAuthority(msg: ALMessage): ALMessage {
    return {
        ...msg,
        qos: { ...msg.qos, expiry: undefined },
        constraints: { ...msg.constraints, expiresAtMs: undefined },
        diagnostics: { ...msg.diagnostics, visitedPeerIds: undefined }
    };
}
