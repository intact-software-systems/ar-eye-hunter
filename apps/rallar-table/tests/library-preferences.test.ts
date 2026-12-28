import {
    describe,
    expect,
    it
} from 'vitest';

import { readLibraryPreferences, recordPlay } from '../src/library/library-preferences.ts';

const setup = { id: 'mancala', count: 2, seat: 1, level: 'Easy' } as const;

describe('Library preferences', () => {
    it('only restores current games, allowed seats, player counts and levels', () => {
        const stale = {
            favorites: ['removed', 'ludo', 'ludo', false],
            recent: [
                null,
                { ...setup, id: 'gone' },
                { ...setup, count: 3 },
                { ...setup, seat: 2 },
                { ...setup, seat: 0.5 },
                { ...setup, level: 'Beginner' },
                { ...setup, extra: true },
                setup
            ]
        };
        expect(readLibraryPreferences(stale)).toEqual({ favorites: ['ludo'], recent: [setup] });
        expect(readLibraryPreferences('stale')).toEqual({ favorites: [], recent: [] });
    });

    it('keeps three distinct games, promotes a rematch and replaces its seat', () => {
        let library = readLibraryPreferences(undefined);
        for (const id of ['mancala', 'reversi', 'chess', 'checkers', 'chess']) {
            library = recordPlay(library, { ...setup, id });
        }
        const rematch = { ...setup, id: 'reversi', seat: 0 };
        const played = recordPlay(library, rematch);
        expect(played.recent).toEqual([rematch, { ...setup, id: 'chess' }, { ...setup, id: 'checkers' }]);
    });
});

it('restores qualified difficulty choices without promoting another game to five levels', () => {
    const beginner = { ...setup, id: 'hex', level: 'Beginner' };
    const expert = { ...setup, id: 'four-in-a-row', level: 'Expert' };
    const recent = [beginner, { ...setup, level: 'Expert' }, expert, setup];
    expect(readLibraryPreferences({ recent }).recent).toEqual([beginner, expert, setup]);
});
