import { expect, it } from 'vitest';

import { readRtcDispatchFloors } from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-rtc-dispatch.ts';

const primary = 'http://127.0.0.1:18160';
const secondary = 'http://127.0.0.1:18161';
const tertiary = 'http://127.0.0.1:18162';
const replay = {
    VITE_RALLAR_API_BASE_URL: primary,
    VITE_RALLAR_API_BASE_URL_B: secondary,
    VITE_RALLAR_API_BASE_URL_C: tertiary,
    RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control',
    RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: 'concurrent',
    RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'true',
    RALLAR_BLACK_BOX_DISPATCH_REPLAY: 'login75'
};

it.each([
    [primary, 367, 51067],
    [secondary, 345, 41563],
    [tertiary, 541, 15018]
] as const)('replays the first hundred local handler durations on %s in dispatch order', (url, first, total) => {
    const floors = readRtcDispatchFloors(replay, url);
    expect(floors).toHaveLength(100);
    expect(floors[0]).toBe(first);
    expect(floors.reduce((sum, ms) => sum + ms, 0)).toBe(total);
});

it('leaves dispatch-control unpaced without replay', () => {
    expect(readRtcDispatchFloors({ ...replay, RALLAR_BLACK_BOX_DISPATCH_REPLAY: undefined }, primary)).toEqual([]);
});

it.each([
    { RALLAR_BLACK_BOX_DISPATCH_REPLAY: 'unknown' },
    { RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'sustained' },
    { RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: 'waves' },
    { RALLAR_BLACK_BOX_SIGNALING_VARIANT: 'immediate' },
    { RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'false' },
    { RALLAR_BLACK_BOX_ANSWER_DELAY: 'server' },
    { VITE_RALLAR_API_BASE_URL: secondary }
])('rejects mismatched or combined treatment %o', (change) => {
    expect(() => readRtcDispatchFloors({ ...replay, ...change }, primary)).toThrow(/dispatch replay/i);
});
