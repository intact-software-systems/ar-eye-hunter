import { describe, expect, it } from 'vitest';

import {
    createDefaultWsQueueBoxServerCapacityCounts,
    WsQueueBoxServerCapacityCounts
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

describe('the WS server capacity counts', () => {
    it('reads as unenforced, with the configured figures and nothing counted, before any gate counts', () => {
        expect(createDefaultWsQueueBoxServerCapacityCounts().getCounts()).toEqual({
            enforced: false,
            limits: WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
            wouldRefuse: {
                frameRate: 0,
                frameBytes: 0,
                framesInFlight: 0,
                bytesInFlight: 0,
                sendRate: 0,
                sendBytes: 0,
                liveMessages: 0,
                liveBytes: 0,
                tracks: 0,
                deadlineHorizon: 0,
                idLength: 0
            },
            peaks: {
                framesInFlight: 0,
                bytesInFlight: 0,
                liveMessages: 0,
                liveBytes: 0,
                tracks: 0,
                deepestDraws: { frameRate: 0, frameBytes: 0, sendRate: 0, sendBytes: 0 },
                farthestDeadlineAheadMs: { data: 0, signal: 0 }
            },
            longestKeys: { messageId: 0, orderingKey: 0, semanticKey: 0, supersedenceKey: 0, replacesMessageId: 0 },
            held: { connections: 0, senders: 0 }
        });
    });

    it('answers a copy of what it counted, which a later count leaves unchanged', () => {
        const counts = createDefaultWsQueueBoxServerCapacityCounts();
        counts.recordRefusal({ code: 'capacity', limit: 'tracks', message: 'tracks' });
        const read = counts.getCounts();

        counts.recordRefusal({ code: 'capacity', limit: 'tracks', message: 'tracks' });

        expect(read.wouldRefuse.tracks).toBe(1);
        expect(counts.getCounts().wouldRefuse.tracks).toBe(2);
    });

    it('refuses to construct over figures that fail validation, naming each', () => {
        const invalid: WsQueueBoxServerCapacityLimits = {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
            sender: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender, tracks: 0, idCharacters: -1 }
        };

        expect(() => new WsQueueBoxServerCapacityCounts(invalid)).toThrow(/sender\.idCharacters.*sender\.tracks/);
    });
});
