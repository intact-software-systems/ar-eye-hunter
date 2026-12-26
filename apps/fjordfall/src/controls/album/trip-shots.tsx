import { useState } from 'react';

import type { TripShot } from '../../play/trip-camera.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { usePlayDialog } from '../session/use-play-dialog.ts';
import type { Display } from '../use-play-session.ts';
import './trip-shots.css';

export const shotLabels = {
    Drive: 'Low drive',
    Bank: 'Gentle bank',
    Dive: 'Smooth dive',
    Companion: 'Follow companion',
    Arrival: 'Arrival',
    Awakening: 'Awakening',
    Takeoff: 'First flight',
    Surface: 'Surface',
    Welcome: 'Welcome'
};

interface TripShotsProps {
    readonly trip: NonNullable<Display['trip']>;
    readonly select: (shot: TripShot, subject?: string) => void;
    readonly input: PlayerInput;
    readonly objects: readonly WorldObject[];
    readonly focus: string | undefined;
    readonly close: () => void;
}

const directions = {
    Drive: 'Drive in chase view',
    Bank: 'Free flight or flying in chase view',
    Dive: 'Free flight or swim with a fish',
    Companion: 'Walk with a companion',
    Arrival: 'On foot · sweep over the scene',
    Awakening: 'Reveal a creation or working machine',
    Takeoff: 'Frame your flyer',
    Surface: 'Rise from the water',
    Welcome: 'Meet your companion'
};

export function TripShots(
    { trip, select, input, objects, focus, close }: TripShotsProps
) {
    const dialog = usePlayDialog(input);
    const [subject, choose] = useState(focus ?? objects.at(-1)?.id);

    function option(shot: keyof typeof shotLabels) {
        const enabled = trip.available.includes(shot) && (shot !== 'Awakening' || !!subject);
        return (
            <button
                aria-label={shotLabels[shot]}
                aria-description={directions[shot]}
                disabled={!enabled}
                onClick={() => {
                    select(shot, shot === 'Awakening' ? subject : undefined);
                    close();
                }}
            >
                {shotLabels[shot]}
                <small>{directions[shot]}</small>
            </button>
        );
    }
    return (
        <dialog
            className="trip-shots"
            ref={dialog}
            aria-label="Trip shots"
            onCancel={close}
            onKeyDown={(event) => event.stopPropagation()}
        >
            <div className="row">
                <strong>Trip shots</strong>
                <button onClick={close}>Close</button>
            </div>
            <div className="shot-options">
                {trip.available.includes('Welcome') && option('Welcome')}
                {trip.available.includes('Takeoff') && option('Takeoff')}
                {trip.available.includes('Surface') && option('Surface')}
                {option('Drive')}
                {option('Bank')}
                {option('Dive')}
                {option('Companion')}
                {option('Arrival')}
                {option('Awakening')}
            </div>
            {objects.length > 0 && trip.available.includes('Awakening') && (
                <label>
                    Creation to reveal
                    <select value={subject} onChange={(event) => choose(event.target.value)}>
                        {objects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>
            )}
            <small>Tap Steady to return. Move or tap Skip to end a reveal.</small>
        </dialog>
    );
}
