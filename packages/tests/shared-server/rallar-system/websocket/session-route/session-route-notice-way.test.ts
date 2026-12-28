import { expect, it } from 'vitest';

import { SessionRouteNoticeWay } from '@shared-server/rallar-system/websocket/session-route/session-route-notice-way.ts';
import { SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';

import { CHANNEL, SESSION } from './session-route-test-cluster.ts';

it('keeps nothing of a claim once it is answered: the same claim made anew is repeated after a second again', async () => {
    let nowMs = 1_000;
    const publishedAtMs: number[] = [];
    const view = new SessionRouteView({ holderId: 'own', nowMs: () => nowMs, isOwnLeaseValid: () => true });
    const way = new SessionRouteNoticeWay({
        transport: {
            publish: () => {
                publishedAtMs.push(nowMs);
                return Promise.resolve();
            },
            subscribe: () => Promise.resolve()
        },
        channel: CHANNEL,
        view,
        nowMs: () => nowMs,
        onFailure: (error) => {
            throw error;
        },
        onPublishedAgain: () => {}
    });
    const repeatForSeconds = async (seconds: number) => {
        for (let second = 0; second < seconds; second += 1) {
            nowMs += 1_000;
            await way.repeatUnansweredClaims(new AbortController().signal);
        }
    };
    const claim = () => {
        const registered = view.registerConnect({
            sessionId: SESSION,
            generationId: 'g2',
            generationVersion: 2,
            predecessors: [{ holderId: 'other', recordKey: 'other:g1' }],
            startedAtMs: nowMs
        });
        if (registered.status === 'registered' && registered.claim) {
            way.publishClaim(registered.claim);
        }
    };
    claim();
    await repeatForSeconds(7);
    expect(publishedAtMs).toEqual([1_000, 2_000, 4_000, 8_000]);

    view.applyRelease({ kind: 'session-route-release', sessionId: SESSION, holderId: 'other', belowGenerationVersion: 2 });
    await repeatForSeconds(1);
    claim();
    await repeatForSeconds(1);

    expect(publishedAtMs.slice(4)).toEqual([9_000, 10_000]);
});
