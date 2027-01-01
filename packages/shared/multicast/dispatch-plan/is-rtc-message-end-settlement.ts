import type { ALDeliveryAdmissionVerdict, ALDeliverySettlement } from '../../alm/delivery/al-delivery-lifecycle.ts';

/** Whether the settlement ends its message here; an attempt whose claim was lost does not, as its row runs again. */
export function isRtcMessageEndSettlement(settlement: ALDeliverySettlement): boolean {
    switch (settlement.kind) {
        case 'acknowledgement':
            return settlement.complete;
        case 'admission':
            return isRefusedAdmission(settlement.verdict);
        case 'receipt-exhausted':
        case 'relay-rejected':
        case 'expired':
        case 'superseded':
        case 'cancelled':
            return true;
        default:
            return false;
    }
}

/** A retained forward replayed after its room changed may be refused; it then has no row that runs. */
function isRefusedAdmission(verdict: ALDeliveryAdmissionVerdict): boolean {
    switch (verdict.kind) {
        case 'admitted':
        case 'duplicate':
        case 'pending':
        case 'deferred':
        case 'storage-unavailable':
            return false;
        default:
            return true;
    }
}
