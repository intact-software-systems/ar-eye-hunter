import { useEffect, useState } from 'react';

import type { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import type { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { PartyOfferSettingsResponse } from '@shared/api/parties/party-offer.ts';
import type { PartyRequest } from '@shared/api/parties/party-request.ts';

import { PartyOfferControls } from './party-offer-controls.tsx';

interface PartyOfferPanelProps {
    readonly party: Pick<RallarParty, 'getState' | 'onChange' | 'act'>;
    readonly owner: Pick<
        AuthenticatedResource<PartyOfferSettingsResponse, never>,
        'getState' | 'onChange' | 'refresh' | 'start' | 'stop'
    >;
}

export function PartyOfferPanel({ party, owner }: PartyOfferPanelProps) {
    const [roster, setRoster] = useState(party.getState());
    const [state, setState] = useState(owner.getState());
    const current = roster.view?.party;
    useEffect(() => party.onChange(setRoster), [party]);
    useEffect(() => {
        if (!current) {
            return;
        }
        const unsubscribe = owner.onChange(setState);
        void owner.start();
        return () => {
            unsubscribe();
            owner.stop();
        };
    }, [owner, current?.ref.partyId, current?.rosterRevision]);
    const settings = state.view?.settings;
    if (!current) {
        return null;
    }
    if (
        !settings || !isSameGroupScope(settings.ref, current.ref) || settings.ref.partyId !== current.ref.partyId ||
        settings.rosterRevision !== current.rosterRevision
    ) {
        return <button type="button" onClick={() => void owner.refresh()}>Refresh party visibility</button>;
    }
    const leader = current.leaderPrincipalId === roster.view?.principalId;
    if (!leader && !settings.published) {
        return null;
    }
    async function submit(request: PartyRequest) {
        if (owner.getState() !== state || party.getState() !== roster) {
            return;
        }
        await party.act(request);
        if (party.getState().view?.party?.ref.partyId === request.ref.partyId) {
            await owner.refresh();
        }
    }
    return (
        <section className="panel stack" aria-label="Party visibility">
            <strong>Party visibility</strong>
            <PartyOfferControls
                settings={settings}
                leader={leader}
                disabled={roster.busy || roster.retryPending}
                submit={submit}
            />
        </section>
    );
}
