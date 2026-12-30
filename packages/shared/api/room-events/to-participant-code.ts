import { fnv1a64 } from '../../queuebox/AppQueueIdentity.ts';

export function toParticipantCode(principalId: string) {
    return '#' + fnv1a64(principalId).slice(-7).toUpperCase();
}
