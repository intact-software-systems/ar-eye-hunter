import { useState } from 'react';

import type { CompanionBond, CompanionChoice, CompanionHouse } from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { HomePreview } from './trick-stage.tsx';

interface HomeBuilderProps {
    readonly drawing: WorldObject;
    readonly choice: CompanionChoice;
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly back: () => void;
}

const cabin: CompanionHouse = { roof: 'Gable', paint: 'Berry', left: 'Empty', right: 'Empty' };
const colours = { Berry: '#fa8075', Lagoon: '#55d6ce', Honey: '#ffcb60' };

export function HomeBuilder({ drawing, choice, bond, busy, back }: HomeBuilderProps) {
    const [design, change] = useState(bond.house ?? cabin);
    function save() {
        void choice.choose({ ...bond, house: design });
        back();
    }
    function remove() {
        const { house, ...remaining } = bond;
        void choice.choose(remaining);
        back();
    }
    return (
        <>
            <div className="row">
                <strong>{drawing.name} · Home</strong>
                <button onClick={back}>Cancel</button>
            </div>
            <div className="home-preview">
                <HomePreview drawing={drawing} design={design} />
            </div>
            <div role="group" aria-label="Roof" className="companion-tools">
                {(['Gable', 'Round', 'Flat'] as const).map((roof) => (
                    <button
                        key={roof}
                        aria-pressed={design.roof === roof}
                        onClick={() => change({ ...design, roof })}
                    >
                        {roof}
                    </button>
                ))}
            </div>
            <div role="group" aria-label="Paint" className="companion-tools">
                {(['Berry', 'Lagoon', 'Honey'] as const).map((paint) => (
                    <button
                        key={paint}
                        aria-pressed={design.paint === paint}
                        onClick={() => change({ ...design, paint })}
                    >
                        <span className="paint-chip" style={{ background: colours[paint] }} />
                        {paint}
                    </button>
                ))}
            </div>
            <small>Preview with your companion. Send it home to see it rest inside.</small>
            <div className="companion-tools">
                {bond.house && <button disabled={busy} onClick={remove}>Remove house</button>}
                <button className="primary" disabled={busy} onClick={save}>Save home</button>
            </div>
        </>
    );
}
