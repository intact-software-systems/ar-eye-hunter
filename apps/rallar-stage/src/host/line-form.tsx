import type { SubmitEvent } from 'react';

import { SHOW_LINE_MAX_LENGTH } from '../show/scene.ts';

interface LineFormProps {
    readonly isDisabled: boolean;
    putOnScreen(line: string): void;
}

export function LineForm({ putOnScreen, isDisabled }: LineFormProps) {
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        putOnScreen(String(new FormData(event.currentTarget).get('line')).trim());
        event.currentTarget.reset();
    };

    return (
        <form onSubmit={submit}>
            <label htmlFor="line">Next line</label>
            <input id="line" name="line" maxLength={SHOW_LINE_MAX_LENGTH} autoComplete="off" required />
            <div className="actions">
                <button type="submit" disabled={isDisabled}>Put it on the screen</button>
                <button type="button" className="quiet" disabled={isDisabled} onClick={() => putOnScreen('')}>
                    Clear the screen
                </button>
            </div>
        </form>
    );
}
