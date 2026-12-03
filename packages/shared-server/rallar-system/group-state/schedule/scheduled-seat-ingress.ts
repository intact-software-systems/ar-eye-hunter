import type { GroupMutationCommand, GroupMutationIngressFacts } from '../mutation/group-mutation-contracts.ts';
import type { GroupPolicyCapacityConfig } from '../policy/group-membership-admission-policy.ts';

/** Account and guest ingress capture the same application policy before queue admission. */
export function scheduledSeatIngress(
    command: GroupMutationCommand,
    policy?: GroupPolicyCapacityConfig
): Pick<GroupMutationIngressFacts, 'sessionOfferWindows'> {
    if (
        command.operation === 'changeGroupSession' && command.input.action === 'enable-seat-alerts' &&
        !policy?.scheduledSeatAlertsEnabled
    ) {
        throw new TypeError('Scheduled seat alerts are unavailable on this server.');
    }
    const windows = policy?.sessionOfferWindowsByApplication;
    return windows && Object.hasOwn(windows, command.aggregateRef.applicationId)
        ? { sessionOfferWindows: windows[command.aggregateRef.applicationId] }
        : {};
}
