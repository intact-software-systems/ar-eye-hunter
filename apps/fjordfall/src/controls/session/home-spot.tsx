import { MapPinHouse } from 'lucide-react';
import { useEffect, useState } from 'react';

import { heightAboveTreetop } from '../../play/exploration-map.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';
import type { PlayControls } from '../play-session.tsx';
import { useHomePosition } from './use-home-position.ts';
import './home-spot.css';

export function HomeSpot(controls: PlayControls & { readonly occupied: WorldObject | undefined; }) {
    const { occupied, mode, swimmer } = controls;
    const rider = occupied?.abilities?.enabled.some((name) => name === 'Drive' || name === 'Fly');
    const item = mode === 'Become' ? swimmer : !mode && rider ? occupied : undefined;
    return item ? <HomeActions key={item.id} controls={controls} item={item} /> : null;
}

function KeepNearby({ distance, disabled, keep }: { distance: number; disabled: boolean; keep: () => void; }) {
    const [ready, enable] = useState(false);
    useEffect(() => {
        // A double tap on Keep here must not confirm a different spot.
        const timer = setTimeout(() => enable(true), 500);
        return () => clearTimeout(timer);
    }, []);
    return (
        <button className="primary" disabled={disabled || !ready} onClick={keep}>
            Keep nearby · {Math.ceil(distance * 10) / 10}&nbsp;m from your chosen spot
        </button>
    );
}

const saveMessages = {
    Conflict: 'Changed in another tab',
    Retry: 'Could not save',
    Saving: 'Saving…'
};

function LiftOff({ controller }: { controller?: boolean; }) {
    if (controller) {
        return <strong>Hold RB to lift off, then push the left stick forward{' · '}</strong>;
    }
    return (
        <>
            <strong className="keyboard-directions">Hold R to lift off, then W to fly forward{' · '}</strong>
            <strong className="stick-directions">Hold Up to lift off, then push the stick forward</strong>
        </>
    );
}

function HomeActions({ controls, item }: { readonly controls: PlayControls; readonly item: WorldObject; }) {
    const { studio } = controls.props;
    const view = studio.snapshot();
    const { world, status } = view;
    const saved = status === 'Saved';
    const disabled = !canSwitchWorld(view);
    const { accepted, away, issue, choose, confirm, distance } = useHomePosition(controls, item);
    const location = accepted ? item.name + ' lives here · Saved' : away ? 'Away from home' : 'Lives here';
    const hint = saved ? issue || location : saveMessages[status];
    return (
        <div className="home-spot">
            <small role="status" aria-label={item.name}>
                {saved && !issue && !accepted && !away && heightAboveTreetop(world, item) === 0 && (
                    <LiftOff controller={controls.session.hud.controller} />
                )}
                {hint} ·{' '}
                {saved && away && !accepted && !issue && item.swim ? 'Keep here saves this spot as home' : world.name}
            </small>
            {accepted && saved
                ? (
                    <>
                        <button onClick={() => confirm(undefined)}>Keep playing</button>
                        <button className="primary" disabled={disabled} onClick={() => void studio.freshPaper()}>
                            Draw another
                        </button>
                        <button
                            disabled={disabled}
                            onClick={() => {
                                studio.mode('Build');
                                studio.history(false);
                            }}
                        >
                            Undo
                        </button>
                    </>
                )
                : (away || issue) && (
                    <>
                        {distance !== undefined
                            ? <KeepNearby distance={distance} disabled={disabled} keep={() => choose(true)} />
                            : (
                                <button className="primary" disabled={disabled} onClick={() => choose(true)}>
                                    <MapPinHouse aria-hidden="true" size={16} /> Keep here
                                </button>
                            )}
                        <button disabled={disabled} onClick={() => choose(false)}>Return home</button>
                    </>
                )}
        </div>
    );
}
