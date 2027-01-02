import type { BeaconCourse } from './public-description.ts';

export const beaconHeatCount = 5;
export const beaconHeatMs = 20000;
export const beaconCountdownMs = 3000;

export interface BeaconWord {
    readonly display: string;
    readonly reading: string;
    readonly target: string;
    readonly accepted: readonly string[];
    readonly points: number;
}

export const beaconWarmup: Readonly<Record<BeaconCourse, BeaconWord>> = {
    en: { display: 'lighthouse', reading: 'lighthouse', target: 'lighthouse', accepted: ['lighthouse'], points: 10 },
    nb: { display: 'bølge', reading: 'bølge', target: 'bølge', accepted: ['bølge'], points: 5 },
    'ja-romaji': { display: '島', reading: 'しま', target: 'shima', accepted: ['shima', 'sima'], points: 5 },
    'ja-kana': { display: '島', reading: 'しま', target: 'しま', accepted: ['しま'], points: 2 }
};

export function normalizeBeaconInput(course: BeaconCourse, text: string): string {
    if (course !== 'ja-kana') {
        return text.normalize('NFC').replace(/[A-ZÆØÅ]/gu, (letter) => letter.toLowerCase());
    }

    // Limit compatibility folding to half-width kana so symbols such as ㋛ never count as readings.
    const kana = text.replace(/[ｦ-ﾟ]+/gu, (run) => run.normalize('NFKC')).normalize('NFC');
    return kana.replace(/[ァ-ヶ]/gu, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0x60));
}

export function matchesBeaconWord(course: BeaconCourse, word: BeaconWord, text: string): boolean {
    return word.accepted.includes(normalizeBeaconInput(course, text));
}

export function computeBeaconPoints(words: readonly BeaconWord[], count: number): number {
    const laps = Math.floor(count / words.length);
    const remainder = count % words.length;
    let points = 0;
    for (const [index, word] of words.entries()) {
        points += word.points * (laps + (index < remainder ? 1 : 0));
    }
    return points;
}
