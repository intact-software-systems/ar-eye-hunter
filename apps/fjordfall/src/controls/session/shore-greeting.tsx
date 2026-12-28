import { ResidentPortrait, useResidentChoice } from '../../terrain/resident-choice.tsx';
import { residentFor } from '../../terrain/residents.ts';
import type { Studio } from '../../world/studio.ts';
import './shore-greeting.css';

export function ShoreGreeting({ studio }: { readonly studio: Studio; }) {
    const residents = useResidentChoice();
    const { world } = studio.snapshot();
    const name = residentFor(world.terrain);
    if (!residents.visible || !name) {
        return null;
    }
    return (
        <div className="resident-tip shore-greeting">
            <ResidentPortrait name={name} />
            <span>Hi, I’m {name}!</span>
            <button disabled={residents.busy} onClick={() => residents.setWorld(world.id, false)}>
                Quiet world
            </button>
        </div>
    );
}
