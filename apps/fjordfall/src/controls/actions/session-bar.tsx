import {
    RotateCcw,
    Volume2,
    VolumeX
} from 'lucide-react';
import { type ReactNode } from 'react';

import {
    abilities,
    abilityLabel,
    controlsMotion,
    type Ability
} from '../../abilities/ability.ts';
import { useResidentChoice } from '../../terrain/resident-choice.tsx';
import type { Studio } from '../../world/studio.ts';
import { useSoundSettings } from '../settings/device-settings.tsx';
import { type Display } from '../use-play-session.ts';
import { resolveVehicleControls } from './action-buttons.tsx';

const instructions: Record<Exclude<Ability, 'Drive' | 'Float'>, string> = {
    Fly: 'Hold R or Ascend to lift off. Use Q or Descend to land.',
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

const outcomes: Record<Ability, string> = {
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

function TrialInstructions({ studio, hud, muted }: { studio: Studio; hud: Display; muted: boolean; }) {
    const trial = studio.snapshot().testing;
    const ability = abilities.find((name) => name === trial?.label);
    if (!trial || !ability) {
        return null;
    }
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
            {hud.trialSuccess === ability && <div role="status" aria-label="Ability worked">✓ {outcomes[ability]}</div>}
            {hint}
        </div>
    );
}

export function PlayControls({ studio, reset }: { studio: Studio; reset?: () => void; }) {
    const trial = studio.snapshot().testing;
    if (trial?.kind === 'object') {
        return (
            <>
                <button onClick={() => studio.finishTest(false)}>Back</button>
                <strong>Testing {abilityLabel(trial.label)}</strong>
                {reset && <button onClick={reset}>Restart</button>}
                {trial.label !== 'Camera' && trial.label !== 'creation' && (
                    <button
                        className="primary"
                        onClick={() => studio.finishTest(true)}
                    >
                        {trial.label === 'rule' ? 'Save rule' : 'Keep ability'}
                    </button>
                )}
            </>
        );
    }
    if (studio.room && !studio.room.host) {
        return (
            <>
                {studio.room.access.paused && <strong role="status">Paused by host</strong>}
                <button onClick={() => void studio.leave()}>Leave room</button>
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
            <button onClick={() => trial ? studio.finishTest(false) : studio.mode('Build')}>Edit world</button>
            {reset && (
                <button aria-label="Reset" onClick={reset}>
                    <RotateCcw />
                </button>
            )}
        </>
    );
}

interface SessionBarProps {
    readonly children?: ReactNode;
    readonly backHome?: () => void;
    readonly studio: Studio;
    readonly hud: Display;
    readonly restart: () => void;
}

export function SessionBar({ studio, hud, restart, backHome, children }: SessionBarProps) {
    const { sound, change, busy } = useSoundSettings();
    const residents = useResidentChoice();
    const { muted } = sound;
    return (
        <div className="hud top">
            {backHome ? <button onClick={backHome}>Back home</button> : (
                <PlayControls
                    studio={studio}
                    reset={() => studio.room && !studio.snapshot().testing ? studio.room.setPlaying(true) : restart()}
                />
            )}
            <button
                aria-label="Mute"
                aria-pressed={muted}
                disabled={busy}
                onClick={() => change({ ...sound, muted: !muted })}
            >
                {muted ? <VolumeX /> : <Volume2 />}
            </button>
            {children}
            {residents.eligible && (
                <button
                    className="toggle-residents"
                    disabled={residents.busy}
                    onClick={() => residents.setWorld(studio.snapshot().world.id, !residents.visible)}
                >
                    {residents.visible ? 'Hide residents' : 'Show residents'}
                </button>
            )}
            <TrialInstructions studio={studio} hud={hud} muted={muted} />
        </div>
    );
}
