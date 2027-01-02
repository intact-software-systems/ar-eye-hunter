import { toSessionEndNotice } from '@shared-web/browser/auth/to-session-end-message.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { useEffect, useState } from 'react';

import { HostDesk } from './host-desk.tsx';
import { SignInForm } from './sign-in-form.tsx';

interface HostPageProps {
    readonly rallar: RallarFacade;
}

export function HostPage({ rallar }: HostPageProps) {
    const [session, setSession] = useState<AuthSession | undefined>(() => rallar.auth.restore());
    const [notice, setNotice] = useState<string | null>(null);

    useEffect(() => {
        let previous = rallar.session();
        return rallar.auth.onChange((state) => {
            setNotice(toSessionEndNotice(previous, state));
            setSession(state.session);
            previous = state.session;
        }, { emitCurrent: false });
    }, [rallar]);

    return (
        <main className="host">
            <h1>Rallar Stage</h1>
            {session
                ? <HostDesk key={session.clientId} rallar={rallar} hostPrincipalId={session.clientId} />
                : <SignInForm rallar={rallar} notice={notice} />}
        </main>
    );
}
