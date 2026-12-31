import type { Difficulty } from '../computer-match.tsx';
import { delivery, ports, vocabulary } from './ports.ts';
import type { View } from './word-ferries.ts';

export function chooseTurn({ rack, crossing, result }: View, level: Difficulty, random: number) {
    if (result || !rack) {
        return;
    }
    const { minimum } = ports[crossing - 1];
    const lengths: Record<Difficulty, number> = {
        Beginner: minimum,
        Easy: random < .5 ? minimum : minimum + 1,
        Medium: minimum + 1,
        Hard: 5,
        Expert: 6
    };
    const options = vocabulary.filter((word) => word.length === lengths[level] && delivery(rack, crossing, word) > 0);
    return options[Math.floor(random * options.length)] ?? 'pass';
}
