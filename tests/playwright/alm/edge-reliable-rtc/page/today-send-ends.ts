import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';

import type { ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import { toHandOver, toSendEnd } from './to-send-end.ts';

/** Writes what today's handles state of their messages to the trial's records. */
export class TodaySendEnds {
    private readonly handleByRecord = new Map<EdgeTrialSendRecord, RallarMessageHandle>();

    follow(record: EdgeTrialSendRecord, handle: RallarMessageHandle): void {
        this.handleByRecord.set(record, handle);
        record.msgId = handle.msgId;
        handle.onEvent((lifecycle) => {
            writeStated(record, lifecycle);
        });
    }

    /** A handle states no event when its deadline passes: only a reading of it finds the message expired. */
    readOpenHandles(): void {
        for (const [record, handle] of this.handleByRecord) {
            if (record.endedAtMs === undefined) {
                writeStated(record, handle.lifecycle());
            }
        }
    }
}

/** The hand-over is kept as first stated, since the server's receipts move who is unconfirmed after it. */
function writeStated(record: EdgeTrialSendRecord, lifecycle: ALDeliveryLifecycle): void {
    const { state, endedAtMs } = toSendEnd(record, lifecycle, Date.now());
    record.state = state;
    record.endedAtMs = endedAtMs;
    record.handedOver ??= toHandOver(record, lifecycle);
}
