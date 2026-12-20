import { ArrowRight, Save } from 'lucide-react';
import { type Gait, type TravelControl } from './travel-design.ts';

interface TravelActionsProps {
    readonly testCart: (() => void) | undefined;
    readonly name: TravelControl | Gait;
    readonly busy: boolean;
    readonly locked: boolean;
    readonly keep: () => void;
    readonly worldButton: React.RefObject<HTMLButtonElement | null>;
    readonly previewHere: (() => void) | undefined;
    readonly chooseWorld: (() => void) | undefined;
}

export function TravelActions(
    { name, busy, locked, keep, chooseWorld, previewHere, worldButton, testCart }: TravelActionsProps
) {
    const save = (
        <button className={chooseWorld ? undefined : 'primary'} disabled={locked} aria-busy={busy} onClick={keep}>
            <Save aria-hidden="true" />
            {chooseWorld ? 'Keep for later' : 'Keep ' + name}
        </button>
    );
    const trial = testCart && <button disabled={locked} onClick={testCart}>Test cart</button>;
    if (!chooseWorld) {
        return trial ? <div className="release-actions">{trial}{save}</div> : save;
    }
    return (
        <>
            {trial}
            <small>Keep for later saves the design. Preview to place it.</small>
            <div className="release-actions" data-current-world={!!previewHere}>
                {previewHere && (
                    <button className="primary" disabled={locked} onClick={previewHere}>Preview here</button>
                )}
                <button
                    className={previewHere ? undefined : 'primary'}
                    disabled={locked}
                    aria-busy={busy}
                    ref={worldButton}
                    onClick={chooseWorld}
                >
                    Choose world<ArrowRight aria-hidden="true" />
                </button>
                {save}
            </div>
        </>
    );
}
