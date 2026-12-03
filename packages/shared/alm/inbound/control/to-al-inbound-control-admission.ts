import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundControlAdmissionResult } from './al-inbound-control-admission.ts';

/**
 * What a control's admission states, at ingress and on its replay alike: a control its inbound store, or its
 * outbound owner's hand-over, could not persist reads as unpersisted; any other is handled only once committed.
 */
export function toALInboundControlAdmission(
    admitted: ALInboundControlAdmissionResult,
    handedOver: ALInboundMessageRuntime.UnpersistedControl | undefined
): ALInboundMessageRuntime.Admission {
    if (admitted.kind === 'pending-control') {
        return { kind: 'pending-admission' };
    }
    const unpersisted = admitted.kind === 'storage-unavailable' ? admitted : handedOver;
    return unpersisted === undefined
        ? { kind: 'control', handled: admitted.kind === 'committed' && admitted.acceptance.handled }
        : { kind: 'unpersisted-control', unavailable: { cause: unpersisted.cause, detail: unpersisted.detail } };
}
