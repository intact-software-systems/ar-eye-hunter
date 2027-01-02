import { useEffect, useRef, useState } from 'react';

import { CatalogueCard, CatalogueHeading } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { InvitationPreview, privateHostingNotice } from '@shared-react/temporary-game/game-invitations.tsx';

import { isBeaconCourse, type BeaconCourse } from '../../rallar-party/public-description.ts';
import { enterEvening, type Entry, type Evening } from './evening.ts';
import { TypingCourtFields } from './typing-court.tsx';

export interface WelcomeProps {
    readonly entry: Entry;
    readonly signal: AbortSignal;
}

export function useEvening({ entry, signal }: WelcomeProps) {
    const [evening, show] = useState<Evening>();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    async function enter(name: string, course?: BeaconCourse) {
        const visit = entry.kind === 'host' ? course && { kind: entry.kind, course } : entry;
        if (!visit) {
            return;
        }
        setBusy(true);
        setFailed(false);
        try {
            const result = await enterEvening(visit, name, signal);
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
    enter(name: string, course?: BeaconCourse): Promise<void>;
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
                    const data = new FormData(event.currentTarget);
                    const course = String(data.get('course'));
                    void enter(
                        String(data.get('name')).trim(),
                        isBeaconCourse(course) ? course : undefined
                    );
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
            {host && <TypingCourtFields />}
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
