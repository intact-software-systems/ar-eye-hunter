import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { projectName, type FjordWorld } from '../../world/fjord-world.ts';
import { visibleArtwork } from '../../world/miniature-copy.ts';
import { validateWorld } from '../../world/world-file.ts';
import { forestTrail } from './forest-trail.ts';
import { gardenTrail } from './garden-trail.ts';
import { millTrail } from './mill-trail.ts';
import { diveReef, reefTrail } from './reef.ts';
import { valleyTrail } from './valley-trail.ts';
import { wildernessTrail } from './wilderness-trail.ts';

const trails = [
    {
        name: 'The Mountain Workshop',
        build: millTrail,
        options: ['Carry water', 'Start the motor'],
        hint: 'Follow the stream. Walk through the bucket or interact with your motor to restart the wheel.'
    },
    {
        name: 'The Enchanted Forest',
        build: forestTrail,
        options: ['Carry a lantern', 'Follow a tiny traveller'],
        hint: 'Follow the fireflies along the path under the roots. Daylight marks both exits.'
    },
    {
        name: 'The Coral Kingdom',
        build: reefTrail,
        dive: diveReef,
        options: ['Send a swimmer', 'Carry a shelter', 'Dive with the shoal'],
        hint: 'Interact with your swimmer or walk through the shelter. Follow the fish across the shallows to dry land.'
    },
    {
        name: 'The Cloud Islands',
        build: gardenTrail,
        options: ['Fly up', 'Ride the lift'],
        hint:
            'Follow the wind arrows. Fly up before moving forward or walk into the lift. Interact with its twin to return.'
    },
    {
        name: 'The Northern Wilderness',
        build: wildernessTrail,
        options: ['Build a sled', 'Make a shelter'],
        hint:
            'Follow the boot tracks to the frozen waterfall. Walk through the sled or interact with the shelter to help the traveller.'
    },
    {
        name: 'The Forgotten Valley',
        build: valleyTrail,
        options: ['Turn the gears', 'Carry the key'],
        hint:
            'Follow the gold road right. Walk through your key and approach the gate, or interact with the switch. Choose Keep open.'
    }
];

interface TrailProps {
    readonly worlds: readonly FjordWorld[];
    readonly open: (world: FjordWorld, meet: boolean) => void;
    readonly locked: boolean;
    readonly createId: () => string;
}

export function DiscoveryTrails({ worlds, open, locked, createId }: TrailProps) {
    const [trail, visit] = useState(trails[0]);
    const [key, choose] = useState('');
    const [path, switchPath] = useState(0);
    const diving = path === 2 && trail.dive;
    const [issue, report] = useState('');
    const drawings = worlds.flatMap((world) =>
        world.objects.map((item) => ({ key: JSON.stringify([world.id, item.id]), item, world }))
    );
    const source = drawings.find((d) => d.key === key);
    function explore() {
        const build = diving || trail.build;
        const world = build(createId(), source ? visibleArtwork(source.item) : undefined, path === 1);
        const [problem] = validateWorld(world);
        if (problem) {
            report(problem);
            return;
        }
        open({ ...world, name: projectName(world.name, worlds) }, false);
    }
    return (
        <div className="world-choices island-builder" onChange={() => report('')}>
            <strong>Discovery trails</strong>
            <Destination
                trail={trail}
                visit={(next) => {
                    visit(next);
                    switchPath(0);
                }}
                diving={!!diving}
            />
            <label>
                Your drawing<select
                    aria-label="Your drawing"
                    value={key}
                    onChange={(event) => choose(event.target.value)}
                >
                    <option value="">Try an example</option>
                    {drawings.map((d) => <option key={d.key} value={d.key}>{d.world.name} · {d.item.name}</option>)}
                </select>
            </label>
            {source && (
                <div className="row">
                    <Thumbnail fit item={source.item} />
                    <small>Only the painted shape travels.</small>
                </div>
            )}
            <Approach trail={trail} path={path} switchPath={switchPath} />
            <small>Explore a new world. Your originals stay here.</small>
            {issue && <span role="alert">{issue}</span>}
            <button className="primary" onClick={explore} disabled={locked}>Explore</button>
        </div>
    );
}

interface DestinationProps {
    readonly trail: typeof trails[number];
    readonly visit: (trail: typeof trails[number]) => void;
    readonly diving: boolean;
}

function Destination({ trail, visit, diving }: DestinationProps) {
    return (
        <>
            <label>
                Destination<select
                    aria-label="Destination"
                    value={trail.name}
                    onChange={(event) => {
                        visit(trails[event.target.selectedIndex]);
                    }}
                >
                    {trails.map((t) => <option key={t.name}>{t.name}</option>)}
                </select>
            </label>
            <p>
                {diving
                    ? 'Choose Become fish and hold Dive to swim below the shoal. Return to shore takes you back.'
                    : trail.hint}
            </p>
        </>
    );
}

interface ApproachProps extends Pick<DestinationProps, 'trail'> {
    readonly path: number;
    readonly switchPath: (index: number) => void;
}
function Approach({ trail, path, switchPath }: ApproachProps) {
    return (
        <label>
            Approach<select
                aria-label="Approach"
                value={trail.options[path]}
                onChange={(event) => switchPath(event.target.selectedIndex)}
            >
                {trail.options.map((o) => <option key={o}>{o}</option>)}
            </select>
        </label>
    );
}
