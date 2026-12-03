import type { ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import { validateALParkedControlIdentity } from '../../delivery/al-control-identity-conflict.ts';
import type { ALOutboundAdmissionEffectStore } from '../admission/al-outbound-admission-effect-store.ts';
import type { ALOutboundPendingControl } from './al-outbound-control-admission.ts';
import type { ALOutboundControlAdmissionResult } from './read-al-outbound-recipient-proof.ts';

/**
 * What a control's park answers from the row its slot holds: the slot holds one control, so a repeat of the parked one
 * waits on it and a control of other content under its identity is refused. A row that does not decode, or holds
 * other work, fails closed.
 */
export async function readALOutboundParkedControlAnswer<TPrepared>(
    effectStore: Pick<ALOutboundAdmissionEffectStore<TPrepared>, 'readWorkSnapshot'>,
    retained: ResourceEntry,
    pending: ALOutboundPendingControl
): Promise<ALOutboundControlAdmissionResult> {
    const parked = (await effectStore.readWorkSnapshot(retained, undefined)).payload;
    if (parked.kind !== 'admit-control') {
        throw new ALAdmissionCorruptionError(
            JSON.stringify(retained.key),
            new TypeError('A parked control slot holds other work')
        );
    }
    return validateALParkedControlIdentity(pending.msg, parked.msg).left ?? { kind: 'pending-control' };
}
