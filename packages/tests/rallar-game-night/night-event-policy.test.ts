import { expect, it } from 'vitest';

import { activityNames, isNightCourt } from '../../../apps/rallar-game-night/night-activities.ts';
import { nightEventPolicy } from '../../../apps/rallar-game-night/night-event-policy.ts';
import { eventGames } from '../../../apps/rallar-table/tests/game-night/event-games.ts';

const policy = nightEventPolicy({
    night: 'https://night.test',
    table: 'https://table.test',
    cards: 'https://cards.test',
    party: 'https://party.test'
});

it('keeps three courts and the server results for Hearts and Trivia', () => {
    expect(policy).toMatchObject({ maximumCourts: 3, defaultCapacity: 6, maximumCapacity: 6 });
    expect(policy.courtActivities?.toSorted()).toEqual([...eventGames.map(([game]) => game), 'hearts', 'trivia'].sort());
    expect(policy.courtDestinations?.filter(({ result }) => result.from === 'room-save')).toMatchObject([
        { activity: 'hearts', capacity: 4, launchUrl: 'https://cards.test/' },
        { activity: 'trivia', capacity: 6, minimumPlayers: 2, launchUrl: 'https://party.test/' }
    ]);
});

it.each(eventGames)('launches %s for two players and shows its public name', (activity, name) => {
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
