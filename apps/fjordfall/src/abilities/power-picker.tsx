import {
    Bird,
    Bug,
    Car,
    Fish,
    Footprints,
    MapPin,
    PawPrint,
    Sailboat
} from 'lucide-react';
import { useContext, useState } from 'react';

import { TrayVisible } from '../controls/settings/advanced-tools.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import {
    ChangeMovement,
    type SwimReturn,
    type SwitchChoice
} from './change-movement.tsx';
import {
    currentMovements,
    movementPowers,
    proposePower,
    type MovementPower
} from './movement-power.ts';

import './power-picker.css';

const movementIcons = {
    Stay: MapPin,
    Walk: Footprints,
    Crawl: Bug,
    Swim: Fish,
    Fly: Bird,
    Drive: Car,
    Float: Sailboat,
    Follow: PawPrint
};

interface PowerPickerProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly onEditSwim: () => void;
}

interface MovementOptionsProps {
    readonly followHint?: string;
    readonly canUndoSwitch: boolean;
    readonly swimReturn?: SwimReturn;
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly apply: (candidate: WorldObject) => void;
    readonly onEditSwim: () => void;
}

export function PowerPicker({ studio, item, onEditSwim }: PowerPickerProps) {
    if (!useContext(TrayVisible)) {
        return null;
    }
    const previous = studio.previousSwimmer;
    const { world, editing } = studio.snapshot();
    return (
        <MovementOptions
            canUndoSwitch
            world={world}
            followHint={editing
                ? 'Apply changes, then explore together.'
                : 'Choose spot, place it, then explore together.'}
            item={item}
            apply={studio.update}
            onEditSwim={onEditSwim}
            swimReturn={previous?.swim
                ? {
                    personality: previous.swim.personality,
                    preview: () => studio.previewSwimReturn(item, previous)
                }
                : undefined}
        />
    );
}

export function MovementOptions(
    { world, item, apply, onEditSwim, swimReturn, canUndoSwitch, followHint }: MovementOptionsProps
) {
    const current = currentMovements(item);
    const [choice, confirm] = useState<SwitchChoice>();
    const [returnFocus, focus] = useState<MovementPower>();
    const [issue, explain] = useState('');
    function choose(power: MovementPower) {
        if (power === 'Swim' && item.swim) {
            onEditSwim();
            return;
        }
        const candidate = proposePower(world, item, power);
        explain(typeof candidate === 'string' ? candidate : '');
        if (typeof candidate === 'string' || candidate === item) {
            return;
        }
        if (current.includes('Stay') && !(power === 'Swim' && swimReturn)) {
            apply(candidate);
            return;
        }
        focus(undefined);
        confirm({ source: item, power, candidate });
    }
    if (choice?.source === item) {
        const back = () => {
            focus(choice.power);
            confirm(undefined);
        };
        const change = () => {
            confirm(undefined);
            apply(choice.candidate);
        };
        return (
            <ChangeMovement
                choice={choice}
                current={current}
                back={back}
                change={change}
                swimReturn={swimReturn}
                canUndoSwitch={canUndoSwitch}
            />
        );
    }
    return (
        <MovementButtons
            current={current}
            issue={issue}
            returnFocus={returnFocus}
            choose={choose}
            followHint={followHint}
        />
    );
}

interface MovementButtonsProps {
    readonly followHint?: string;
    readonly current: readonly string[];
    readonly issue: string;
    readonly returnFocus: MovementPower | undefined;
    readonly choose: (power: MovementPower) => void;
}

function MovementButtons({ current, issue, returnFocus, choose, followHint }: MovementButtonsProps) {
    return (
        <div className="power-picker" role="group" aria-label="Movement">
            {current.some((name) => !movementPowers.some((power) => power === name)) && (
                <small>Now · {current.join(' and ')}</small>
            )}
            {movementPowers.map((power) => {
                const Icon = movementIcons[power];
                return (
                    <button
                        key={power}
                        autoFocus={returnFocus === power}
                        aria-pressed={current.includes(power)}
                        onClick={() => choose(power)}
                    >
                        <Icon aria-hidden="true" />
                        {power}
                    </button>
                );
            })}
            {current.includes('Follow') && !issue && followHint && (
                <small className="power-hint" role="status">{followHint}</small>
            )}
            {current.includes('Stay') && !issue && (
                <small className="power-hint">
                    Walk, Crawl, Drive on land. Swim, Float on water. Fly adds wings. Same size.
                </small>
            )}
            {issue && <small role="alert">{issue}</small>}
        </div>
    );
}

interface PowersButtonProps {
    readonly suggestMotion?: boolean;
    readonly item: WorldObject;
    readonly disabled: boolean;
    readonly open: () => void;
}

export function PowersButton({ item, disabled, open, suggestMotion }: PowersButtonProps) {
    const movement = currentMovements(item).join(' + ');
    return (
        <button
            className={suggestMotion ? 'current-powers primary' : 'current-powers'}
            aria-label="Powers"
            aria-description={movement}
            disabled={disabled}
            onClick={open}
        >
            Powers
            <span>{suggestMotion ? 'To steer' : movement}</span>
        </button>
    );
}
