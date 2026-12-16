import { fantasyDestination } from '../../games/fantasy/destination.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { Playback } from '../use-play-session.ts';

const melodies = {
    'The Enchanted Forest': { quiet: [523, 659, 523], carrying: [784, 659, 1047], finish: 'Chime' },
    'The Forgotten Valley': { quiet: [131, 196, 165], carrying: [262, 330, 392], finish: 'Bell' },
    'The Deep Blue': { quiet: [196, 392, 196], carrying: [392, 587, 392], finish: 'Bell' },
    'Cloud Kingdom': { quiet: [659, 988, 1319], carrying: [784, 988, 1568], finish: 'Chime' },
    'Dragon Island': { quiet: [110, 82, 55], carrying: [147, 165, 220], finish: 'Horn' }
} as const;
export function createSoundscape(
    audio: Playback['session']['audio'],
    destination: ReturnType<typeof fantasyDestination>
) {
    if (!destination) {
        return;
    }
    const melody = melodies[destination];
    let next = 60;
    let won = false;
    return function sound (frame: PlayFrame) {
        if (frame.game?.result === 'solo won' && !won) {
            won = true;
            audio.play(melody.finish);
        }
        if (!frame.game?.result && frame.tick >= next) {
            next = frame.tick + 360;
            audio.echo(
                frame.game?.inventory.length ||
                    (destination === 'The Enchanted Forest' &&
                        frame.poses.some((pose) => pose.id === 'dusk-lamp' && pose.lit))
                    ? melody.carrying
                    : melody.quiet
            );
        }
    };
}
