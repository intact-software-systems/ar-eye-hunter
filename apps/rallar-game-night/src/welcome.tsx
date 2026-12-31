import { useEffect, useRef, useState } from 'react';

import { CatalogueCard, CatalogueHeading } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { InvitationPreview, privateHostingNotice } from '@shared-react/temporary-game/game-invitations.tsx';

import { enterEvening, type Entry, type Evening } from './evening.ts';

export interface WelcomeProps {
    readonly entry: Entry;
    readonly signal: AbortSignal;
}

export function useEvening({ entry, signal }: WelcomeProps) {
    const [evening, show] = useState<Evening>();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    async function enter(name: string) {
        setBusy(true);
        setFailed(false);
        try {
            const result = await enterEvening(entry, name, signal);
            if (!signal.aborted) {
                show(result);
                setFailed(!result);
            }
        }
        catch {
            if (!signal.aborted) {
                setFailed(true);
            }
        }
        finally {
            if (!signal.aborted) {
                setBusy(false);
            }
        }
    }
    useEffect(() => {
        if (entry.kind === 'return') {
            void enter('');
        }
    }, [entry]);
    return { evening, enter, busy, failed };
}

interface WelcomeFormProps {
    readonly entry: Entry;
    readonly busy: boolean;
    enter(name: string): Promise<void>;
}

export function WelcomeForm({ entry, busy, enter }: WelcomeFormProps) {
    const form = useRef<HTMLFormElement>(null);
    const host = entry.kind === 'host';
    return (
        <form
            ref={form}
            onSubmit={(event) => {
                event.preventDefault();
                if (!busy) {
                    void enter(String(new FormData(event.currentTarget).get('name')).trim());
                }
            }}
        >
            <CatalogueHeading title="Game night" note={host ? privateHostingNotice : undefined}>
                <label>
                    Display name<input
                        name="name"
                        placeholder="Your name"
                        required
                        maxLength={64}
                        autoComplete="nickname"
                    />
                </label>
                {host && <a href="/tv">Show on TV</a>}
            </CatalogueHeading>
            {entry.kind === 'join' && <InvitationPreview invitation={entry.invitation} />}
            <div className="catalogue-grid">
                <CatalogueCard
                    image="/evening.webp"
                    category="Private · Invite only"
                    title="Play together"
                    description={host ? 'Pick games and invite your friends.' : 'Join your friends at the table.'}
                    action={host ? 'Host Game Night' : 'Join Game Night'}
                    disabled={busy}
                    onClick={() => form.current?.requestSubmit()}
                />
                {host && (
                    <CatalogueCard
                        image="/tv.webp"
                        category="Shared screen"
                        title="TV display"
                        description="Show arrivals, reactions and results."
                        action="Pair a TV"
                        href="/tv"
                    />
                )}
            </div>
        </form>
    );
}
