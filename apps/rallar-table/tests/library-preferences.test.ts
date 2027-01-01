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
                { ...setup, level: 'Unknown' },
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

for (const id of ['mancala', 'battleship', 'dominoes', 'ludo', 'chinese-checkers', 'backgammon', 'nine-mens-morris', 'go', 'go-13', 'go-19']) {
    it.each(['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'])(`restores ${id} on %s alongside other games`, (level) => {
        const beginner = { ...setup, id: 'hex', level: 'Beginner' };
        const expert = { ...setup, id: 'four-in-a-row', level: 'Expert' };
        const saved = { ...setup, id, level };
        const recent = [beginner, { ...setup, id: 'chess', level: 'Expert' }, expert, saved];
        expect(readLibraryPreferences({ recent }).recent).toEqual([beginner, expert, saved]);
    });
}
