export const pitches = ['C', 'D', 'E', 'G', 'A'] as const;
export type Pitch = typeof pitches[number];
export type Score = readonly [Pitch, Pitch, Pitch];
export const frequency = { C: 262, D: 294, E: 330, G: 392, A: 440 };

export function song([first, second, third]: Score) {
    return `Song ${first}${second}${third}` as const;
}

// The same finite vocabulary validates imported worlds and transmitted play frames.
const scores = new Map<string, Score>();
for (const first of pitches) {
    for (const second of pitches) {
        for (const third of pitches) {
            const score: Score = [first, second, third];
            scores.set(song(score), score);
        }
    }
}
export const tunes = Array.from(scores.values(), song);
export function scoreOf(sound: string) {
    return scores.get(sound);
}
