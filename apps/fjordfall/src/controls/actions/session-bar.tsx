import {
    Pencil,
    RotateCcw
} from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

import {
    abilities,
    abilityLabel,
    controlsMotion,
    type Ability
} from '../../abilities/ability.ts';
import { withTravelPart, type Gait } from '../../abilities/travel/travel-design.ts';
import { RoomDeparture } from '../../multiplayer/room-copy-actions.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import type { Display } from '../use-play-session.ts';
import { resolveVehicleControls } from './action-buttons.tsx';

const instructions: Record<Exclude<Ability, 'Drive' | 'Float'>, string> = {
    Fly: 'Hold R or Up to ascend. Use Q or Down to land.',
    'Light up': 'Get close and press E or tap Interact to switch the light on or off.',
    'Play sound': 'Get close and press E or tap Interact to hear the sound.',
    Bounce: 'Walk into your creation to launch yourself into the air. Step away to try again.',
    'Open and close': 'Get close and press E or tap Interact to open it. Use it again to close.',
    Follow: 'Walk away, then look back to see your creation follow you.',
    Move: 'Watch your creation travel along its path and return to the start.',
    'Pick up': 'Get close and press E or tap Interact to carry it. Press E or tap Drop to let go.',
    Teleport: 'Walk into your creation to travel to the destination you chose.',
    Spin: 'Watch your creation turn. Walk around it to see the spin from another angle.'
};

const outcomes: Record<Ability | Gait, string> = {
    Walk: 'You walked!',
    Crawl: 'You crawled!',
    Drive: 'You drove your creation.',
    Fly: 'You lifted off!',
    Float: 'You sailed on water.',
    'Light up': 'You switched the light.',
    'Play sound': 'You triggered the sound.',
    Bounce: 'You launched into the air!',
    'Open and close': 'You moved the gate.',
    Follow: 'Your creation followed you.',
    Move: 'Your creation moved along its path.',
    'Pick up': 'You picked it up.',
    Teleport: 'You reached the destination.',
    Spin: 'Your creation is spinning.'
};

function MachineProgress({ trace }: { readonly trace: string | undefined; }) {
    const panel = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (panel.current) {
            panel.current.scrollTop = panel.current.scrollHeight;
        }
    }, [trace]);

    return (
        <div
            ref={panel}
            className="trial-instruction machine-trial"
            tabIndex={0}
            role="status"
            aria-label="Machine trial"
        >
            {trace}
        </div>
    );
}

interface TrialProps {
    readonly studio: Studio;
    readonly hud: Display;
    readonly muted: boolean;
    readonly replay: () => void;
}

function CartTrial({ studio, hud, replay, cart }: TrialProps & { readonly cart: WorldObject; }) {
    const wheels = cart.travelDesign?.wheels;
    const { pedal } = resolveVehicleControls(cart);
    function retest() {
        if (!wheels) {
            return;
        }
        const soft = { ...wheels, springs: 'Soft' as const };
        studio.finishTest(false);
        studio.tryObject(withTravelPart(cart, 'wheels', soft), 'Cart');
        replay();
    }
    return (
        <div className="trial-instruction cart-trial" role="note" aria-label="How to try Cart">
            <span role="status">{hud.message || `Hold W or ${pedal} over the plank.`}</span>
            {wheels?.springs === 'Firm' && <button onClick={retest}>Try soft springs</button>}
        </div>
    );
}

export function TrialInstructions(props: TrialProps) {
    const { studio, hud, muted } = props;
    const trial = studio.snapshot().testing;
    if (trial?.label === 'machine') {
        return <MachineProgress trace={hud.machineTrace} />;
    }
    if (trial?.label === 'Cart' && trial.candidate) {
        return <CartTrial {...props} cart={trial.candidate} />;
    }
    const ability = abilities.find((name) => name === trial?.label);
    if (!trial || !ability) {
        return null;
    }
    const gait = ability === 'Drive' ? trial.candidate?.travelDesign?.gait?.kind : undefined;
    const success = outcomes[gait ?? ability];
    let hint: string;
    if (ability === 'Drive' || ability === 'Float') {
        const vehicle = trial.world.objects.find((item) => item.id === trial.source);
        const { pedal } = resolveVehicleControls(vehicle);
        const action = ability === 'Drive'
            ? vehicle?.travelDesign?.gait?.kind.toLowerCase() ?? 'drive'
            : 'sail on water';
        hint = `Hold W or ${pedal} to ${action}. Steer with A and D or the stick.`;
    }
    else {
        hint = instructions[ability];
    }

    if (hud.driving && (!controlsMotion(ability) || hud.occupied !== trial.source)) {
        hint = 'Press E or tap Exit first. ' + hint;
    }
    else if (!hud.driving && controlsMotion(ability)) {
        hint = 'Get close and press E or tap Drive to take control.';
    }
    if (ability === 'Play sound' && muted) {
        hint = 'Turn sound on first. ' + hint;
    }
    return (
        <div className="trial-instruction" role="note" aria-label={'How to try ' + abilityLabel(ability)}>
            {hud.trialSuccess === ability && <div role="status" aria-label="Ability worked">✓ {success}</div>}
            {hint}
        </div>
    );
}

interface PlayControlsProps {
    readonly studio: Studio;
    readonly reset?: () => void;
    readonly input?: PlayerInput;
}

export function PlayControls({ studio, reset, input }: PlayControlsProps) {
    const trial = studio.snapshot().testing;
    if (trial?.label === 'machine') {
        return <MachineTrial studio={studio} reset={reset} />;
    }
    if (trial?.kind === 'object') {
        const label = trial.label === 'Drive'
            ? trial.candidate?.travelDesign?.gait?.kind ?? 'Drive'
            : abilityLabel(trial.label);
        return (
            <>
                <button onClick={() => studio.finishTest(false)}>Back</button>
                <strong>{trial.label === 'creation' ? 'Practice only' : 'Testing ' + label}</strong>
                {reset && <button onClick={reset}>Restart</button>}
                {trial.label !== 'Camera' && trial.label !== 'creation' && (
                    <button
                        className="primary"
                        onClick={() => studio.finishTest(true)}
                    >
                        {trial.label === 'rule' ? 'Save rule' : trial.label === 'Cart' ? 'Keep cart' : 'Keep ability'}
                    </button>
                )}
            </>
        );
    }
    if (studio.room && !studio.room.host) {
        return (
            <>
                {studio.room.access.paused && <strong role="status">Paused by host</strong>}
                <RoomDeparture studio={studio} room={studio.room} input={input} />
            </>
        );
    }
    return (
        <>
            {studio.room?.host && (
                <button onClick={() => studio.room?.pauseRound()}>
                    {studio.room.access.paused ? 'Resume' : 'Pause'}
                </button>
            )}
            <button
                aria-label="Edit world"
                className="edit-world"
                title="Edit world"
                onClick={() => trial ? studio.finishTest(false) : studio.mode('Build')}
            >
                <Pencil />Edit
            </button>
            {reset && (
                <button aria-label="Reset" onClick={reset}>
                    <RotateCcw />
                </button>
            )}
        </>
    );
}

function MachineTrial({ studio, reset }: Pick<PlayControlsProps, 'studio' | 'reset'>) {
    return (
        <>
            <button className="primary" onClick={() => studio.finishTest(false)}>Edit world</button>
            <button onClick={reset}>Restart</button>
        </>
    );
}
