import { useState, type MouseEvent } from 'react';

import { downloadWorld } from '../library/world-files.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { ChooseDrawings } from './choose-drawings.tsx';

interface GiftProps {
    readonly studio: Studio;
    readonly back: () => void;
    readonly done: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function MakeGift({ studio, back, done }: GiftProps) {
    const [gift, prepare] = useState<FjordWorld>();
    const [downloaded, finish] = useState(false);
    const preview = gift && (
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
                <button
                    onClick={() => {
                        finish(false);
                        prepare(undefined);
                    }}
                >
                    Back
                </button>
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
    return <ChooseDrawings gift studio={studio} back={back} next={prepare} preview={preview} />;
}
