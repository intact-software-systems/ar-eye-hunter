import { assertGuestBookingCommand } from '../../schedule/guest-booking-command.ts';
import type { GroupMutationCommand, GroupMutationIngressFacts } from '../group-mutation-contracts.ts';
import {
    assertGuestAdmissionAuthority,
    assertGuestAdmissionCommand,
    assertGuestExpiryCommand
} from '../membership/group-guest-admission.ts';
import { assertTemporaryGroupCreation } from '../membership/temporary-group-creation.ts';
import { assertGroupMutationJoinCodeFacts } from './assert-group-mutation-join-code-facts.ts';

export function assertGroupMutationAuthority(
    command: GroupMutationCommand,
    facts: GroupMutationIngressFacts
): void {
    assertGroupMutationJoinCodeFacts(command, facts);
    assertGuestAdmissionAuthority(command, facts);
    if (
        command.operation === 'createGroup' && command.input.temporaryCreator &&
        facts.internalAuthority !== 'temporary-room-creation'
    ) {
        throw new TypeError('A temporary creator requires verified guest creation authority.');
    }
    const authority = facts.authenticatedAuthority;
    if (facts.internalAuthority === 'none' && authority === null) {
        throw new TypeError('User group mutation requires authenticated authority facts');
    }
    if (facts.internalAuthority !== 'none') {
        assertInternalMutationAuthority(command, facts);
        return;
    }
    if (command.operation === 'changeGroupSession' && command.input.action === 'settle-waitlist') throw new TypeError('Scheduled seat settlement requires its deadline authority.');
    if (command.operation === 'settleTimeline') {
        throw new TypeError('A timeline deadline requires internal authority');
    }
    if (command.operation === 'connectGroup' && command.input.connectTriggerGeneration !== null) {
        throw new TypeError('Principal connect cannot consume automatic trigger intent');
    }
    if (!authority) {
        throw new TypeError('Authenticated group mutation authority is missing');
    }
    if (
        command.input.actorPrincipalId !== authority.principalId ||
        command.input.actorSessionId !== authority.sessionId
    ) {
        throw new TypeError('Group mutation actor differs from authenticated authority');
    }
}

// Internal producers hold only their own capability; reserved modes fail closed.
function assertInternalMutationAuthority(
    command: GroupMutationCommand,
    facts: GroupMutationIngressFacts
): void {
    if (facts.authenticatedAuthority !== null) {
        throw new TypeError('Internal group mutation cannot use authenticated authority facts');
    }
    if (facts.internalAuthority === 'guest-booking') {
        assertGuestBookingCommand(command);
        return;
    }
    if (command.input.actorPrincipalId !== null || command.input.actorSessionId !== null) {
        throw new TypeError('Internal group maintenance cannot claim semantic actor authority');
    }
    switch (facts.internalAuthority) {
        case 'temporary-room-creation':
            return assertTemporaryGroupCreation(command);
        case 'guest-expiry':
            assertGuestExpiryCommand(command);
            return;
        case 'guest-redemption':
            assertGuestAdmissionCommand(command);
            return;
        case 'formation-criterion':
            return assertFormationCriterionAuthority(command);
        case 'expiry':
            if (command.operation !== 'disconnectPresence' || command.input.reason !== 'expired') {
                throw new TypeError('Group expiry authority requires an expiry command');
            }
            return;
        case 'session-cleanup':
            if (command.operation !== 'disconnectPresence' || !command.input.reason) {
                throw new TypeError(
                    'Group session cleanup authority requires a disconnect carrying its close\'s reason'
                );
            }
            return;
        case 'formation-automation':
            return assertFormationAutomationAuthority(command);
        case 'topology-publication':
            if (command.operation !== 'applyPlannedLayout') {
                throw new TypeError('Topology-publication authority is limited to applyPlannedLayout');
            }
            return assertLayoutPublicationFences(command);
        case 'session-seat-deadline':
            if (command.operation !== 'changeGroupSession' || command.input.action !== 'settle-waitlist') throw new TypeError('Scheduled seat deadline authority requires a settlement.');
            return;
        case 'timeline-deadline':
            if (command.operation !== 'settleTimeline') {
                throw new TypeError('Timeline deadline authority requires a settlement');
            }
            return;
        case 'activation-status':
            if (command.operation !== 'updateGroupActivationStatus') {
                throw new TypeError('Activation-status authority is limited to updateGroupActivationStatus');
            }
            return assertLayoutPublicationFences(command);
        case 'none':
            throw new TypeError('Internal group mutation cannot carry the none authority mode');
        default: {
            // The compile-time anchor keeps the matrix total: an unhandled
            // future mode is a type error here, never a fail-open fallthrough.
            const unhandled: never = facts.internalAuthority;
            throw new TypeError(`Internal group mutation authority mode is unknown: ${String(unhandled)}`);
        }
    }
}

// The fence guards reject absent (`undefined`) alongside explicit null: a
// wire-decoded command lacking the keys is malformed here, not later as a
// lying stale-epoch rejection in compute.
function assertFormationCriterionAuthority(command: GroupMutationCommand): void {
    switch (command.operation) {
        case 'activateGroup':
        case 'failGroupFormation':
            if (command.input.expectedFormationEpoch === null || command.input.expectedFormationEpoch === undefined) {
                throw new TypeError('Criterion transitions must carry the expected formation epoch fence');
            }
            if (command.input.observedRate === null || command.input.observedRate === undefined) {
                throw new TypeError('Criterion transitions must carry the observed rate');
            }
            // A failed attempt may name no layout: the deadline fails a dialing
            // group whose planned layout is gone, and there is nothing to fence.
            if (
                command.input.expectedLayout === undefined ||
                (command.operation === 'activateGroup' && command.input.expectedLayout === null)
            ) {
                throw new TypeError('Criterion transitions must carry the expected layout fence');
            }
            return;
        default:
            throw new TypeError('Formation-criterion authority is limited to criterion transitions');
    }
}

function assertFormationAutomationAuthority(command: GroupMutationCommand): void {
    if (
        command.operation !== 'planGroupLayout' && command.operation !== 'connectGroup'
    ) {
        throw new TypeError('Formation-automation authority is limited to automatic stage commands');
    }
    if (command.input.expectedFormationEpoch === null || command.input.expectedFormationEpoch === undefined) {
        throw new TypeError('Formation automation requires an expected formation epoch');
    }
    if (command.operation === 'connectGroup' && !command.input.connectTriggerGeneration) {
        throw new TypeError('Automatic connect requires a durable trigger identity');
    }
}

function assertLayoutPublicationFences(
    command: Extract<GroupMutationCommand, { operation: 'applyPlannedLayout' | 'updateGroupActivationStatus'; }>
): void {
    const label = command.operation === 'applyPlannedLayout' ? 'Planned layout promotion' : 'Activation status';
    if (command.input.expectedFormationEpoch == null) {
        throw new TypeError(label + ' must carry the expected formation epoch fence');
    }
    if (command.input.expectedLayout == null) {
        throw new TypeError(label + ' must carry the layout fence');
    }
}
