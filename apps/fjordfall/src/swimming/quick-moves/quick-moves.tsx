import {
    Bug,
    Fish,
    Footprints,
    TreePine
} from 'lucide-react';
import { useId, useState } from 'react';

import { AbilityIcon } from '../../abilities/ability-icon.tsx';
import { releaseCreation } from '../../world/release-creation.ts';
import {
    proposeMoves,
    type MoveOffer,
    type QuickMovesProps
} from './propose-moves.ts';

import './quick-moves.css';

export function QuickMoves(props: QuickMovesProps) {
    const { studio } = props;
    const [choices] = useState(() => proposeMoves(props));
    const { origin, source, offers, suggested } = choices;
    const destinations = Map.groupBy(offers, (offer) => offer.destination);
    const view = studio.snapshot();
    if (studio.room || view.mode !== 'Create' || view.editing) {
        return null;
    }
    const stale = view.draft !== source || view.world !== origin || view.pending ||
        view.revision || view.testing || view.outline || view.partTool?.gesture;
    const busy = view.busy || studio.savingPlacement || view.draftSaving || view.status === 'Saving';
    const locked = !!stale || busy || view.status !== 'Saved';
    function launch(offer: MoveOffer) {
        if (!locked) {
            const play = offer.move === 'Swim' ? 'Become' : offer.move === 'Step ashore' ? 'Ashore' : true;
            void releaseCreation(studio, { ...offer, source, play });
        }
    }
    return (
        <div className="quick-moves" role="group" aria-label="Play now">
            {Array.from(
                destinations,
                ([destination, moves]) => (
                    <DestinationMoves
                        key={typeof destination === 'string' ? destination : 'current'}
                        moves={moves}
                        suggested={suggested}
                        locked={locked}
                        launch={launch}
                    />
                )
            )}
            {choices.swimIssue && <small>Swim unavailable. {choices.swimIssue}</small>}
            {offers.filter((offer) => offer.move !== 'Step ashore').length < 4 && (
                <small>No safe start for some moves. Check abilities or choose a world manually.</small>
            )}
        </div>
    );
}

interface DestinationMovesProps {
    readonly moves: readonly MoveOffer[];
    readonly suggested: MoveOffer | undefined;
    readonly locked: boolean;
    readonly launch: (offer: MoveOffer) => void;
}

function DestinationMoves({ moves, suggested, locked, launch }: DestinationMovesProps) {
    const location = useId();
    const reasonId = useId();
    const wingsId = useId();
    const sizeId = useId();
    const [{ world, destination, reason }] = moves;
    const swim = moves.find((offer) => offer.move === 'Swim');
    const flight = moves.find((offer) => offer.move === 'Fly' && offer.model.travelDesign?.wings);
    const fresh = typeof destination === 'string';
    const ordered = swim ? [swim, ...moves.filter((offer) => offer !== swim)] : moves;
    return (
        <div className="destination-moves">
            <small>
                <span id={reasonId}>{reason}</span>
                <span id={location}>
                    Automatically place an editable copy in {fresh && 'a new world · '}
                    <strong>{world.name}</strong>
                </span>
            </small>
            {ordered.map((offer) => {
                const label = fresh ? offer.move + ' in new ' + world.name : offer.move + ' now';
                const details = [
                    offer.move !== 'Step ashore' && reasonId,
                    location,
                    offer === flight && wingsId,
                    offer.swimSize && sizeId
                ];
                return (
                    <button
                        key={offer.move}
                        className={offer === suggested ? 'primary' : undefined}
                        aria-describedby={details.filter(Boolean).join(' ')}
                        disabled={locked}
                        onClick={() => launch(offer)}
                    >
                        <MoveIcon move={offer.move} />
                        <span>{label}</span>
                    </button>
                );
            })}
            {flight && <small id={wingsId}>Fly includes removable wings.</small>}
            {swim?.swimSize && <small id={sizeId}>Swim at {swim.swimSize}.</small>}
        </div>
    );
}

function MoveIcon({ move }: { readonly move: MoveOffer['move']; }) {
    switch (move) {
        case 'Step ashore':
            return <TreePine />;
        case 'Swim':
            return <Fish />;
        case 'Walk':
            return <Footprints />;
        case 'Crawl':
            return <Bug />;
        default:
            return <AbilityIcon name={move} />;
    }
}
