import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import { toNoStoredTopics, toPlannerWithResends, toWholeRoomAudience } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/fallback-arm-plugin.ts';

const PLANNER = new URL(
    '../../../../shared/alm/outbound/fallback-carrier/to-al-outbound-fallback-carrier-planner.ts',
    import.meta.url
);

const AUDIENCE = new URL('../../../../shared/al-contracts/al-frozen-multicast-audience.ts', import.meta.url);

describe('the resends the trial gives an arm\'s RTC leg', () => {
    it('leave the planner as it ships when the arm asks for one', async () => {
        const source = await readFile(PLANNER, 'utf8');

        expect(toPlannerWithResends(source, 1)).toBe(source);
        expect(toPlannerWithResends(source, 3)).toContain('const FALLBACK_LEG_MAX_RECEIPT_RESENDS = 3;');
    });

    it('are refused when the planner no longer states them', () => {
        expect(() => toPlannerWithResends('export const other = 1;', 3)).toThrow('does not state its resends');
    });
});

describe('the server copy of an arm that hands over the whole room', () => {
    it('takes no confirmed recipient off', async () => {
        const source = await readFile(AUDIENCE, 'utf8');

        expect(toWholeRoomAudience(source)).not.toBe(source);
        expect(toWholeRoomAudience(source)).toContain('const recipientPeerIds = frozen.recipientPeerIds;');
    });

    it('is refused when the hand-over no longer states where it takes them off', () => {
        expect(() => toWholeRoomAudience('export const other = 1;')).toThrow('does not take the confirmed recipients off');
    });
});

it('reads every topic as live only for the arm that narrows everywhere', async () => {
    const source = await readFile(new URL('../../../../shared/api/ws-topic-policy/is-rallar-server-ws-live-only-message.ts', import.meta.url), 'utf8');

    expect(toNoStoredTopics(source)).toContain('return fanouts.length > 0;');
    expect(() => toNoStoredTopics('')).toThrow('does not state its answer');
});
