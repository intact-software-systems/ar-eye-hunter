import { expect, it, vi } from 'vitest';

import { activityNames, isNightCourt } from '../../../apps/rallar-game-night/night-activities.ts';
import { nightEventPolicy } from '../../../apps/rallar-game-night/night-event-policy.ts';
import { replayedGames } from '../../../apps/rallar-table/fixtures/event-games.ts';

// Friend Checkers counts its own rules version, and the court keeps the version of the rules that its pages replay.
vi.mock('../../../apps/rallar-table/src/games.ts', async (load) => {
    const games = await load<typeof import('../../../apps/rallar-table/src/games.ts')>();
    return { ...games, checkersGame: { ...games.checkersGame, version: 7 } };
});

const policy = nightEventPolicy({
    night: 'https://night.test',
    table: 'https://table.test',
    cards: 'https://cards.test',
    party: 'https://party.test'
});

it('keeps three courts with player agreement for Hearts and a server result for Trivia', () => {
    expect(policy).toMatchObject({ maximumCourts: 3, defaultCapacity: 6, maximumCapacity: 6 });
    expect(policy.courtActivities?.toSorted()).toEqual([...replayedGames.map(([game]) => game), 'hearts', 'trivia'].sort());
    const otherCourts = policy.courtDestinations?.filter(({ destination }) => destination.applicationId !== 'rallar-table');
    expect(otherCourts).toEqual([
        {
            activity: 'hearts',
            capacity: 4,
            destination: { applicationId: 'rallar-cards', workspaceId: 'default' },
            launchUrl: 'https://cards.test/',
            returnUrl: 'https://night.test/',
            protocol: 'hearts.v2',
            result: { from: 'player-agreement' }
        },
        {
            activity: 'trivia',
            capacity: 6,
            minimumPlayers: 2,
            destination: { applicationId: 'rallar-party', workspaceId: 'default' },
            launchUrl: 'https://party.test/',
            returnUrl: 'https://night.test/',
            protocol: 'trivia',
            result: { from: 'room-save', authority: 'trivia', namespace: 'rallar-party', storeName: 'trivia' }
        }
    ]);
});

it.each(replayedGames)('launches %s for two players and shows its public name', (activity, name) => {
    expect(policy.courtDestinations?.find((court) => court.activity === activity)).toEqual({
        activity,
        capacity: 2,
        destination: { applicationId: 'rallar-table', workspaceId: 'default' },
        launchUrl: 'https://table.test/' + (activity === 'checkers' ? 'checkers-court' : 'table-court/' + activity),
        returnUrl: 'https://night.test/',
        protocol: activity + '.v1',
        result: { from: 'player-agreement' }
    });
    expect(isNightCourt(activity, 2)).toBe(true);
    expect(isNightCourt(activity, 4)).toBe(false);
    expect(activityNames[activity]).toBe(name);
});

it('offers no game that needs dice or hidden values', () => {
    expect(policy.courtActivities).not.toContain('battleship');
    expect(isNightCourt('backgammon', 2)).toBe(false);
});
