import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { decodeViewInvalidationMessage, decodeViewResync } from '@shared/api/views/view-invalidation.ts';
import assert from 'node:assert/strict';
import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';

/** Validates view frames and records room controls; the original socket survives the subscriber-loss phase. */
export class ViewPushProofSocket extends ClusterProofSocket {
    static async open(input: ClusterProofSocket.TicketInput): Promise<ViewPushProofSocket> {
        return await new ViewPushProofSocket(await writeClusterProofSocketTarget(input), {
            label: `view-push ${input.session.label}`,
            closeReason: 'view-push-proof-complete',
            timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        }).opened();
    }

    protected override acceptFrame(frame: ALMessage): void {
        if (frame.route.topicId === AppTopics.viewInvalidated) {
            decodeViewInvalidationMessage(frame);
        }
        else if (frame.route.topicId === AppTopics.viewResync) {
            assert.deepEqual(frame.payload.typeId, AppTopics.viewResync);
            decodeViewResync(JSON.parse(frame.payload.resource));
        }
    }
}
