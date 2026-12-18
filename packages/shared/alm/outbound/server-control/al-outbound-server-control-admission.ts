import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { AL_CONTROL_ORDERING_REPORT_TYPE_ID } from '../../../al-contracts/al-control-type-ids.ts';
import type { ALWorkClaimRun } from '../../work/al-work-loop.ts';
import type { ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import type { ALOutboundPendingControl } from '../control/al-outbound-control-admission.ts';
import type { ALOutboundReceiptAdmission } from '../control/al-outbound-receipt-admission.ts';
import type { ALOutboundControlAdmissionResult } from '../control/read-al-outbound-recipient-proof.ts';

type ALOutboundServerControlOwner = Pick<ALOutboundReceiptAdmission<never>, 'admit' | 'replay'>;

export namespace ALOutboundServerControlAdmission {
    export interface Input {
        readonly receipts: ALOutboundServerControlOwner;
        readonly orderingReports: ALOutboundServerControlOwner;
    }
}

/**
 * The WS server's own word about a message this owner sent, admitted apart from peer controls: a receipt moves the
 * receipt row, and an ordering report the shared head its carriers read (`ALOutboundOrderingReportAdmission`).
 */
export class ALOutboundServerControlAdmission {
    readonly #input: ALOutboundServerControlAdmission.Input;

    constructor(input: ALOutboundServerControlAdmission.Input) {
        this.#input = input;
    }

    async admit(control: ALMessage, arrivedAtMs: number): Promise<ALOutboundControlAdmissionResult> {
        return await this.toOwner(control).admit(control, arrivedAtMs);
    }

    async replay(payload: ALOutboundPendingControl, claimRun: ALWorkClaimRun): Promise<ALWorkOutcome> {
        return await this.toOwner(payload.msg).replay(payload, claimRun);
    }

    private toOwner(control: ALMessage): ALOutboundServerControlOwner {
        return control.payload.typeId === AL_CONTROL_ORDERING_REPORT_TYPE_ID
            ? this.#input.orderingReports
            : this.#input.receipts;
    }
}
