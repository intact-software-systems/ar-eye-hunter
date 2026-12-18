import { useState } from 'react';

import type {
    CompanionBond,
    CompanionChoice,
    CompanionHouse
} from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { decorations } from '../world/house-decorations.ts';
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
const sides = ['left', 'right'] as const;

interface HomeDesignProps {
    readonly design: CompanionHouse;
    readonly change: (design: CompanionHouse) => void;
}

function Porch({ design, change }: HomeDesignProps) {
    return (
        <div className="home-porch">
            {sides.map((side) => (
                <label key={side}>
                    {side === 'left' ? 'Left side' : 'Right side'}
                    <select
                        value={design[side]}
                        onChange={(event) => {
                            const decoration = decorations.find((item) => item === event.target.value);
                            if (decoration) {
                                change({ ...design, [side]: decoration });
                            }
                        }}
                    >
                        {decorations.map((item) => <option key={item}>{item}</option>)}
                    </select>
                </label>
            ))}
        </div>
    );
}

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
                <button onClick={back} autoFocus>Back</button>
            </div>
            <div className="home-preview">
                <HomePreview drawing={drawing} design={design} />
                {sides.map((side) => {
                    const next = decorations[(decorations.indexOf(design[side]) + 1) % decorations.length];
                    return (
                        <button
                            key={side}
                            aria-label={'Decorate ' + side}
                            aria-description={design[side] + '. Next ' + next}
                            title={'Next ' + next}
                            onClick={() => change({ ...design, [side]: next })}
                        >
                            {design[side] === 'Empty' ? '＋' : '↻'}
                        </button>
                    );
                })}
            </div>
            <HomeOptions design={design} change={change} travelling={bond.travelling} />
            <div className="companion-tools">
                {bond.house && <button disabled={busy} onClick={remove}>Remove house</button>}
                <button className="primary" disabled={busy} onClick={save}>Save home</button>
            </div>
        </>
    );
}

interface HomeOptionsProps extends HomeDesignProps {
    readonly travelling: boolean;
}

function HomeOptions({ design, change, travelling }: HomeOptionsProps) {
    return (
        <div className="home-options">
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
            <Porch design={design} change={change} />
            <small>
                {travelling
                    ? 'Send your companion home to rest.'
                    : 'Your companion is resting at home.'}
            </small>
        </div>
    );
}
