import { useState } from 'react';

import { nestPicture } from '../../scene/companions/homes/companion-house.ts';
import { harmless } from '../../scene/companions/neighbour-toy.ts';
import type {
    CompanionBond,
    CompanionChoice,
    CompanionHouse
} from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { cabin, decorations } from '../../world/house-decorations.ts';
import { HomePreview } from '../tricks/trick-stage.tsx';

interface HomeBuilderProps {
    readonly drawing: WorldObject;
    readonly pictures: readonly WorldObject[];
    readonly choice: CompanionChoice;
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly back: () => void;
}

const colours = { Berry: '#fa8075', Lagoon: '#55d6ce', Honey: '#ffcb60' };
const sides = ['left', 'right'] as const;

interface HomeDesignProps {
    readonly design: CompanionHouse;
    readonly options: Record<typeof sides[number], typeof decorations[number][]>;
    readonly change: (design: CompanionHouse) => void;
}

function Porch({ design, change, options }: HomeDesignProps) {
    return (
        <div className="home-porch">
            {sides.map((side) => (
                <label key={side}>
                    {side === 'left' ? 'Left side' : 'Right side'}
                    <select
                        value={design[side]}
                        onChange={(event) => {
                            const decoration = options[side].find((item) => item === event.target.value);
                            if (decoration) {
                                change({ ...design, [side]: decoration });
                            }
                        }}
                    >
                        {options[side].map((item) => <option key={item} value={item}>{item}</option>)}
                    </select>
                </label>
            ))}
        </div>
    );
}

export function HomeBuilder({ drawing, pictures, choice, bond, busy, back }: HomeBuilderProps) {
    const [design, change] = useState(bond.house ?? cabin);
    const found = bond.discoveries?.includes('Shell');
    const options = {
        left: decorations.filter((item) => item !== 'Shell' || found && design.right !== 'Shell'),
        right: decorations.filter((item) => item !== 'Shell' || found && design.left !== 'Shell')
    };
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
                    const choices = options[side];
                    const next = choices[(choices.indexOf(design[side]) + 1) % choices.length];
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
            <HomeOptions
                pictures={[drawing, ...pictures.filter((item) => item !== drawing && harmless(item))]}
                design={design}
                options={options}
                change={change}
                travelling={bond.travelling}
            />
            <div className="companion-tools">
                {bond.house && <button disabled={busy} onClick={remove}>Remove house</button>}
                <button className="primary" disabled={busy} onClick={save}>Save home</button>
            </div>
        </>
    );
}

interface HomeOptionsProps extends HomeDesignProps {
    readonly pictures: readonly WorldObject[];
    readonly travelling: boolean;
}

function HomeOptions({ design, change, travelling, options, pictures }: HomeOptionsProps) {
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
            <Porch design={design} options={options} change={change} />
            <NestPicture design={design} pictures={pictures} change={change} />
            <small aria-live="polite">
                {design.left === 'Shell' || design.right === 'Shell'
                    ? 'We found this shell together at Shell Cove.'
                    : options.left.includes('Shell')
                    ? 'Choose Shell on either side to remember Shell Cove.'
                    : travelling
                    ? 'Send your companion home.'
                    : 'Your companion is resting at home.'}
            </small>
        </div>
    );
}

function NestPicture({ design, change, pictures }: Pick<HomeOptionsProps, 'design' | 'change' | 'pictures'>) {
    const { mural, ...plain } = design;
    return (
        <div className="home-porch nest-picture">
            <label>
                {!mural && 'Nest picture'}
                <select
                    aria-label="Nest picture"
                    value=""
                    onChange={(event) => {
                        const source = pictures[event.target.selectedIndex - 1];
                        if (source) {
                            change({ ...design, mural: nestPicture(source) });
                        }
                    }}
                >
                    <option value="">{mural ? 'Replace' : 'Choose drawing'}</option>
                    {pictures.map((item, index) => <option key={index} value={index}>{item.name} · {index + 1}
                    </option>)}
                </select>
            </label>
            {mural && <button aria-label="Remove picture" onClick={() => change(plain)}>Remove</button>}
        </div>
    );
}
