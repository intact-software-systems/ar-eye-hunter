// @vitest-environment happy-dom
import {
    assert,
    expect,
    it
} from 'vitest';

import {
    changeRoomEvent,
    createRoomEvent,
    projectRoomEvent
} from '@shared/api/room-events/room-event.ts';

import { eventGames } from '../../fixtures/event-games.ts';
import { readHostChoices } from '../../src/game-night/lobby/read-host-choices.ts';
import {
    nightTitle,
    readNightTitle,
    readRotation
} from '../../src/game-night/round.ts';
import {
    courtGames,
    matchedNight,
    supportsCourtActivities,
    tableLayouts
} from '../../src/game-night/table-layout.ts';

const secondGames = [...eventGames, ['hearts', 'Hearts']] as const;
const pairs = eventGames.flatMap(([game, first]) =>
    secondGames.filter(([id]) => id !== game).map(([secondGame, second]) => ({ game, secondGame, first, second }))
);

function hostForm(game: string, secondGame: string) {
    const form = new FormData();
    form.set('game', game);
    form.set('secondGame', secondGame);
    form.set('twoTables', 'on');
    form.set('timed', 'on');
    return form;
}

it.each(pairs)('$first + $second offers a seat and recovers both choices after release', ({ game, secondGame, first, second }) => {
    const form = hostForm(game, secondGame);
    const prefix = first + ' + ' + second + ' · ';
    const name = 'Ada · ';
    const host = name + '🎲'.repeat(64 - prefix.length - name.length);
    const choices = readHostChoices(form, host);
    assert(typeof choices !== 'string');
    const expectedLayout = secondGame === 'hearts' ? 'hearts' : 'double';
    assert(choices.layout === expectedLayout);
    expect(choices).toMatchObject({ game, secondGame, displayName: host, timed: false });
    expect(typeof readHostChoices(form, host + 'a')).toBe('string');
    const title = nightTitle(choices.game, host, choices);
    expect(title).toBe(prefix + host);
    expect(readNightTitle(title)).toEqual({ game, secondGame, host, timed: false });

    const [firstCapacity, secondCapacity] = tableLayouts[choices.layout].capacities;
    const courts = [
        { groupId: 'first', capacity: firstCapacity, activity: choices.game },
        { groupId: 'second', capacity: secondCapacity, activity: choices.secondGame }
    ];
    expect(supportsCourtActivities(courts)).toBe(true);
    const event = createRoomEvent({
        lobby: { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' },
        organizerId: 'host',
        guestHosted: true,
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 60000, courts }
    });
    const offered = changeRoomEvent({
        event,
        principalId: 'guest',
        nowEpochMs: 2,
        command: { action: 'propose', partyId: 'guest', players: ['guest'], activity: secondGame }
    });
    expect(projectRoomEvent(offered, 'guest').offer).toMatchObject({ groupId: 'second', occurrence: 1 });

    const release = { action: 'release', groupId: 'second', occurrence: 1, requeue: false } as const;
    const change = { event: offered, principalId: 'host', nowEpochMs: 3 };
    if (secondGame === 'hearts') {
        expect([firstCapacity, secondCapacity]).toEqual([2, 4]);
        expect(() => changeRoomEvent({ ...change, command: { ...release, activity: game } })).toThrow(TypeError);
        const released = changeRoomEvent({ ...change, command: release });
        const resumed = projectRoomEvent(released, 'guest');
        expect(resumed.offer).toBeNull();
        expect(resumed.courts.map((court) => court.activity)).toEqual([game, 'hearts']);
        expect(readRotation(resumed.courts, title)).toEqual([]);
        return;
    }
    const third = eventGames.find(([id]) => id !== game && id !== secondGame);
    assert(third);
    expect(() => changeRoomEvent({ ...change, command: { ...release, activity: third[0] } })).toThrow(TypeError);
    const released = changeRoomEvent({ ...change, command: { ...release, activity: game } });
    const resumed = projectRoomEvent(released, 'guest');
    expect(resumed.offer).toBeNull();
    expect(resumed.courts.map((court) => court.activity)).toEqual([game, game]);
    expect(readRotation(resumed.courts, title)).toEqual([game, secondGame]);
});

it.each(['signal-runs', 'hearts'])('requires two human tables when pairing Mist Patrol with %s', (second) => {
    const form = hostForm('mist-patrol', second);
    form.set('computer', 'on');
    expect(typeof readHostChoices(form, 'Ada')).toBe('string');
    form.delete('computer');
    form.delete('twoTables');
    expect(typeof readHostChoices(form, 'Ada')).toBe('string');
});

it('reserves the four-seat court for Hearts and requires a two-seat Table game first', () => {
    const first = { groupId: 'first', capacity: 2 };
    const second = { groupId: 'second', capacity: 4 };
    expect(supportsCourtActivities([first, second])).toBe(false);
    expect(supportsCourtActivities([{ ...first, activity: 'hearts' }, { ...second, activity: 'hex' }])).toBe(false);
    expect(supportsCourtActivities([{ ...first, activity: 'hex' }, { ...second, activity: 'chess' }])).toBe(false);
    expect(typeof readHostChoices(hostForm('hearts', 'hex'), 'Ada')).toBe('string');
});

it('offers each mixed game once for both courts and untimed party matches', () => {
    const expected = eventGames.map(([game]) => game).sort();
    expect(courtGames.toSorted()).toEqual(expected);
    expect(matchedNight.games.toSorted()).toEqual(expected);
    expect(matchedNight).toMatchObject({ layout: 'double', timed: false });
});

it.each(eventGames)('offers an optional clock for %s with a human or computer', (game) => {
    const form = new FormData();
    form.set('game', game);
    expect(readHostChoices(form, 'Ada')).toMatchObject({ game, layout: 'single', timed: false });
    form.set('timed', 'on');
    expect(readHostChoices(form, 'Ada')).toMatchObject({ game, layout: 'single', timed: true });
    form.set('computer', 'on');
    expect(readHostChoices(form, 'Ada')).toMatchObject({ game, layout: 'mixed', timed: true });
});
