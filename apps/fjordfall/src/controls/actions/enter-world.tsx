import { Compass, Play } from 'lucide-react';

import type { Studio } from '../../world/studio.ts';
import type { SoundBank } from '../sound-bank.ts';

interface EnterWorldProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly entry: 'Play' | 'Resume';
    readonly secondary?: boolean;
}

export function EnterWorld({ studio, audio, entry, secondary }: EnterWorldProps) {
    const resume = entry === 'Resume';
    const room = studio.room;
    const { pending, mode, editing, world, status } = studio.snapshot();
    const explore = !room && (mode === 'Draw' || mode === 'Create' && !world.game && !editing && !resume);
    const [label, shortLabel, action = label] = explore
        ? ['Explore world', 'Explore']
        : room && !room.host
        ? ['Host starts', 'Host']
        : resume
        ? ['Resume play', 'Resume']
        : ['Enter world', 'Play', 'Play · Enter world'];
    const arrival = studio.arrival;
    const exploring = resume && !!arrival;
    const resident = arrival && !resume ? studio.resolveResidentPlay(arrival) : undefined;
    const description = resume ? undefined : arrival?.name;

    function enter() {
        audio.unlock();
        if (!resume && !room && !world.game && mode === 'Create' && editing?.swim) {
            studio.mode('Play', { visit: editing.id, action: 'Visit' });
        }
        else if (arrival && !resume) {
            studio.playResident(arrival);
        }
        else {
            studio.mode('Play');
        }
    }

    return (
        <button
            className={'enter-world' + (mode === 'Build' && !pending && !exploring && !secondary ? ' primary' : '') +
                (exploring ? ' resume-play exploring' : resume ? ' resume-play' : resident ? ' resident-play' : '')}
            aria-label={resident || exploring ? undefined : action}
            aria-description={description}
            title={exploring ? 'Resume exploring' : resident ? resident.label + ' · ' + description : label}
            disabled={!!pending || !!arrival && status !== 'Saved' ||
                room && (!room.host || room.offline || room.edits.saving)}
            onClick={enter}
        >
            {resident ? resident.label : exploring
                ? (
                    <>
                        <span>Resume</span> exploring
                    </>
                )
                : (
                    <>
                        {explore ? <Compass /> : <Play fill="currentColor" />}
                        <span className="full-label">{label}</span>
                        <span className="short-label">{shortLabel}</span>
                    </>
                )}
        </button>
    );
}
