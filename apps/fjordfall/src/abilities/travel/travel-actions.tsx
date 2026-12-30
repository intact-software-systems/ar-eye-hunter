import { ArrowRight, Save } from 'lucide-react';

import type { Gait, TravelControl } from './travel-design.ts';

interface TravelActionsProps {
    readonly testCart: (() => void) | undefined;
    readonly name: TravelControl | Gait;
    readonly busy: boolean;
    readonly locked: boolean;
    readonly keep: () => void;
    readonly worldButton: React.RefObject<HTMLButtonElement | null>;
    readonly perchRoute: string | undefined;
    readonly previewHere: (() => void) | undefined;
    readonly chooseWorld: (() => void) | undefined;
}

export function TravelActions(
    { name, busy, locked, keep, chooseWorld, previewHere, perchRoute, worldButton, testCart }: TravelActionsProps
) {
    const save = (
        <button className={chooseWorld ? undefined : 'primary'} disabled={locked} aria-busy={busy} onClick={keep}>
            <Save aria-hidden="true" />
            {chooseWorld ? 'Save design' : 'Keep ' + name}
        </button>
    );
    const trial = testCart && <button disabled={locked} onClick={testCart}>Test cart</button>;
    if (!chooseWorld) {
        return trial ? <div className="release-actions">{trial}{save}</div> : save;
    }
    return (
        <>
            {trial}
            {!perchRoute && <small>Save design updates this creation. Choose a world to place a copy.</small>}
            <div className="release-actions" data-current-world={!!previewHere}>
                {perchRoute && <small>To perch, Save design → {perchRoute} → Free.</small>}
                {previewHere && <button className="primary" disabled={locked} onClick={previewHere}>Copy here</button>}
                <button
                    className={previewHere ? undefined : 'primary'}
                    disabled={locked}
                    aria-busy={busy}
                    ref={worldButton}
                    onClick={chooseWorld}
                >
                    {previewHere ? 'Other worlds' : 'Choose world'}
                    <ArrowRight aria-hidden="true" />
                </button>
                {save}
            </div>
        </>
    );
}
