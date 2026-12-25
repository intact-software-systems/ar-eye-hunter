import { expect, it } from 'vitest';

import {
    createAlmSeverePhaseEndReadings,
    type AlmSeverePhaseEndReadDependencies
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-phase-end-readings.ts';

import { toLinkEstimateFigures } from './alm-severe-link-estimate-fixture.ts';

function createReadings(change: Partial<AlmSeverePhaseEndReadDependencies>) {
    return createAlmSeverePhaseEndReadings({
        readLinkEstimates: async () => toLinkEstimateFigures(),
        readServerResends: async () => ({ republished: 1, recipientsResent: 2 }),
        nowEpochMs: () => 1000,
        ...change
    });
}

it('ask each page once per judged phase and the server once per phase, the set-up and the tail included', async () => {
    const readings = createReadings({});
    for (const phase of ['set-up', 'settled', 'bad', 'recovery', 'tail'] as const) {
        readings.startReads(phase);
    }
    const { linkEstimates, serverResends } = await readings.readAll();

    expect(linkEstimates.map(({ phase, playerId }) => `${phase} ${playerId}`)).toEqual(
        ['settled', 'bad', 'recovery'].flatMap((phase) => [
            `${phase} publisher`,
            `${phase} joining-publisher`,
            `${phase} subscriber`
        ])
    );
    expect(linkEstimates[0]).toEqual({
        phase: 'settled',
        playerId: 'publisher',
        atEpochMs: 1000,
        answer: { kind: 'read', figures: toLinkEstimateFigures() }
    });
    expect(serverResends.map(({ phase }) => phase)).toEqual(['set-up', 'settled', 'bad', 'recovery', 'tail']);
    expect(serverResends[0].answer).toEqual({ kind: 'read', counts: { republished: 1, recipientsResent: 2 } });
});

it('keep a page without a connection apart from a read that failed, and fail the run for neither', async () => {
    const readings = createReadings({
        readLinkEstimates: async (playerId) => {
            if (playerId === 'publisher') {
                throw new Error('page closed');
            }
            return playerId === 'subscriber' ? undefined : toLinkEstimateFigures();
        },
        readServerResends: async () => {
            throw new Error('HTTP 403');
        }
    });
    readings.startReads('bad');
    const { linkEstimates, serverResends } = await readings.readAll();

    expect(linkEstimates.map(({ answer }) => answer)).toEqual([
        { kind: 'failed', reason: 'page closed' },
        { kind: 'read', figures: toLinkEstimateFigures() },
        { kind: 'not-connected' }
    ]);
    expect(serverResends.map(({ answer }) => answer)).toEqual([{ kind: 'failed', reason: 'HTTP 403' }]);
});

it('state when a slow page answered, not when it was asked', async () => {
    const slow = Promise.withResolvers<undefined>();
    let nowEpochMs = 1000;
    const readings = createReadings({ readLinkEstimates: async () => await slow.promise, nowEpochMs: () => nowEpochMs });
    readings.startReads('settled');
    nowEpochMs = 1400;
    slow.resolve(undefined);

    expect((await readings.readAll()).linkEstimates.map(({ atEpochMs }) => atEpochMs)).toEqual([1400, 1400, 1400]);
});
