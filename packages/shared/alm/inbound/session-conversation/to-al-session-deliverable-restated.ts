import type { ALInboundAdmissionMutation } from '../al-inbound-admission-store.ts';
import { isALSessionConversation } from './al-session-conversation.ts';

/**
 * The mutations, each session record among them restating, for every stored copy it lists whose slot they write, until
 * when the page can still deliver it: that slot's end. No row that delivers a copy outlives its slot.
 */
export function toALSessionDeliverableRestated(
    mutations: readonly ALInboundAdmissionMutation[]
): readonly ALInboundAdmissionMutation[] {
    const slotEndsMs = new Map<string, number>();
    for (const mutation of mutations) {
        if (mutation.kind === 'set-buffered') {
            slotEndsMs.set(toSlotName(mutation.snapshot.trackKey, mutation.snapshot.seq), mutation.expireAtTimestamp);
        }
    }
    return mutations.map((mutation) => {
        if (mutation.kind !== 'set-ordering' || !isALSessionConversation(mutation.snapshot)) {
            return mutation;
        }
        const conversation = mutation.snapshot;
        const arrived = conversation.arrived.map((each) => {
            const slotEndMs = slotEndsMs.get(toSlotName(mutation.trackKey, each.seq));
            return slotEndMs === undefined ? each : { ...each, deliverableUntilMs: slotEndMs };
        });
        return { ...mutation, snapshot: { ...conversation, arrived } };
    });
}

function toSlotName(trackKey: string, seq: number): string {
    return `${trackKey}\n${seq}`;
}
