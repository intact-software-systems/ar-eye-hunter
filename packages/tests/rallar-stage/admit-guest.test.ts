// @vitest-environment happy-dom
import '../setup-browser-indexeddb.ts';

import { afterEach, expect, it, vi } from 'vitest';

import { admitGuest } from '../../../apps/rallar-stage/src/follow/admit-guest.ts';
import { STAGE_SCOPE } from '../../../apps/rallar-stage/src/show/show-topic.ts';

afterEach(() => void vi.unstubAllGlobals());

const roomIsFull = async (): Promise<Response> =>
    Response.json({
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'group-full',
        status: 409,
        message: 'The room is full.',
        issues: null,
        denial: null,
        retry: null
    }, { status: 409 });
const networkFails = async (): Promise<Response> => {
    throw new TypeError('Failed to fetch');
};

/** The refusals of two tries with the same name and code, and the request ids the server saw. */
async function joinTwice(groupId: string, answer: () => Promise<Response>) {
    const requestIds: string[] = [];
    vi.stubGlobal('fetch', (address: string) => {
        requestIds.push(address.split('/requests/')[1]);
        return answer();
    });
    const guest = { roomRef: { ...STAGE_SCOPE, groupId }, invitationSecret: 'a'.repeat(64), displayName: 'Ada' };
    const refusals = [(await admitGuest(guest)).left, (await admitGuest(guest)).left];
    return { refusals, requestIds };
}

it('asks anew after the server refused, so that a place that came free can be taken', async () => {
    const { refusals, requestIds } = await joinTwice('full-room', roomIsFull);
    expect(refusals).toEqual(['room-full', 'room-full']);
    expect(new Set(requestIds).size).toBe(2);
});

it('repeats the same request after a failure of the network, which can have hidden an admission', async () => {
    const { refusals, requestIds } = await joinTwice('unheard-room', networkFails);
    expect(refusals).toEqual(['unreachable', 'unreachable']);
    expect(new Set(requestIds).size).toBe(1);
});
