import { useState, type MouseEvent } from 'react';

import { PanelStep, usePanelStep } from '../controls/actions/panel-step.tsx';
import { drawingGift } from '../library/drawing-gift.ts';
import { downloadWorld } from '../library/world-files.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { ChooseDrawings } from './choose-drawings.tsx';

interface GiftProps {
    readonly studio: Studio;
    readonly back: () => void;
    readonly done: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function MakeGift({ studio, back, done }: GiftProps) {
    const [gift, prepare] = useState<FjordWorld>();
    const preview = gift && <GiftPreview gift={gift} back={() => prepare(undefined)} done={done} />;
    return <ChooseDrawings intent="Gift" studio={studio} back={back} next={prepare} preview={preview} />;
}

export function LibraryGift({ item }: { readonly item: WorldObject; }) {
    const step = usePanelStep();
    const [gift, prepare] = useState<FjordWorld>();
    const [issue, explain] = useState('');
    function preview(event: MouseEvent<HTMLButtonElement>) {
        const copy = drawingGift(item);
        const problem = validateWorld(copy)[0];
        if (problem) {
            explain(problem);
            return;
        }
        explain('');
        prepare(copy);
        step.open(event);
    }
    return (
        <>
            <button onClick={preview}>Make a gift</button>
            {issue && <p role="alert">{issue}</p>}
            {step.origin && gift && (
                <PanelStep origin={step.origin} label="Preview gift" className="library-gift" close={step.close}>
                    <GiftPreview gift={gift} done={step.close} />
                </PanelStep>
            )}
        </>
    );
}

interface PreviewProps {
    readonly gift: FjordWorld;
    readonly back?: () => void;
    readonly done: GiftProps['done'];
}

function GiftPreview({ gift, back, done }: PreviewProps) {
    const [downloaded, finish] = useState(false);
    return (
        <div className="room-setup">
            <strong>One editable drawing</strong>
            <div className="gift-preview">
                <Thumbnail item={gift.objects[0]} fit />
                <p>
                    The file keeps the shape, paint and supported decorations. Moving parts become blocks. Names, rules
                    and hidden parts stay here.
                </p>
                <p>Anyone with the file can change their own copy. Your world stays yours.</p>
                {downloaded && (
                    <p role="status">Give the file to a friend you trust. They can open it in Worlds → Import.</p>
                )}
            </div>
            <div className="room-actions">
                {back && <button onClick={back}>Back</button>}
                <button onClick={done}>{downloaded ? 'Done' : 'Cancel'}</button>
                <button
                    className="primary"
                    onClick={() => {
                        downloadWorld(gift);
                        finish(true);
                    }}
                >
                    Download gift
                </button>
            </div>
        </div>
    );
}
