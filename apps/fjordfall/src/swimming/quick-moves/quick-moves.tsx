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
    const description = useId();
    const location = useId();
    const [{ world, destination, reason }] = moves;
    const wings = moves.some((offer) => offer.move === 'Fly' && offer.model.travelDesign?.wings);
    const smaller = moves.find((offer) => (offer.item.scale ?? 1) < (offer.model.scale ?? 1));
    return (
        <div className="destination-moves">
            <small id={description}>
                {reason}
                <span id={location}>
                    Editable copy in {typeof destination === 'string' && 'a new world · '}
                    <strong>{world.name}</strong>
                </span>
                {wings && ' · Fly with removable wings'}
                {smaller && ' · Swim at ' + (smaller.item.scale ?? 1) * 100 + '%'}
            </small>
            {moves.map((offer) => (
                <button
                    key={offer.move}
                    className={offer === suggested ? 'primary' : undefined}
                    aria-describedby={offer.move === 'Step ashore' ? location : description}
                    disabled={locked}
                    onClick={() => launch(offer)}
                >
                    <MoveIcon move={offer.move} />
                    {typeof destination === 'string' ? offer.move + ' in new ' + world.name : offer.move + ' now'}
                </button>
            ))}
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
