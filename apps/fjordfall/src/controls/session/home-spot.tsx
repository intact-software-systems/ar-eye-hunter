import { useEffect, useState } from 'react';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { PlayControls } from '../play-session.tsx';
import './home-spot.css';

export function HomeSpot(controls: PlayControls & { readonly occupied: WorldObject | undefined; }) {
    const { occupied, mode, swimmer } = controls;
    const rider = occupied?.abilities?.enabled.some((name) => name === 'Drive' || name === 'Fly');
    const item = mode === 'Become' ? swimmer : !mode && rider ? occupied : undefined;
    return item ? <HomeActions key={item.id} controls={controls} item={item} /> : null;
}

function HomeActions({ controls, item }: { readonly controls: PlayControls; readonly item: WorldObject; }) {
    const { props: { studio }, session } = controls;
    const { world, status, busy, draftSaving, draftSaveFailed } = studio.snapshot();
    const [kept, confirm] = useState<{ item: WorldObject; steeringSamples: number; }>();
    const [issue, report] = useState('');
    const [away, setAway] = useState(false);
    useEffect(() => {
        const id = setInterval(() => {
            if (kept && session.input.steeringSamples !== kept.steeringSamples) {
                confirm(undefined);
            }
            const point = session.steeredHome(item);
            setAway(
                typeof point === 'string' || point.turns !== item.turns ||
                    Math.abs((point.headingOffset ?? 0) - (item.headingOffset ?? 0)) > .02 ||
                    Math.hypot(
                            point.x - item.x,
                            point.z - item.z,
                            (point.height ?? 0) - (item.height ?? 0),
                            (point.swim?.homeDepth ?? .12) - (item.swim?.homeDepth ?? .12)
                        ) > .1
            );
        }, 300);
        return () => clearInterval(id);
    }, [session.steeredHome, session.input, item, kept]);
    const disabled = status !== 'Saved' || busy || draftSaving || draftSaveFailed;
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
        confirm(saved ? { item: saved, steeringSamples: session.input.steeringSamples } : undefined);
        setAway(false);
        session.input.clear();
        session.restart();
    }
    const accepted = kept?.item === item;
    const saving = status === 'Saving';
    const hint = status === 'Conflict'
        ? 'Changed in another tab'
        : status === 'Retry'
        ? 'Could not save'
        : saving
        ? 'Saving…'
        : issue ||
            (accepted ? item.name + ' lives here · Saved' : away ? 'Away from home' : 'Lives here');
    return (
        <div className="home-spot" data-water={!!item.swim}>
            <small role="status">{hint} · {world.name}</small>
            {accepted && status === 'Saved'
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
                : (
                    <>
                        <button className="primary" disabled={disabled} onClick={() => choose(true)}>Keep here</button>
                        <button disabled={disabled} onClick={() => choose(false)}>Return home</button>
                    </>
                )}
        </div>
    );
}
