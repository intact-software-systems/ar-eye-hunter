import {
    useCallback,
    useEffect,
    useRef,
    useState
} from 'react';

import type { Studio } from '../../world/studio.ts';
import {
    parkedSwim,
    resumeSwim,
    type ParkedSwim
} from '../parked-swim.ts';
import type { SwimRecipe } from '../prepare-island.ts';
import type { DraftProps, SessionProps } from './swim-workshop.tsx';

const firstSwim: SwimRecipe = {
    kind: 'Swim',
    speed: 2,
    personality: 'Curious',
    nearby: false,
    radius: 6
};

function useWaterSpot({ draftKey, studio }: DraftProps) {
    const [loading, setLoading] = useState(true);
    const editing = !!studio.snapshot().editing;
    const [parked, park] = useState<ParkedSwim>();
    useEffect(() => {
        if (editing || studio.room) {
            return;
        }
        let active = true;
        void parkedSwim(draftKey, { read: studio.snapshot() }).then((saved) => {
            if (!active || !saved) {
                return;
            }
            park(saved);
        }).catch(() => {
            if (active) {
                studio.message('Could not restore the swim spot. Choose water again.');
            }
        }).finally(() => {
            if (active) {
                setLoading(false);
            }
        });
        return () => {
            active = false;
        };
    }, [draftKey, editing, studio]);
    async function clearParked() {
        if (!parked) {
            return;
        }
        try {
            await parkedSwim(draftKey, null);
            park(undefined);
        }
        catch {
            studio.message('Could not clear the saved swim spot. It may return after reload.');
        }
    }

    const save = useCallback((saved: ParkedSwim) => {
        park(saved);
        void parkedSwim(draftKey, saved).catch(() => {
            studio.message('Swim spot stays here only. Check device storage before leaving.');
        });
    }, [studio, draftKey]);
    return { loading, parked, clearParked, save };
}
export function useWorkshopDialog(props: DraftProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const { studio } = props;
    const { loading, parked, clearParked, save } = useWaterSpot(props);
    const [visit, start] = useState<Pick<SessionProps, 'resume' | 'designAtReturn' | 'fromPaper'>>();
    const paper = useRef(false);
    const editing = !!studio.snapshot().editing;
    const [recipe, change] = useState<SwimRecipe>(firstSwim);
    async function closeWorkshop() {
        if (parked) {
            await clearParked();
        }
        dialog.current?.close();
    }
    function show() {
        const resume = parked && resumeSwim(studio.snapshot(), props.item, parked);
        if (parked) {
            if (!resume) {
                studio.message('The saved lake changed. Choose water again.');
            }
            change(parked.recipe);
        }
        if (!editing) {
            props.audio.cue('Release');
        }
        start({ resume, fromPaper: paper.current, designAtReturn: parked?.design ?? undefined });
        dialog.current?.showModal();
    }
    useEffect(() => {
        if (!loading && studio.animateFromPaper === props.item.id && dialog.current) {
            studio.animateFromPaper = undefined;
            paper.current = true;
            show();
        }
    }, [loading, studio, props.item.id]);

    function shape() {
        paper.current = false;
        dialog.current?.close();
    }
    function reset() {
        if (dialog.current?.open) {
            return;
        }
        if (paper.current && studio.snapshot().mode === 'Create') {
            studio.mode('Draw');
        }
        paper.current = false;
        start(undefined);
    }
    const session = visit && { ...visit, dialog, recipe, change, clearParked, close: closeWorkshop, shape, park: save };
    return { session, dialog, show, editing, loading, parked, reset, closeWorkshop };
}
export function cancel(event: React.SyntheticEvent<HTMLDialogElement>, studio: Studio, close: () => void) {
    const previous = event.currentTarget.querySelector<HTMLButtonElement>(
        '[data-creation-back="step"]'
    );
    if (studio.savingPlacement) {
        event.preventDefault();
    }
    else if (previous) {
        event.preventDefault();
        previous.click();
    }
    else {
        event.preventDefault();
        close();
    }
}
