import { expect, it } from 'vitest';

import {
    beaconWarmup,
    computeBeaconPoints,
    matchesBeaconWord,
    normalizeBeaconInput
} from '../../../apps/rallar-party/beacon-course.ts';
import { computeBeaconHeat } from '../../../apps/rallar-party/server/compute-beacon-heat.ts';

it('preserves Norwegian letters and accepts decomposed uppercase input', () => {
    expect(normalizeBeaconInput('nb', 'ÆØA\u030a')).toBe('æøå');
    expect(matchesBeaconWord('nb', beaconWarmup.nb, 'BØLGE')).toBe(true);
    expect(matchesBeaconWord('nb', beaconWarmup.nb, 'bolge')).toBe(false);
    expect(matchesBeaconWord('en', beaconWarmup.en, 'LIGHTHOUSE')).toBe(true);
    expect(matchesBeaconWord('en', beaconWarmup.en, 'lighthouse ')).toBe(false);
});

it('gives both approved spellings of 島 the same canonical target worth five points', () => {
    const island = beaconWarmup['ja-romaji'];
    expect(island).toMatchObject({ display: '島', reading: 'しま', target: 'shima', points: 5 });
    for (const text of ['shima', 'sima']) {
        expect(matchesBeaconWord('ja-romaji', island, text)).toBe(true);
    }
    for (const text of ['shim', 'しま', '島']) {
        expect(matchesBeaconWord('ja-romaji', island, text)).toBe(false);
    }
});

it('folds committed kana readings without losing small kana, voiced marks or vowel length', () => {
    const island = beaconWarmup['ja-kana'];
    expect(island.points).toBe(2);
    for (const text of ['しま', 'シマ', 'ｼﾏ']) {
        expect(matchesBeaconWord('ja-kana', island, text)).toBe(true);
    }
    for (const text of ['が', 'か\u3099', 'ガ', 'ｶﾞ']) {
        expect(normalizeBeaconInput('ja-kana', text)).toBe('が');
    }
    expect(normalizeBeaconInput('ja-kana', 'キャキヤﾎﾞｰﾄ')).toBe('きゃきやぼーと');
    expect(matchesBeaconWord('ja-kana', island, '島')).toBe(false);
});

it('scores complete words through repeated laps without giving any partial credit', () => {
    const harbor = computeBeaconHeat('en', 'morning', 1).filter((word) => ['bay', 'sail'].includes(word.target));
    expect(computeBeaconPoints(harbor, 0)).toBe(0);
    expect(computeBeaconPoints(harbor, 2)).toBe(7);
    expect(computeBeaconPoints(harbor, 60)).toBe(210);
    expect(computeBeaconPoints(harbor, 61)).toBe(210 + harbor[0].target.length);
});

it('replays five increasingly long courses with unambiguous spellings for every player', () => {
    for (const course of ['en', 'nb', 'ja-romaji', 'ja-kana'] as const) {
        let previous = 0;
        for (const heat of [1, 2, 3, 4, 5]) {
            const words = computeBeaconHeat(course, 'morning', heat);
            expect(words).toEqual(computeBeaconHeat(course, 'morning', heat));
            expect(words).not.toEqual(computeBeaconHeat(course, 'evening', heat));
            expect(new Set(words.map((word) => word.target)).size).toBeGreaterThanOrEqual(60);
            let points = 0;
            for (const word of words) {
                expect(word.accepted).toContain(word.target);
                expect(word.points).toBe(Array.from(word.target).length);
                points += word.points;
                for (const spelling of word.accepted) {
                    expect(matchesBeaconWord(course, word, spelling)).toBe(true);
                    expect(word.accepted.filter((other) => other.startsWith(spelling))).toEqual([spelling]);
                }
            }
            expect(points / words.length).toBeGreaterThan(previous);
            previous = points / words.length;
        }
    }
});
