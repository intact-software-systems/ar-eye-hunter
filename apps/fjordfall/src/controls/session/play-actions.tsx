import type { PointerEvent } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import { QuickBuild } from '../build/quick-build.tsx';
import type { PlayerInput } from '../input/player-input.ts';
import { stickMotion } from '../input/touch-layout.ts';
import { MeetResident } from '../meet-resident.tsx';
import type { PlayControls } from '../play-session.tsx';
import { ShapeDialog } from '../profiles/shape-handle.tsx';
import {
    FocusActions,
    useCreationActions,
    type Actions
} from './focus-actions.tsx';
import { HomeSpot } from './home-spot.tsx';
import { ShoreHop } from './shore-hop.tsx';
import { SwimActions } from './swim-actions.tsx';
import { TideControl } from './tide-control.tsx';

export function PlayActions(controls: Actions) {
    const actions = useCreationActions(controls);
    const { editing: shaping, shape, keep, edit, reaction } = actions;
    const { props, session, canAdjust, mode, occupied } = controls;
    const { studio } = props;
    const { input, hud, remember } = session;
    const { world } = props.demo ?? studio.snapshot();
    const riding = occupied?.abilities?.rideable;
    return (
        <>
            {canAdjust && studio.snapshot().status === 'Retry'
                ? (
                    <div className="play-status" role="alert">
                        <span>Changes unsaved</span>
                        <button onClick={() => void studio.files.save()}>Retry save</button>
                    </div>
                )
                : reaction && (
                    <div role="status" className="play-status">
                        <span>{reaction}</span>
                    </div>
                )}
            {shaping && (
                <ShapeDialog
                    studio={studio}
                    item={shaping}
                    play={{ input, keep }}
                    close={() => shape(undefined)}
                />
            )}
            <SwimActions {...controls} edit={edit} />
            {canAdjust && !world.game && (!controls.pilotingBridge || hud.game?.result) && <HomeSpot {...controls} />}
            {hud.shore && (
                <ShoreHop
                    studio={studio}
                    input={input}
                    invitation={hud.shore}
                    canvas={props.canvas}
                    scene={props.scene}
                />
            )}
            {!riding && mode !== 'Follow' && <Stick input={input} />}
            {canAdjust && !controls.quiet && !world.game && !hud.driving && !mode && (
                <QuickBuild
                    studio={studio}
                    input={input}
                    remember={remember}
                    marketReady={() => props.scene.marketReady}
                />
            )}
            <ResidentAction {...controls} />
            {(hud.tide || hud.pulley) && <TideControl controls={controls} />}
            {hud.factory && <FactoryControls {...controls} />}
            {occupied && <TransformAction session={session} occupied={occupied} />}
            <FocusActions controls={controls} actions={actions} />
        </>
    );
}

function FactoryControls({ session }: PlayControls) {
    const { status, action } = session.hud.factory!;
    return (
        <div className="hud tide-control">
            <span role="status">{status}</span>
            {action && <button onClick={() => session.factory(action)}>{action}</button>}
        </div>
    );
}

function ResidentAction({ props, session, mode }: PlayControls) {
    const { input, hud, resident, remember } = session;
    if (!resident || !hud.nearResident || hud.driving || mode) {
        return null;
    }
    const { studio } = props;
    const { world } = props.demo ?? studio.snapshot();
    const residentPosition = props.scene.residentPosition;
    function placeBorrowedCopy(version: string) {
        const { pending } = studio.snapshot();
        const back = props.returnToPlay;
        if (pending?.libraryVersion === version && back && remember()) {
            back.borrowedVersion = version;
            const spot = back.buildSpot(world, residentPosition && { pending, resident: residentPosition });
            studio.preview({ ...pending, ...spot });
        }
    }
    return (
        <MeetResident
            name={resident}
            canvas={props.canvas}
            scene={props.scene}
            studio={studio}
            input={input}
            place={placeBorrowedCopy}
        />
    );
}

function TransformAction(
    { session, occupied }: { readonly session: PlayControls['session']; readonly occupied: WorldObject; }
) {
    const { transformation } = session.hud;
    if (!transformation) {
        return null;
    }
    return (
        <div className="transform-action">
            <button
                className="primary"
                onClick={() => session.transform(occupied.id, transformation.form === 'Wheels' ? 'Wings' : 'Wheels')}
            >
                {transformation.form === 'Wheels' ? 'Take flight' : 'Land'}
            </button>
            <small aria-label="Height above ground">{transformation.height.toFixed(1)} m</small>
        </div>
    );
}
function Stick({ input }: { input: PlayerInput; }) {
    function move(event: PointerEvent<HTMLButtonElement>) {
        const target = event.currentTarget;
        if (!target.hasPointerCapture(event.pointerId)) {
            return;
        }
        const rect = target.getBoundingClientRect();
        const x = event.clientX - rect.left - rect.width / 2, y = event.clientY - rect.top - rect.height / 2;
        const motion = stickMotion(x, y, rect.width);
        input.stick(motion.sideways, motion.forward);
        target.style.setProperty('--offset', 'translate(' + motion.x + 'px,' + motion.y + 'px)');
    }
    return (
        <button
            className="stick"
            aria-label="Movement stick"
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                move(event);
            }}
            onPointerMove={move}
            onLostPointerCapture={(event) => {
                input.stick(0, 0);
                event.currentTarget.style.removeProperty('--offset');
            }}
        >
            <span />
        </button>
    );
}
