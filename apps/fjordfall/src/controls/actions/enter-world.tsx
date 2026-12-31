import { Compass, Play } from 'lucide-react';
import { useSyncExternalStore } from 'react';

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
    const { pending, mode, editing, world, status, testing } = studio.snapshot();
    const explore = !room && (mode === 'Draw' || mode === 'Create' && !world.game && !editing && !resume);
    const [label, shortLabel, action = label] = resolveEntryLabel(explore, !!room && !room.host, resume);
    const arrival = studio.arrival;
    const exploring = resume && !!arrival;
    const resident = arrival && !resume ? studio.resolveResidentPlay(arrival) : undefined;
    const { bond, forgetFailed } = useSyncExternalStore(studio.companion.subscribe, studio.companion.snapshot);
    const friend = mode === 'Build' && !resume && !arrival && !room && !world.game && !testing && bond?.travelling &&
        !forgetFailed;
    const description = friend ? 'Enter the world, then choose My companion.' : resume ? undefined : arrival?.name;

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
            aria-label={friend || resident || exploring ? undefined : action}
            aria-description={description}
            title={exploring ? 'Resume exploring' : resident ? resident.label + ' · ' + description : label}
            disabled={!!pending || !!arrival && status !== 'Saved' ||
                room && (!room.host || room.offline || room.edits.saving)}
            onClick={enter}
        >
            {friend
                ? <FriendLabel />
                : resident
                ? resident.label
                : exploring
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

function resolveEntryLabel(explore: boolean, guest: boolean, resume: boolean) {
    if (explore) {
        return ['Explore world', 'Explore'];
    }
    if (guest) {
        return ['Host starts', 'Host'];
    }
    if (resume) {
        return ['Resume play', 'Resume'];
    }
    return ['Enter world', 'Play', 'Play · Enter world'];
}

function FriendLabel() {
    return (
        <>
            <span className="full-label">Play · My friend</span>
            <span className="short-label">
                Play<br />Friend
            </span>
        </>
    );
}
