import { useState } from 'react';

import { adventureFor, type Adventure } from '../games/create-adventure.ts';
import { challengeName } from '../games/creative/challenge.ts';
import { HostControls } from '../multiplayer/host-controls.tsx';
import { RoomNote } from '../multiplayer/quick-messages.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { portalLabel } from '../world/studio-view.ts';
import { PhotoMode } from './album/photo-mode.tsx';
import { GameScore } from './game-score.tsx';
import { useMovementHints } from './input/use-movement-hints.tsx';
import { PlayActions } from './session/play-actions.tsx';
import { PlaybackBar } from './session/playback-bar.tsx';
import { usePlaySession, type SessionProps } from './use-play-session.ts';

import './play-session.css';

export interface PlayControls {
    readonly props: SessionProps;
    readonly session: ReturnType<typeof usePlaySession>;
    readonly canAdjust: boolean;
    readonly adventure: Adventure | undefined;
    readonly pilotingBridge: boolean;
    readonly quiet: boolean;
    readonly replay: () => void;
    readonly swimmer: WorldObject | undefined;
    readonly mode: 'Follow' | 'Become' | 'Fly' | undefined;
    readonly watch: (next?: PlayControls['mode']) => void;
}

function usePlayback(props: SessionProps) {
    const { studio, audio } = props;
    const session = usePlaySession(props);
    const { input, hud } = session;
    const { world, testing } = props.demo ?? studio.snapshot();
    const [minimal, setMinimal] = useState(false);
    const [rate, setRate] = useState(1);
    const canAdjust = !studio.room && !testing && !props.demo;
    const adventure = canAdjust ? challengeName(world) ?? adventureFor(world) : undefined;
    const pilotingBridge = adventure === 'The Broken Bridge' && hud.occupied === 'ride';

    function speed(value: 0 | .25 | 1) {
        input.changeSpeed(value);
        setRate(value);
        if (value === 0) {
            audio.stop();
        }
    }

    const swimmer = !studio.room && !testing && !world.game && !hud.driving
        ? world.objects.find((item) => item.id === session.subject && item.swim) ??
            world.objects.findLast((item) => item.swim)
        : undefined;
    const { mode } = session;

    function watch(next?: PlayControls['mode']) {
        session.watch(next === 'Fly' ? next : swimmer && next ? { id: swimmer.id, mode: next } : undefined);
    }

    const occupied = (testing?.world ?? world).objects.find((item) => item.id === hud.occupied);
    const hints = useMovementHints(input.view, hud, occupied);

    function replay() {
        speed(1);
        watch();
        session.restart();
    }

    const quiet = minimal && canAdjust && !world.game;
    const controls = { quiet, props, session, canAdjust, adventure, pilotingBridge, swimmer, watch, mode, replay };
    return { controls, speed, rate, occupied, hints, testing, setMinimal };
}

export function PlaySession(props: SessionProps) {
    const { studio } = props;
    const { controls, speed, rate, occupied, hints, testing, setMinimal } = usePlayback(props);
    const bar = <PlaybackBar setMinimal={setMinimal} {...controls} speed={speed} rate={rate} />;
    if (testing?.label === 'machine') {
        return bar;
    }
    if (controls.canAdjust && rate === 0) {
        return (
            <>
                {bar}
                <FrozenPlay {...controls} resume={() => speed(1)} />
            </>
        );
    }
    return (
        <>
            {bar}
            {!testing && studio.room?.host && studio.room.access.paused && (
                <div className="paused-host">
                    <HostControls room={studio.room} />
                </div>
            )}
            <PlayReadouts {...controls} />
            <PlayActions {...controls} occupied={occupied} />
            {!controls.quiet && !occupied?.abilities?.rideable && controls.mode !== 'Follow' && hints}
        </>
    );
}

function FrozenPlay({ props, mode, session, resume }: PlayControls & { readonly resume: () => void; }) {
    return (
        <div className="play-status" role="status">
            <strong>Frozen</strong>
            {mode === 'Fly' && <div>{session.hud.flightHeight}</div>}
            <PhotoMode canvas={props.canvas} scene={props.scene} />
            <button onClick={resume}>Resume</button>
        </div>
    );
}

function PlayReadouts(controls: PlayControls) {
    const { props, session } = controls;
    const { studio } = props;
    const { hud, input } = session;
    const { testing } = props.demo ?? studio.snapshot();
    return (
        <>
            <div className="play-readouts">
                {hud.game && <GameScore controls={controls} game={hud.game} />}
                <div className="play-guidance">
                    {hud.directions && (
                        <div className="hud waypoint">
                            <span aria-label="Waypoint directions">{hud.directions}</span>
                            <button aria-label="Clear waypoint" onClick={() => input.navigation.target = undefined}>
                                ×
                            </button>
                        </div>
                    )}
                    {studio.room && !testing && <RoomNote room={studio.room} navigation={input.navigation} />}
                </div>
            </div>
            <span className="reticle" />
            <PortalActions {...controls} />
            <div className={hud.glow ? 'play-status lit' : 'play-status'} style={{ color: hud.glow }} role="status">
                {testing?.label !== 'Cart' && (hud.message || (hud.lit && !controls.adventure && !hud.reunion)) && (
                    <span>{hud.message || 'Lights on'}</span>
                )}
            </div>
        </>
    );
}

function PortalActions({ props, session, mode }: PlayControls) {
    const { studio } = props;
    const { hud } = session;
    const { portals, worlds, returnWorld, testing } = props.demo ?? studio.snapshot();
    const destination = portals.find((link) => link.object === hud.portal)?.world;
    const target = worlds.find((slot) => slot.id === destination);
    const back = worlds.find((slot) => slot.id === returnWorld);
    return (
        <>
            {!studio.room && !props.demo && !testing && !mode && !hud.driving && (target || back) && (
                <div className="hud portal-actions">
                    <kbd aria-hidden="true">T</kbd>
                    {target && (
                        <button
                            className="primary"
                            onClick={() => void studio.travel(hud.portal)}
                        >
                            Travel to {portalLabel(target, worlds)}
                        </button>
                    )}
                    {back && back !== target && (
                        <button onClick={() => void studio.travel()}>Back to {portalLabel(back, worlds)}</button>
                    )}
                </div>
            )}
        </>
    );
}
