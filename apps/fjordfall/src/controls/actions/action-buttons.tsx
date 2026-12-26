import {
    ArrowDown,
    ArrowUp,
    Camera,
    Lightbulb,
    Megaphone,
    MoveRight
} from 'lucide-react';

import { activeGait } from '../../abilities/travel/travel-design.ts';
import { actionLabelKey } from '../../play/action-label.ts';
import { toyMoves } from '../../play/physics/toys/loose-toys.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { PlayerInput } from '../input/player-input.ts';
import type { Display } from '../use-play-session.ts';
import { ContextActions, type CreationContext } from './context-actions.tsx';

interface ActionButtonsProps {
    readonly context?: CreationContext;
    readonly flight?: () => void;
    readonly input: PlayerInput;
    readonly hud: Display;
    readonly occupied: WorldObject | undefined;
}

interface VehicleControls {
    readonly flying: boolean;
    readonly pedal: 'Forward' | 'Gas';
}

export function resolveVehicleControls(item: WorldObject | undefined): VehicleControls {
    const flying = item?.abilities?.enabled.includes('Fly') === true;
    return { flying, pedal: flying || (item && activeGait(item)) ? 'Forward' : 'Gas' };
}

export function ActionButtons(props: ActionButtonsProps) {
    const { input, hud, flight } = props;
    if (!input.view) {
        return <AvatarActions {...props} />;
    }
    if (input.view === 'Fly') {
        return (
            <div className="hud bottom">
                <strong aria-label="Flight height">{hud.flightHeight}</strong>
                {actionButton(input, 'KeyR', 'Ascend')}
                {actionButton(input, 'KeyQ', 'Descend')}
                <button onClick={flight}>{input.winged ? 'Land at start' : 'Return to avatar'}</button>
            </div>
        );
    }
    if (input.view.mode === 'Follow') {
        return null;
    }
    return (
        <div className="hud bottom">
            {actionButton(input, 'KeyQ', 'Dive')}
            {actionButton(input, 'KeyR', 'Rise')}
        </div>
    );
}

function AvatarActions({ input, hud, occupied, flight, context }: ActionButtonsProps) {
    const loose = hud.loose;
    if (loose?.mode) {
        return <LooseToyActions input={input} loose={loose} />;
    }
    const storageKey = context ? actionLabelKey(context.worldId, context.item) : '';
    const vehicle = occupied?.abilities;
    const { flying, pedal } = resolveVehicleControls(occupied);
    const driving = hud.driving && !vehicle?.rideable;
    const horn = vehicle?.horn !== false || occupied?.rules.some((rule) => rule.trigger === 'Honk input');
    const lights = vehicle?.lights !== false || occupied?.rules.some((rule) => rule.trigger === 'Lights input');

    return (
        <div className={driving ? 'hud bottom driving' : 'hud bottom'}>
            <div className="vehicle-tools">
                {actionButton(input, 'KeyC', 'Camera')}
                {driving && <strong className="speed">{hud.speed} km/h</strong>}
                {driving && horn && actionButton(input, 'KeyH', hud.game?.hornLabel ?? 'Honk')}
                {driving && lights && actionButton(input, 'KeyF', 'Lights')}
            </div>
            {loose?.undo && <button onClick={loose.undo}>Undo release</button>}
            {flight && (
                <button
                    aria-label="Free flight"
                    aria-description="Camera only"
                    onClick={flight}
                    style={{ paddingBlock: 2, fontSize: 14, lineHeight: 1.1 }}
                >
                    <span>
                        Free flight<br />Camera only
                    </span>
                </button>
            )}
            {hud.whaleCabin && (
                <button onClick={hud.whaleCabin.use}>
                    {hud.whaleCabin.place === 'dock' ? 'Board cabin' : 'Return to shore'}
                </button>
            )}
            {flying && <>{actionButton(input, 'KeyR', 'Ascend')}{actionButton(input, 'KeyQ', 'Descend')}</>}
            {driving && (
                <span className="pedals">
                    {actionButton(input, 'KeyW', pedal)}
                    {actionButton(input, 'KeyS', 'Brake')}
                </span>
            )}
            {context
                ? (
                    <ContextActions
                        key={storageKey}
                        storageKey={storageKey}
                        {...context}
                        input={input}
                        prompt={context.item.id === hud.focus ? hud.prompt : ''}
                        primary={(label) => actionButton(input, 'KeyE', label)}
                    />
                )
                : hud.prompt && actionButton(input, 'KeyE', hud.prompt)}
        </div>
    );
}

function compactAction(label: string) {
    switch (label) {
        case 'Gas':
            return 'Hold Gas';
        case 'Camera':
            return <Camera />;
        case 'Honk':
            return <Megaphone />;
        case 'Lights':
            return <Lightbulb />;
        case 'Ascend':
            return (
                <>
                    <ArrowUp />Up
                </>
            );
        case 'Descend':
            return (
                <>
                    <ArrowDown />Down
                </>
            );
        case 'Forward':
            return (
                <>
                    <MoveRight />Go
                </>
            );
        default:
            return label.split(' ', 1)[0];
    }
}

function actionButton(input: PlayerInput, code: string, label: string) {
    const cargo = code === 'KeyE' && /^(Grip|Deliver) /.test(label);
    return (
        <button
            key={code}
            className={cargo ? 'cargo-action' : undefined}
            aria-label={label}
            aria-description={label === 'Gas' ? 'Hold to accelerate' : undefined}
            title={label}
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                input.press(code, event.pointerId);
            }}
            onLostPointerCapture={(event) => input.release(code, event.pointerId)}
            onClick={(event) => {
                if (!event.detail) {
                    input.activate(code);
                }
            }}
        >
            <kbd>{code.slice(-1)}</kbd>
            <span className="control-label">{label}</span>
            <span className="compact-action" aria-hidden="true">{cargo ? label : compactAction(label)}</span>
        </button>
    );
}

function LooseToyActions(
    { loose, input }: {
        readonly loose: Extract<Display['loose'], { mode: typeof toyMoves[number]; }>;
        readonly input: PlayerInput;
    }
) {
    return (
        <div className="hud bottom loose-toy">
            {loose.restore && <button className="restore-tower" onClick={loose.restore}>Undo tower</button>}
            {toyMoves.map((mode) => (
                <button
                    key={mode}
                    aria-pressed={loose.mode === mode}
                    onClick={() => loose.choose(mode)}
                >
                    {mode}
                </button>
            ))}
            {actionButton(input, 'KeyC', 'Camera')}
            <button className="primary" disabled={!loose.ready} onClick={loose.release}>
                {!loose.ready
                    ? 'Find space'
                    : loose.base
                    ? 'Stack on ' + loose.base
                    : loose.mode === 'Place'
                    ? 'Place here'
                    : loose.mode + ' now'}
            </button>
        </div>
    );
}
