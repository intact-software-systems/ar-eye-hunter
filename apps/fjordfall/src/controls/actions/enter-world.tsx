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
    const { pending, mode, editing, world, status } = studio.snapshot();
    const [label, shortLabel, action = label] = room && !room.host
        ? ['Host starts', 'Host']
        : resume
        ? ['Resume play', 'Resume']
        : ['Enter world', 'Play', 'Play · Enter world'];
    return (
        <button
            className={'enter-world' + (mode === 'Build' && !pending ? ' primary' : '') +
                (resume ? ' resume-play' : '')}
            aria-label={action}
            title={label}
            disabled={!!pending || !!studio.arrival && status !== 'Saved' ||
                room && (!room.host || room.offline || room.edits.saving)}
            onClick={() => {
                audio.unlock();
                if (!resume && !room && !world.game && mode === 'Create' && editing?.swim) {
                    studio.mode('Play', { visit: editing.id, action: 'Visit' });
                    return;
                }
                const arrival = !resume && studio.arrival;
                if (!arrival) {
                    studio.mode('Play');
                }
                else {
                    studio.playResident(arrival);
                }
            }}
        >
            <Play fill="currentColor" />
            <span className="full-label">{label}</span>
            <span className="short-label">{shortLabel}</span>
        </button>
    );
}
