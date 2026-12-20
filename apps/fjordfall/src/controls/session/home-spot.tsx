import { useEffect, useRef, useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import { canSwitchWorld } from '../../world/studio-view.ts';
import type { PlayControls } from '../play-session.tsx';
import './home-spot.css';

export function HomeSpot(controls: PlayControls & { readonly occupied: WorldObject | undefined; }) {
    const { occupied, mode, swimmer } = controls;
    const rider = occupied?.abilities?.enabled.some((name) => name === 'Drive' || name === 'Fly');
    const item = mode === 'Become' ? swimmer : !mode && rider ? occupied : undefined;
    return item ? <HomeActions key={item.id} controls={controls} item={item} /> : null;
}

function awayFromHome(home: WorldObject, point: WorldObject | string, tolerance: number) {
    if (typeof point === 'string' || point.turns !== home.turns) {
        return true;
    }
    const change = Math.hypot(
        (point.headingOffset ?? 0) - (home.headingOffset ?? 0),
        point.x - home.x,
        point.z - home.z,
        (point.height ?? 0) - (home.height ?? 0),
        (point.swim?.homeDepth ?? .12) - (home.swim?.homeDepth ?? .12)
    );
    return change > tolerance;
}

function useHomePosition({ props: { studio }, session }: PlayControls, item: WorldObject) {
    const homeSample = useRef<number | undefined>(undefined);
    const [kept, confirm] = useState<WorldObject>();
    const [issue, report] = useState('');
    const [away, setAway] = useState(false);
    useEffect(() => {
        // Taking control of a roaming fish must still offer Return home. A fish launched
        // at home, however, can drift in the current before the player touches a control.
        if (homeSample.current === undefined && !awayFromHome(item, session.steeredHome(item), .1)) {
            homeSample.current = session.input.steeringSamples;
        }
        const id = setInterval(() => {
            const steered = session.input.steeringSamples !== homeSample.current;
            if (kept && steered) {
                confirm(undefined);
            }
            setAway(steered && awayFromHome(item, session.steeredHome(item), .0001));
        }, 300);
        return () => clearInterval(id);
    }, [session.steeredHome, session.input, item, kept]);
    function choose(keep: boolean) {
        const next = keep ? session.steeredHome(item) : undefined;
        if (typeof next === 'string') {
            report(next);
            return;
        }
        const message = studio.homeInPlay(item, next);
        report(message);
        if (message) {
            return;
        }
        const saved = next && studio.snapshot().world.objects.find((object) => object.id === next.id);
        homeSample.current = session.input.steeringSamples;
        confirm(saved);
        setAway(false);
        session.input.clear();
        session.restart();
    }
    return { accepted: kept === item, away, issue, choose, confirm };
}

const saveMessages = {
    Conflict: 'Changed in another tab',
    Retry: 'Could not save',
    Saving: 'Saving…'
};

function HomeActions({ controls, item }: { readonly controls: PlayControls; readonly item: WorldObject; }) {
    const { studio } = controls.props;
    const view = studio.snapshot();
    const { world, status } = view;
    const saved = status === 'Saved';
    const disabled = !canSwitchWorld(view);
    const { accepted, away, issue, choose, confirm } = useHomePosition(controls, item);
    const location = accepted ? item.name + ' lives here · Saved' : away ? 'Away from home' : 'Lives here';
    const hint = saved ? issue || location : saveMessages[status];
    return (
        <div className="home-spot">
            <small role="status" aria-label={item.name}>{hint} · {world.name}</small>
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
                        <button className="primary" disabled={disabled} onClick={() => choose(true)}>Keep here</button>
                        <button disabled={disabled} onClick={() => choose(false)}>Return home</button>
                    </>
                )}
        </div>
    );
}
