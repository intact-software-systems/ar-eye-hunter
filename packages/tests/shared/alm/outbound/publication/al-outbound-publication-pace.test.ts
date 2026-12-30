import { describe, expect, it } from 'vitest';

import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { toALPublicationStreamKey } from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import { ALOutboundPublicationStage } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import { isSameALPublicationPolicy } from '@shared/alm/outbound/publication/compute-al-publication-reconfiguration.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

const START_MS = 1_760_000_000_000;
const PACED: ALPublicationPolicy = {
    cadenceMs: 100,
    slowestCadenceMs: 350,
    retainNewest: 1,
    drain: { messages: 8, bytes: 65_536 }
};
const { slowestCadenceMs: _, ...FIXED } = PACED;

interface PaceRun {
    readonly policy: ALPublicationPolicy;
    /** Whether the path is full so many milliseconds into the run. */
    readonly isFullAt: (elapsedMs: number) => boolean;
    readonly durationMs: number;
    /** How long each value lives, 1,000 ms where it is not stated. */
    readonly lifetimeMs?: number;
    /** Only the values published until then; every one where it is not stated. */
    readonly lastPublishedAtMs?: number;
}

/** Publishes a value each 50 ms and runs the engine each 10 ms; answers when each value left, and which it was. */
async function readSentValues(run: PaceRun) {
    const { policy, isFullAt, durationMs, lifetimeMs = 1_000, lastPublishedAtMs = durationMs } = run;
    let elapsedMs = 0;
    let looks = 0;
    const nowMs = () => START_MS + elapsedMs;
    const engine = new InboxOutboxEngine({ nowEpochMs: nowMs, random: () => 0.5, reportTaskFailure: () => undefined });
    const sent: { atMs: number; publishedAtMs: number; }[] = [];
    const stage = new ALOutboundPublicationStage<number>({
        taskId: 'stage',
        queueEngine: engine,
        clock: { nowMs },
        limits: AL_PUBLICATION_STAGE_LIMITS,
        isPathFull: () => {
            looks += 1;
            return isFullAt(elapsedMs);
        },
        submit: async (selected) => {
            sent.push(...selected.map(({ context }) => ({ atMs: elapsedMs, publishedAtMs: context })));
            return [];
        },
        settle: () => undefined,
        diagnostics: () => undefined
    });
    for (; elapsedMs < durationMs; elapsedMs += 10) {
        if (elapsedMs % 50 === 0 && elapsedMs <= lastPublishedAtMs) {
            const message = newALUnicastMessage({
                createdAtEpochMs: nowMs(),
                senderId: 'self',
                route: { topicId: 'arena', resourceId: 'entity-1', contextId: 'room-1' },
                toPeerId: 'peer-1',
                typeId: 'arena.pose.v1',
                resource: {}
            });
            const msg = { ...message, constraints: { expiresAtMs: nowMs() + lifetimeMs } };
            stage.stage({ msg, streamKey: toALPublicationStreamKey(msg), carrier: 'rtc', policy, bytes: 100, context: elapsedMs });
        }
        await engine.runOnce();
        await engine.stop();
    }
    return { sent, sentAtMs: sent.map(({ atMs }) => atMs), looks };
}

describe('the pace of a live channel that states the slowest cadence it accepts', () => {
    it('is the wanted cadence while the path is free', async () => {
        const { sentAtMs } = await readSentValues({ policy: PACED, isFullAt: () => false, durationMs: 500 });

        expect(sentAtMs).toEqual([0, 100, 200, 300, 400]);
    });

    it('is the slowest cadence while the path stays full, and the newest value is the one that leaves', async () => {
        const { sent } = await readSentValues({ policy: PACED, isFullAt: () => true, durationMs: 1_100 });

        expect(sent).toEqual([
            { atMs: 0, publishedAtMs: 0 },
            { atMs: 350, publishedAtMs: 350 },
            { atMs: 700, publishedAtMs: 700 },
            { atMs: 1_050, publishedAtMs: 1_050 }
        ]);
    });

    it('takes the first turn after the path is free, and is back at the wanted cadence at once', async () => {
        const { sentAtMs } = await readSentValues({
            policy: PACED,
            isFullAt: (elapsedMs) => elapsedMs > 50 && elapsedMs < 250,
            durationMs: 600
        });

        expect(sentAtMs).toEqual([0, 300, 400, 500]);
    });

    it('lets a value go before its deadline, however slow the cadence may be', async () => {
        const { sent } = await readSentValues({
            policy: { ...PACED, slowestCadenceMs: 5_000 },
            isFullAt: () => true,
            durationMs: 1_500,
            lastPublishedAtMs: 50
        });

        expect(sent).toEqual([{ atMs: 0, publishedAtMs: 0 }, { atMs: 1_000, publishedAtMs: 50 }]);
    });

    it('takes up a changed slowest cadence', async () => {
        const slower = { ...PACED, slowestCadenceMs: 1_000 };

        expect(isSameALPublicationPolicy(PACED, slower)).toBe(false);
        expect(isSameALPublicationPolicy(PACED, { ...PACED })).toBe(true);
    });

    it('stays at the wanted cadence on a full path without a slowest cadence, and never looks at the path', async () => {
        const { sentAtMs, looks } = await readSentValues({ policy: FIXED, isFullAt: () => true, durationMs: 500 });

        expect(sentAtMs).toEqual([0, 100, 200, 300, 400]);
        expect(looks).toBe(0);
    });
});
