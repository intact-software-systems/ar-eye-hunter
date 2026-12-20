import {
    useEffect,
    useState,
    type PointerEvent
} from 'react';

import { RepeatSwimmer } from '../../swimming/repeat-swimmer.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ActionButtons } from '../actions/action-buttons.tsx';
import { PhotoMode } from '../album/photo-mode.tsx';
import { QuickBuild } from '../build/quick-build.tsx';
import type { PlayerInput } from '../input/player-input.ts';
import { stickMotion } from '../input/touch-layout.ts';
import { MeetResident } from '../meet-resident.tsx';
import type { PlayControls } from '../play-session.tsx';
import { ShapeDialog } from '../profiles/shape-handle.tsx';
import { HomeSpot } from './home-spot.tsx';
import { ShoreHop } from './shore-hop.tsx';
import { TideControl } from './tide-control.tsx';

function ShoreTravel({ session, swimmer }: { session: PlayControls['session']; swimmer: WorldObject; }) {
    const { input, watch } = session;
    const [ashore, choose] = useState(false);
    const design = swimmer.travelDesign;
    if (!design?.gait && !design?.wings && !design?.wheels) {
        return null;
    }
    const motion = design.gait?.kind ?? (design.wheels ? 'Drive' : 'Fly');
    function switchTravel() {
        if (!input.view || input.view === 'Fly' || input.view.id !== swimmer.id) {
            return;
        }
        watch({ ...input.view, ashore: !ashore });
        choose(!ashore);
    }
    return <button onClick={switchTravel}>{ashore ? 'Swim again' : motion + ' ashore'}</button>;
}

function SwimActions(
    { props, session, mode, swimmer, watch, edit }: PlayControls & { readonly edit: (id: string) => void; }
) {
    const { studio } = props;
    const { input, hud, feed, restart } = session;
    return (
        swimmer && mode !== 'Fly' && (
            <div className="hud swim-actions">
                {mode !== 'Follow' && <button onClick={() => watch('Follow')}>Follow fish</button>}
                {mode === 'Follow' && (
                    <button
                        disabled={hud.feeding || hud.jumping}
                        onClick={() => feed(swimmer.id)}
                    >
                        {hud.jumping ? 'Landing…' : 'Feed fish'}
                    </button>
                )}
                {mode === 'Follow' && !props.demo && (
                    <PhotoMode canvas={props.canvas} scene={props.scene} from={input} />
                )}
                {mode !== 'Become' && <button onClick={() => watch('Become')}>Become fish</button>}
                {mode === 'Become' && !props.demo && <ShoreTravel session={session} swimmer={swimmer} />}
                {mode && <button onClick={() => watch()}>Return to shore</button>}
                {!mode && !props.demo && studio.canUndoSwimmer(swimmer.id) && (
                    <button
                        onClick={() => {
                            if (studio.canUndoSwimmer(swimmer.id)) {
                                studio.mode('Build');
                                studio.history(false);
                            }
                        }}
                    >
                        Undo swim
                    </button>
                )}
                {!mode && !props.demo && (
                    <RepeatSwimmer input={input} studio={studio} item={swimmer} restart={restart} />
                )}
                {!mode && !props.demo && (
                    <button
                        onClick={() => edit(swimmer.id)}
                    >
                        Edit fish
                    </button>
                )}
            </div>
        )
    );
}

interface Actions extends PlayControls {
    readonly occupied: WorldObject | undefined;
}
function useCreationActions(controls: Actions) {
    const { props, session, canAdjust, mode } = controls;
    const { studio } = props;
    const { input, hud, remember } = session;
    const { world } = props.demo ?? studio.snapshot();
    const { occupied } = controls;

    const focus = hud.focus && world.objects.find((item) => item.id === hud.focus);
    const [shaping, shape] = useState<WorldObject>();
    const quick = canAdjust && !world.game && !hud.driving && !mode && !occupied && focus && !focus.swim;
    const [reaction, respond] = useState('');
    useEffect(() => {
        if (reaction) {
            const id = window.setTimeout(() => respond(''), 1700);
            return () => window.clearTimeout(id);
        }
    }, [reaction]);
    function keep(preview: WorldObject) {
        if (!shaping || focus !== shaping || !quick || !remember()) {
            return 'Stand near the creation and try again.';
        }
        const issue = studio.shapeInPlay(shaping, preview);
        if (!issue) {
            respond('Reshaped ' + shaping.name);
            session.restart();
        }
        else {
            props.returnToPlay?.clear();
        }
        return issue;
    }
    function edit(id: string, kind?: 'move' | 'copy') {
        remember(id);
        studio.mode('Build');
        studio.select(id);
        if (kind) {
            studio.beginPlacement(kind);
        }
        else {
            void studio.editCreation();
        }
    }
    return { focus, quick, editing: shaping, shape, keep, edit, reaction };
}
function FocusActions({ controls, actions }: { controls: Actions; actions: ReturnType<typeof useCreationActions>; }) {
    const { props, session, occupied, canAdjust, mode, watch } = controls;
    const { input, hud } = session;
    const { world } = props.demo ?? props.studio.snapshot();
    const { focus, quick, shape, edit } = actions;
    return (
        <ActionButtons
            input={input}
            hud={hud}
            occupied={occupied}
            flight={canAdjust && !world.game && !hud.driving && ((!controls.quiet && !mode) || mode === 'Fly')
                ? () => watch(mode ? undefined : 'Fly')
                : undefined}
            context={focus
                ? {
                    item: focus,
                    worldId: world.id,
                    shape: quick
                        ? {
                            canvas: props.canvas,
                            scene: props.scene,
                            open: () => shape(focus),
                            place: (kind) => edit(focus.id, kind)
                        }
                        : undefined,
                    edit: () => edit(focus.id)
                }
                : undefined}
        />
    );
}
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
