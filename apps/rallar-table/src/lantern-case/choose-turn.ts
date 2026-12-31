import type { Difficulty } from '../computer-match.tsx';
import { possibleConclusions } from './evidence.ts';
import type { View } from './lantern-case.ts';

const investigationOrder: Record<Difficulty, readonly number[]> = {
    Beginner: [],
    Easy: [0, 3],
    Medium: [0, 1],
    Hard: [0, 1, 2, 3, 4, 5],
    Expert: [0, 1, 3, 4, 5]
};

export function chooseTurn({ result, side, records, notes }: View, level: Difficulty, random: number) {
    if (result || records[side].sealed) {
        return;
    }
    const stories = possibleConclusions(notes);
    if (level === 'Expert' && stories.length === 1) {
        return stories[0];
    }
    const next = investigationOrder[level].find((lead) => !notes.some((note) => note.lead === lead));
    if (next !== undefined) {
        return next;
    }
    return stories[Math.floor(random * stories.length)];
}
