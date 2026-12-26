import { useMemo, useState } from 'react';

import { MotionPreview } from '../../abilities/motion-preview.tsx';
import { SwimPreview } from '../../swimming/swim-preview.tsx';
import type { ResidentName } from '../../terrain/residents.ts';
import { createWorld, type WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { computeResidentTrick } from '../tricks/compute-resident-trick.ts';

interface ResidentTrickProps {
    readonly name: Exclude<ResidentName, 'Pip'>;
    readonly studio: Studio;
    readonly source: WorldObject;
    readonly borrow: (item: WorldObject) => void;
    readonly back: () => void;
    readonly close: () => void;
}

interface PreviewProps {
    readonly name: ResidentTrickProps['name'];
    readonly studio: Studio;
    readonly item: WorldObject;
}

const tricks = {
    Skim: {
        title: 'Fin flick',
        variants: ['Curious', 'Playful'],
        hint: 'Swim at 2 m/s and rest every eight seconds. The copy becomes non-solid so it can swim.'
    },
    Tumble: {
        title: 'Hopping walk',
        variants: ['Little hops', 'Quick hops'],
        hint: 'Hops right and back at 2 or 4 m/s. The path scales with your drawing.'
    },
    Glim: {
        title: 'Glow nearby',
        variants: ['Close glow', 'Wide glow'],
        hint: 'Walk within four or six metres to light it up. Step away to switch it off.'
    },
    Bramble: {
        title: 'Carry cart',
        variants: ['Coral wheels', 'Berry wheels'],
        hint: 'Interact to pick up your cart. Interact again in a clear spot to drop it.'
    },
    Kite: {
        title: 'Winged cart',
        variants: ['Aqua wings', 'Gold wings'],
        hint: 'Interact to drive. Lift off to fly, then land on your wheels.'
    }
};

export function ResidentTrick({ name, studio, source, borrow, back, close }: ResidentTrickProps) {
    const [alternate, choose] = useState(false);
    const view = studio.snapshot();
    const world = view.world;
    const item = useMemo(() => computeResidentTrick({ name, source, alternate, world }), [
        name,
        source,
        alternate,
        world
    ]);
    const { title, variants, hint } = tricks[name];

    const disabled = !!studio.room || view.mode !== 'Play' || !!view.pending || !!view.revision || view.busy ||
        view.draftSaving || view.status !== 'Saved' || studio.savingPlacement;
    function keep(item: WorldObject) {
        if (!disabled && studio.snapshot() === view) {
            borrow(item);
        }
    }
    return (
        <div className="face-workshop">
            <div className="row">
                <button onClick={back}>Back</button>
                <strong>{title}</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {typeof item === 'string' ? <p role="alert">{item}</p> : (
                <>
                    <TrickPreview name={name} studio={studio} item={item} />
                    <div className="face-options">
                        <p>{hint}</p>
                        {item.scale !== undefined && item.scale < (source.scale ?? 1) && (
                            <small>Scaled to {item.scale * 100}% to fit the water.</small>
                        )}
                        <div className="row">
                            <button aria-pressed={!alternate} onClick={() => choose(false)}>{variants[0]}</button>
                            <button aria-pressed={alternate} onClick={() => choose(true)}>{variants[1]}</button>
                        </div>
                        <button className="primary" disabled={disabled} onClick={() => keep(item)}>Keep trick</button>
                    </div>
                </>
            )}
        </div>
    );
}

function TrickPreview({ name, studio, item }: PreviewProps) {
    const [drive, roll] = useState(false);
    const choice = useMemo(() => {
        switch (name) {
            case 'Kite':
                return drive ? 'Drive' : 'Fly';
            case 'Bramble':
                return 'Pick up';
            case 'Glim':
                return { kind: 'React' } as const;
            default:
                return 'Move';
        }
    }, [drive, name]);
    if (name === 'Skim') {
        return <Lagoon studio={studio} item={item} />;
    }
    return (
        <div className="motion-preview">
            <MotionPreview studio={studio} item={item} choice={choice} label={tricks[name].title + ' preview'} />
            {name === 'Kite' && <button onClick={() => roll(!drive)}>{drive ? 'Show flight' : 'Show driving'}</button>}
        </div>
    );
}

function Lagoon({ studio, item }: Pick<PreviewProps, 'studio' | 'item'>) {
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const terrain = studio.snapshot().world.terrain;
    const world = useMemo(() => ({ ...createWorld('lagoon'), terrain, objects: [{ ...item, rules: [] }] }), [
        terrain,
        item
    ]);
    return (
        <div className="motion-preview">
            <div className="swim-window">
                <SwimPreview world={world} paused={paused} placement={false} quality={studio.graphics.choice} />
            </div>
            <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
        </div>
    );
}
