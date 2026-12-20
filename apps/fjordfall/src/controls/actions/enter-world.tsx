import { Compass, Play } from 'lucide-react';

import type { Studio } from '../../world/studio.ts';
import type { SoundBank } from '../sound-bank.ts';

interface EnterWorldProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly entry: 'Play' | 'Resume' | 'Arrival';
}

export function EnterWorld({ studio, audio, entry }: EnterWorldProps) {
    const resume = entry === 'Resume';
    const room = studio.room;
    const { pending, mode, editing, world, status } = studio.snapshot();
    const drawing = mode === 'Draw' && !room;
    const [label, shortLabel, action = label] = drawing
        ? ['Explore world', 'Explore']
        : room && !room.host
        ? ['Host starts', 'Host']
        : resume
        ? ['Resume play', 'Resume']
        : ['Enter world', 'Play', 'Play · Enter world'];
    const arrival = studio.arrival;
    const exploring = resume && !!arrival;
    const description = arrival && !resume ? 'Play with ' + arrival.name : undefined;
    return (
        <button
            className={'enter-world' + (mode === 'Build' && !pending && !exploring ? ' primary' : '') +
                (exploring ? ' resume-play exploring' : resume ? ' resume-play' : '')}
            aria-label={entry === 'Arrival' || exploring ? undefined : action}
            aria-description={description}
            title={exploring ? 'Resume exploring' : description ?? label}
            disabled={!!pending || !!arrival && status !== 'Saved' ||
                room && (!room.host || room.offline || room.edits.saving)}
            onClick={() => {
                audio.unlock();
                if (!resume && !room && !world.game && mode === 'Create' && editing?.swim) {
                    studio.mode('Play', { visit: editing.id, action: 'Visit' });
                    return;
                }
                if (resume || !arrival) {
                    studio.mode('Play');
                }
                else {
                    studio.playResident(arrival);
                }
            }}
        >
            {entry === 'Arrival' ? 'Play with it' : exploring
                ? (
                    <>
                        <span>Resume</span> exploring
                    </>
                )
                : (
                    <>
                        {drawing ? <Compass /> : <Play fill="currentColor" />}
                        <span className="full-label">{label}</span>
                        <span className="short-label">{shortLabel}</span>
                    </>
                )}
        </button>
    );
}
