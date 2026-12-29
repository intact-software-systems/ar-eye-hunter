import { discoveryAliases } from '@shared/api/discovery/discovery-aliases.ts';
import type { PartyOfferSettings } from '@shared/api/parties/party-offer.ts';
import type { PartyRequest } from '@shared/api/parties/party-request.ts';

interface PartyOfferControlsProps {
    readonly settings: PartyOfferSettings;
    readonly leader: boolean;
    readonly disabled: boolean;
    submit(request: PartyRequest): void;
}

export function PartyOfferControls({ settings, leader, disabled, submit }: PartyOfferControlsProps) {
    const { ref, rosterRevision: expectedRosterRevision, expectedPartyRevision, published, alias } = settings;
    function changeAlias(value: string) {
        const choice = discoveryAliases.find((candidate) => candidate === value);
        if (choice || value === '') {
            submit({
                ref,
                expectedRosterRevision,
                intent: { action: 'set-offer-alias', alias: choice ?? null, expectedPartyRevision }
            });
        }
    }
    return (
        <>
            <p>
                Signed-in players in this workspace can see a listed party’s availability. Only aliases you choose
                appear in player search.
            </p>
            {leader && (
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                        submit({
                            ref,
                            expectedRosterRevision,
                            intent: { action: published ? 'hide-offer' : 'publish-offer', expectedPartyRevision }
                        })}
                >
                    {published ? 'Hide party' : 'Publish party'}
                </button>
            )}
            {published && (
                <label>
                    Show me in Discover
                    <select
                        value={alias ?? ''}
                        disabled={disabled}
                        onChange={(event) => changeAlias(event.currentTarget.value)}
                    >
                        <option value="">Stay anonymous</option>
                        {discoveryAliases.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
                    </select>
                </label>
            )}
        </>
    );
}
