import {
    useId,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { PartPose } from '../../parts/animation/animation.ts';
import { proposeMoves, type MoveOffer } from '../../swimming/quick-moves/propose-moves.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { releaseCreation } from '../../world/release-creation.ts';
import type { Studio } from '../../world/studio.ts';

interface ArrivalProps {
    readonly studio: Studio;
    readonly preview: WorldObject;
    readonly pose: () => PartPose;
    readonly close: () => void;
    readonly back: () => void;
}

function destination(offer: MoveOffer) {
    const fresh = typeof offer.destination === 'string';
    const scale = offer.item.scale ?? 1;
    const size = scale < (offer.model.scale ?? 1) ? ' at ' + Math.round(scale * 100) + '%' : '';
    return offer.reason + (fresh ? 'New ' : '') + offer.world.name + size;
}

// A retry must recognise a draft archived just before the tab closed.
// Only the library source is stable. Launch and swim allocate fresh placement IDs.
export function wakeSource(preview: WorldObject, id: string): WorldObject {
    const used = new Set(preview.parts?.map((part) => part.id));
    let whole = 'wake';
    for (let index = 1; used.has(whole); index++) {
        whole = 'wake-' + index;
    }
    const parts = preview.parts?.map((part) => part.whole && !part.id ? { ...part, id: whole } : part);
    return { ...preview, id, parts };
}

function useWakeArrival({ studio, preview, pose }: ArrivalProps) {
    const [choices] = useState(() => {
        const { world, draft } = studio.snapshot();
        const source = wakeSource(preview, draft?.id ?? world.id);
        const { offers, origin, swimIssue } = proposeMoves({ studio, source });
        return { source, draft, origin, swimIssue, moves: offers.filter(({ move }) => move !== 'Step ashore') };
    });
    const [notice, report] = useState('');
    const view = studio.snapshot();
    const saving = studio.savingPlacement;
    const stale = view.world !== choices.origin || view.draft !== choices.draft;
    const locked = saving || stale || view.busy || view.draftSaving || view.status !== 'Saved';
    async function launch(offer: MoveOffer) {
        if (locked) {
            return;
        }
        await releaseCreation(studio, {
            ...offer,
            source: choices.source,
            play: offer.move === 'Swim' ? 'Become' : true,
            wake: { world: choices.origin, draft: choices.draft, pose: pose() }
        });
        report(studio.snapshot().notice || 'Check the drawing and try again.');
    }
    const issue = notice || choices.swimIssue;
    const warning = choices.moves.length ? 'Choose a move to place a copy and play. Your drawing stays here.' : '';
    const status = saving
        ? 'Saving copy…'
        : stale
        ? 'Drawing changed. Open Wake up again.'
        : [warning, issue].filter(Boolean).join(' ');
    return { moves: choices.moves, saving, locked, status, launch };
}

export function WakeArrival(props: ArrivalProps) {
    const { moves, saving, locked, status, launch } = useWakeArrival(props);
    const chooser = useRef<HTMLElement>(null);
    const description = useId();
    useLayoutEffect(() => chooser.current?.focus(), []);
    return (
        <section
            className="wake-controls"
            aria-label="Choose a destination"
            aria-describedby={description}
            ref={chooser}
            tabIndex={-1}
        >
            <small role="status" id={description}>{status}</small>
            <div className="wake-moves">
                {moves.map((offer) => (
                    <button
                        key={offer.move}
                        disabled={locked}
                        aria-label={offer.move + ' now'}
                        aria-description={destination(offer)}
                        onClick={() => void launch(offer)}
                    >
                        {offer.move}
                        <small>{destination(offer)}</small>
                    </button>
                ))}
            </div>
            <div>
                <button disabled={saving} onClick={props.close}>Back to drawing</button>
                <button disabled={saving} onClick={props.back}>Change movement</button>
            </div>
        </section>
    );
}
