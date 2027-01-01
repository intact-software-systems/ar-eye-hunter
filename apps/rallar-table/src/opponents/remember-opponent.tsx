import { rallar } from '@shared-web/browser/rallar.ts';
import { useState } from 'react';
import { opponents } from './opponents.ts';

interface Names {
    readonly principals: readonly string[];
    readonly colours: readonly string[];
}

export function RememberOpponent({ principals, colours }: Names) {
    const me = rallar.session()?.clientId;
    if (rallar.session()?.guestRoom || !me || !principals.includes(me)) {
        return null;
    }
    return (
        <>
            {principals.map((id, index) =>
                id === me ? null : <SaveOpponent key={id} owner={me} principal={id} colour={colours[index]} />
            )}
        </>
    );
}

interface SaveOpponentProps {
    readonly owner: string;
    readonly principal: string;
    readonly colour: string;
}

function SaveOpponent({ owner, principal, colour }: SaveOpponentProps) {
    const [saved, setSaved] = useState('');
    const [error, setError] = useState(false);
    if (saved) {
        return <p>Remembered {saved}</p>;
    }
    return (
        <details>
            <summary>Remember opponent on this device · {colour}</summary>
            <form
                onSubmit={async (event) => {
                    event.preventDefault();
                    const name = String(new FormData(event.currentTarget).get('label')).trim();
                    if (!name) {
                        return;
                    }
                    try {
                        const store = await opponents(owner);
                        await store.set(principal, name);
                        setSaved(name);
                    }
                    catch {
                        setError(true);
                    }
                }}
            >
                <p>Verified player · {principal}</p>
                <label>
                    Name on this device<input name="label" required maxLength={36} autoComplete="off" />
                </label>
                <button>Remember</button>
                {error && <p role="alert">Could not save this opponent on this device.</p>}
            </form>
        </details>
    );
}
