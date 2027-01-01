import {
    useEffect,
    useRef,
    useState
} from 'react';

import { CatalogueCard, CatalogueHeading } from '@shared-react/game-catalogue/game-catalogue.tsx';
import { InvitationPreview, privateHostingNotice } from '@shared-react/temporary-game/game-invitations.tsx';

import { tableGames } from '../../rallar-table/public-description.ts';
import { nightGames } from '../../rallar-table/src/game-night/round.ts';
import { isEventGame } from '../../rallar-table/src/game-night/table-layout.ts';
import {
    enterEvening,
    type Entry,
    type Evening
} from './evening.ts';

export interface WelcomeProps {
    readonly entry: Entry;
    readonly signal: AbortSignal;
}

const unavailable = 'Could not open the evening. Check your invitation and connection.';

export function useEvening({ entry, signal }: WelcomeProps) {
    const [evening, show] = useState<Evening>();
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState('');
    async function enter(visit: Entry, name: string) {
        setBusy(true);
        setFailure('');
        try {
            const result = await enterEvening(visit, name, signal);
            if (signal.aborted) {
                return;
            }
            if (result && 'kind' in result) {
                setFailure(
                    'A Game Night is pending. Select ' + nightGames[result.game] + ' and host again to recover it.'
                );
                return;
            }
            show(result);
            setFailure(result ? '' : unavailable);
        }
        catch {
            if (!signal.aborted) {
                setFailure(unavailable);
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
            void enter(entry, '');
        }
    }, [entry]);
    return { evening, enter, busy, failure };
}

interface WelcomeFormProps {
    readonly entry: Entry;
    readonly busy: boolean;
    enter(visit: Entry, name: string): Promise<void>;
}

function submitEvening({ entry, busy, enter }: WelcomeFormProps, form: HTMLFormElement) {
    if (busy) {
        return;
    }
    const fields = new FormData(form);
    const name = String(fields.get('name')).trim();
    if (entry.kind !== 'host') {
        return enter(entry, name);
    }
    const game = fields.get('game');
    if (typeof game === 'string' && isEventGame(game)) {
        return enter({ kind: 'host', game }, name);
    }
}

export function WelcomeForm(props: WelcomeFormProps) {
    const { entry, busy } = props;
    const form = useRef<HTMLFormElement>(null);
    const host = entry.kind === 'host';
    return (
        <form
            ref={form}
            onSubmit={(event) => {
                event.preventDefault();
                void submitEvening(props, event.currentTarget);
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
                {host && (
                    <label>
                        Table game
                        <select name="game" defaultValue={entry.game} disabled={busy}>
                            {tableGames.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                        </select>
                    </label>
                )}
                {host && <a href="/tv">Show on TV</a>}
            </CatalogueHeading>
            {entry.kind === 'join' && <InvitationPreview invitation={entry.invitation} />}
            <div className="catalogue-grid">
                <CatalogueCard
                    image="/evening.webp"
                    category="Private · Invite only"
                    title="Play together"
                    description={host
                        ? 'Play your chosen game alongside Hearts and Trivia.'
                        : 'Join your friends at the table.'}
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
