import { useState } from 'react';
import type { PartPose } from '../parts/animation.ts';
import { proposeMoves, type MoveOffer } from '../swimming/quick-moves/propose-moves.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { releaseCreation } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';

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

export function WakeArrival({ studio, preview, pose, close, back }: ArrivalProps) {
    const [choices] = useState(() => {
        const parts = preview.parts?.map((part) => part.whole ? { ...part, id: studio.nextId() } : part);
        const source = { ...preview, id: studio.nextId(), parts };
        const { draft } = studio.snapshot();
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
    return (
        <section className="wake-controls" aria-label="Choose a destination">
            <small role="status">
                {saving
                    ? 'Saving copy…'
                    : stale
                    ? 'Drawing changed. Open Wake up again.'
                    : notice || choices.swimIssue || 'Play with an editable copy. Your drawing stays here.'}
            </small>
            <div className="wake-moves">
                {choices.moves.map((offer) => (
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
                <button disabled={saving} onClick={close}>Back to drawing</button>
                <button disabled={saving} onClick={back}>Change movement</button>
            </div>
        </section>
    );
}
