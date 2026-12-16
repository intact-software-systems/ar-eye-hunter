import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { TripShot } from '../play/trip-camera.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { PlayerInput } from './player-input.ts';
import type { Display } from './use-play-session.ts';
import './trip-shots.css';

interface TripShotsProps {
    readonly trip: NonNullable<Display['trip']>;
    readonly select: (shot: TripShot, subject?: string) => void;
    readonly input: PlayerInput;
    readonly objects: readonly WorldObject[];
    readonly focus: string | undefined;
}

const labels = {
    Drive: 'Low drive',
    Bank: 'Gentle bank',
    Dive: 'Smooth dive',
    Companion: 'Follow companion',
    Arrival: 'Arrival',
    Awakening: 'Awakening'
};

const directions = {
    Drive: 'Drive in chase view',
    Bank: 'Free flight or flying in chase view',
    Dive: 'Free flight or swim with a fish',
    Companion: 'Walk with a companion',
    Arrival: 'On foot · sweep over the scene',
    Awakening: 'On foot · reveal a creation'
};

export function TripShots(props: TripShotsProps) {
    const [open, show] = useState(false);
    const { trip: { shot }, select } = props;
    if (shot !== 'Steady') {
        const reveal = shot === 'Arrival' || shot === 'Awakening';
        return (
            <button className="trip-toggle" aria-description={labels[shot]} onClick={() => select('Steady')}>
                {reveal ? 'Skip' : 'Steady'}
            </button>
        );
    }
    return (
        <>
            <button className="trip-toggle" aria-haspopup="dialog" onClick={() => show(true)}>Shots</button>
            {open && <TripDialog {...props} close={() => show(false)} />}
        </>
    );
}

function TripDialog({ trip, select, input, objects, focus, close }: TripShotsProps & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [subject, choose] = useState(focus ?? objects.at(-1)?.id);
    useShotMenu(dialog, input);

    function option(shot: keyof typeof labels) {
        const enabled = trip.available.includes(shot) && (shot !== 'Awakening' || !!subject);
        return (
            <button
                aria-label={labels[shot]}
                aria-description={directions[shot]}
                disabled={!enabled}
                onClick={() => {
                    select(shot, shot === 'Awakening' ? subject : undefined);
                    close();
                }}
            >
                {labels[shot]}
                <small>{directions[shot]}</small>
            </button>
        );
    }
    return (
        <dialog className="trip-shots" ref={dialog} aria-label="Trip shots" onCancel={close}>
            <div className="row">
                <strong>Trip shots</strong>
                <button onClick={close}>Close</button>
            </div>
            <div className="shot-options">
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

function useShotMenu(dialog: React.RefObject<HTMLDialogElement | null>, input: PlayerInput) {
    useLayoutEffect(() => {
        const node = dialog.current!;
        document.exitPointerLock?.();
        input.clear();
        input.previewing = true;
        node.showModal();
        return () => {
            node.close();
            input.clear();
            input.previewing = false;
        };
    }, [input]);
}
