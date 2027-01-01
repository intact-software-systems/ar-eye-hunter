import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

import { Game } from '../../../apps/rallar-arena/src/game.tsx';
import LiveGames from '../../../apps/rallar-arena/src/live-games.tsx';
import { typingDestination } from '../../../apps/rallar-game-night/src/typing-court.tsx';
import { WelcomeForm } from '../../../apps/rallar-game-night/src/welcome.tsx';

const beacon = {
    gameKey: 'rallar-party/beacon-dash',
    title: 'Beacon Dash',
    app: 'Rallar Party',
    description: 'Maximum 6 players · Race to light the coast',
    href: undefined,
    artwork: undefined,
    action: undefined
};

afterEach(() => {
    vi.unstubAllGlobals();
});

it.each([
    { locale: 'ja-JP', intro: '海岸を照らそう', live: 'ライブ' },
    { locale: 'no-NO', intro: 'Lys opp kysten', live: 'Direkte' }
])('Arena presents Beacon Dash in $locale', ({ locale, intro, live }) => {
    vi.stubGlobal('navigator', { languages: ['fr-FR', locale] });
    const favorites = { saved: new Set<string>(), disabled: false, error: '', toggle: vi.fn() };
    expect(renderToStaticMarkup(createElement(Game, { ...beacon, favorites }))).toContain(intro);
    const games = [beacon];
    expect(renderToStaticMarkup(createElement(LiveGames, { games, visibleGames: games }))).toContain(live);
});

it.each([
    { locale: 'ja-JP', course: 'コース', language: 'ja', seats: '2〜6人' },
    { locale: 'nb-NO', course: 'Løype', language: 'nb', seats: '2–6 deltakere' }
])('Game Night explains the choice in $locale while retaining all four courses', ({ locale, course, language, seats }) => {
    vi.stubGlobal('navigator', { languages: [locale] });
    const form = renderToStaticMarkup(createElement(WelcomeForm, { entry: { kind: 'host' as const }, busy: false, enter: vi.fn() }));
    expect(form).toContain(course);
    expect(form).not.toContain('name="capacity"');
    expect(typingDestination('beacon-dash-ja-kana', 6)).toMatchObject({ language, minimumPlayers: 2, description: expect.stringContaining(seats) });
    for (const id of ['ja-kana', 'ja-romaji', 'en', 'nb']) {
        expect(form).toContain('value="' + id + '"');
    }
});

it('offers the English race instructions for a supported court when no preferred language matches', () => {
    vi.stubGlobal('navigator', { languages: ['fr-FR'] });
    expect(typingDestination('beacon-dash-nb', 6)).toMatchObject({
        name: 'Beacon Dash · Norsk bokmål',
        description: '2–6 racers. Take a seat and open the race in Party.',
        language: 'en',
        minimumPlayers: 2
    });
    expect(typingDestination('trivia', 6)).toBeUndefined();
    expect(typingDestination('beacon-dash-nb', 2)).toBeUndefined();
    expect(typingDestination('beacon-dash-nb', 7)).toBeUndefined();
});
