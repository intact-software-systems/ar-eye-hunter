import type { CompanionMovement } from '../../play/companions/travelling-companion.ts';
import './companion-movement.css';

interface MovementPickerProps {
    readonly movement: CompanionMovement;
    readonly choose: (movement: CompanionMovement) => void;
    readonly disabled?: boolean;
}

export function MovementPicker({ movement, choose, disabled }: MovementPickerProps) {
    return (
        <div className="companion-movement" role="group" aria-label="Companion movement">
            {(['Ground', 'Fly', 'Swim'] as const).map((mode) => (
                <button
                    key={mode}
                    type="button"
                    aria-pressed={movement === mode}
                    disabled={disabled}
                    onClick={() => choose(mode)}
                >
                    {mode}
                </button>
            ))}
        </div>
    );
}
