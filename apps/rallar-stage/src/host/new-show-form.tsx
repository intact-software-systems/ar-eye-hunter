import { useState, type SubmitEvent } from 'react';

import { SHOW_NAME_MAX_LENGTH } from '../show/show-state.ts';

interface NewShowFormProps {
    readonly failure: string | null;
    openShow(showName: string): Promise<void>;
    signOut(): Promise<void>;
}

export function NewShowForm({ failure, openShow, signOut }: NewShowFormProps) {
    const [isBusy, setBusy] = useState(false);

    const submit = async (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const showName = String(new FormData(event.currentTarget).get('showName')).trim();
        if (showName) {
            setBusy(true);
            await openShow(showName);
            setBusy(false);
        }
    };

    return (
        <form className="card" onSubmit={(event) => void submit(event)}>
            <h2>Open a show</h2>
            <label htmlFor="show-name">Name of the show</label>
            <input id="show-name" name="showName" maxLength={SHOW_NAME_MAX_LENGTH} autoComplete="off" required />
            {failure && <p className="failure" role="alert">{failure}</p>}
            <div className="actions">
                <button type="submit" disabled={isBusy}>Open the show</button>
                <button type="button" className="quiet" disabled={isBusy} onClick={() => void signOut()}>
                    Sign out
                </button>
            </div>
        </form>
    );
}
