import { Play } from 'lucide-react';

import type { Studio } from '../../world/studio.ts';
import type { SoundBank } from '../sound-bank.ts';

interface EnterWorldProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly resume: boolean;
}

export function EnterWorld({ studio, audio, resume }: EnterWorldProps) {
    const room = studio.room;
    const { pending, mode, editing, world } = studio.snapshot();
    const [label, shortLabel, action = label] = room && !room.host
        ? ['Host starts', 'Host']
        : resume
        ? ['Resume play', 'Resume']
        : ['Enter world', 'Play', 'Play · Enter world'];
    return (
        <button
            className={mode === 'Build' && !pending ? 'enter-world primary' : 'enter-world'}
            aria-label={action}
            title={label}
            disabled={!!pending || room && (!room.host || room.offline || room.edits.saving)}
            onClick={() => {
                audio.unlock();
                if (!resume && !room && !world.game && mode === 'Create' && editing?.swim) {
                    studio.mode('Play', { visit: editing.id, action: 'Visit' });
                    return;
                }
                const arrival = !resume && studio.arrival;
                studio.mode('Play', arrival ? { visit: arrival.id, action: 'Nearby' } : undefined);
            }}
        >
            <Play fill="currentColor" />
            <span className="full-label">{label}</span>
            <span className="short-label">{shortLabel}</span>
        </button>
    );
}
