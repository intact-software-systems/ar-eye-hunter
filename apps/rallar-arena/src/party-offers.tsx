import { useEffect, useState } from 'react';

import { createPartyOffers } from '@shared-web/browser/parties/party-offer-resource.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { StateScope } from '@shared/api/state-types.ts';

interface PartyOffersProps {
    readonly scope: StateScope;
}

export function PartyOffers({ scope }: PartyOffersProps) {
    const [owner] = useState(() => createPartyOffers(rallar, scope));
    const [state, setState] = useState(owner.getState());
    const [query, setQuery] = useState('');
    useEffect(() => {
        const unsubscribe = owner.onChange(setState);
        void owner.start();
        return () => {
            unsubscribe();
            owner.stop();
        };
    }, [owner]);
    const filter = query.trim().toLowerCase();
    const parties = state.view?.offers.filter((offer) =>
        !filter || offer.aliases.some((alias) => alias.toLowerCase().includes(filter))
    );
    return (
        <section className="tournaments" aria-label="Party offers">
            <h2>Relic Hunters parties</h2>
            <p>
                Signed-in players in the default Relic Hunters workspace can see these offers. Search by an alias a
                player shared for this party.
            </p>
            <div className="account">
                <label>
                    Find a player<input
                        type="search"
                        autoComplete="off"
                        value={query}
                        onChange={(event) => setQuery(event.currentTarget.value)}
                    />
                </label>
                <button type="button" onClick={() => void owner.refresh()}>Refresh parties</button>
            </div>
            {!parties && (
                <p role="status">{state.error ? 'Party offers are unavailable.' : 'Waiting for current offers…'}</p>
            )}
            {parties?.length === 0 && <p role="status">No parties found.</p>}
            {parties?.map((offer, index) => (
                <article key={index}>
                    <h3>
                        {offer.label} · <strong>{offer.availability === 'open' ? 'Open' : 'Full'}</strong>
                    </h3>
                    {offer.aliases.length > 0 && <p>{offer.aliases.join(', ')}</p>}
                </article>
            ))}
        </section>
    );
}
