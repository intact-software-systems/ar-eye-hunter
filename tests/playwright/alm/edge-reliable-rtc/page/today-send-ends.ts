import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';

import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import { toHandOver, toSendEnd } from './to-send-end.ts';

/** Writes what today's handles state of their messages to the trial's records. */
export class TodaySendEnds {
    private readonly handleByRecord = new Map<EdgeTrialSendRecord, RallarMessageHandle>();

    follow(record: EdgeTrialSendRecord, handle: RallarMessageHandle): void {
        this.handleByRecord.set(record, handle);
        handle.onEvent((lifecycle) => {
            const { confirmedRecipientPeerIds: confirmed, unconfirmedRecipientPeerIds: unconfirmed } =
                lifecycle.evidence;
            Object.assign(record, toSendEnd(record, lifecycle, Date.now()), {
                handedOver: toHandOver(lifecycle),
                receipt: { confirmed, unconfirmed }
            });
        });
    }

    /** A handle states no event when its deadline passes: only a reading of it finds the message expired. */
    readOpenHandles(): void {
        for (const [record, handle] of this.handleByRecord) {
            if (record.endedAtMs === undefined) {
                Object.assign(record, toSendEnd(record, handle.lifecycle(), Date.now()));
            }
        }
    }
}
