import { isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { toApiFailureMessage } from '@shared-web/browser/api/to-api-failure-message.ts';
import { toRequestFailureMessage } from '@shared-web/browser/auth/to-session-end-message.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useState } from 'react';

import { createShow } from './create-show.ts';
import { HostStage } from './host-stage.ts';
import { NewShowForm } from './new-show-form.tsx';
import { readSavedShow, writeSavedShow, type SavedShow } from './saved-show.ts';
import { ShowDesk } from './show-desk.tsx';

interface HostDeskProps {
    readonly rallar: RallarFacade;
    readonly hostPrincipalId: string;
}

/** The signed-in host's page: the show that runs, also after a reload, or the form for a new one. */
export function HostDesk({ rallar, hostPrincipalId }: HostDeskProps) {
    const [stage, setStage] = useState<HostStage | 'reading' | 'none'>('reading');
    const [failure, setFailure] = useState<string | null>(null);

    const openStage = (saved: SavedShow) => setStage(new HostStage({ rallar, hostPrincipalId, saved }));

    useEffect(() => {
        void readSavedShow(hostPrincipalId)
            .catch((error) => console.warn('The saved show cannot be read:', toError(error).message))
            .then((saved) => saved ? openStage(saved) : setStage('none'));
    }, []);

    const openShow = async (showName: string) => {
        setFailure(null);
        try {
            const saved = await createShow(rallar.rooms, showName);
            await writeSavedShow(hostPrincipalId, saved);
            openStage(saved);
        }
        catch (error) {
            setFailure(toCreateFailure(toError(error), rallar));
        }
    };

    if (stage === 'reading') {
        return <p role="status">Opening…</p>;
    }
    return stage === 'none'
        ? <NewShowForm failure={failure} openShow={openShow} signOut={() => rallar.auth.logout()} />
        : <ShowDesk stage={stage} startAnother={() => setStage('none')} />;
}

function toCreateFailure(error: Error, rallar: RallarFacade): string {
    return isTemporaryApiFailure(error)
        ? 'Can’t reach the server. Try again in a moment.'
        : toRequestFailureMessage(new Error(toApiFailureMessage(error), { cause: error }), rallar.session());
}
