import { useMemo } from 'react';

import { computeVolume } from '../../drawing/extrusion.ts';
import { drawingGift } from '../../library/drawing-gift.ts';
import { assemble, sides } from './invention.ts';
import type { AssemblyProps, Fit } from './use-assembly.ts';
import { orientKitPart } from './workshop-kit.ts';

interface PreviewProps extends Omit<AssemblyProps, 'close'> {
    readonly id: string;
    readonly partner: string;
    readonly paired: boolean;
    readonly fit: Fit;
}

export function useAssemblyPreview(props: PreviewProps) {
    const { base, fit, id, partner, paired } = props;
    const { kit, snaps, donor } = useSnapChoices(props);
    const single = useMemo(() =>
        fit.offset.some(Boolean)
            ? assemble({ base, donor, id, ...fit, kit: kit?.kind })
            : snaps[sides.indexOf(fit.side)], [base, donor, id, fit, kit, snaps]);

    const canPair = kit?.kind === 'Wing' && (fit.side === 'Left' || fit.side === 'Right');
    const model = useMemo(() => {
        if (!canPair || !paired || typeof single === 'string') {
            return single;
        }
        const side = fit.side === 'Left' ? 'Right' : 'Left';
        const wing = orientKitPart(kit, side);
        // Attach the partner first to keep the active joint under the pointer.
        // Conjugate the rotation by reflection across the width axis.
        const [x, y, z] = fit.orientation;
        const reflect = (axis: number) => Math.abs(axis) === 1 ? -axis : axis;
        const other = assemble({
            base,
            donor: wing,
            id: partner,
            ...fit,
            side,
            kit: 'Wing',
            orientation: [-reflect(x), reflect(y), reflect(z)]
        });
        if (typeof other === 'string') {
            return 'Other wing · ' + other;
        }
        return assemble({ base: other, donor, id, ...fit, kit: 'Wing' });
    }, [canPair, paired, single, kit, fit, base, donor, id, partner]);

    const suggestion = useMemo(() => {
        if (kit?.kind === 'Lamp') {
            return;
        }
        const volume = computeVolume(donor.sketch);
        const width = volume.maxX - volume.minX + 1;
        const height = volume.maxRow - volume.minRow + 1;
        const rounded = Math.min(width, height) >= .8 * Math.max(width, height);
        const preferred: Fit['pivot'] = !kit && rounded ? 'Centre' : 'Hinge';
        if (fit.pivot === preferred && typeof model !== 'string') {
            return preferred;
        }
        const alternative = assemble({ base, donor, id, ...fit, pivot: preferred, kit: kit?.kind });
        if (typeof alternative !== 'string') {
            return preferred;
        }
        if (preferred === 'Centre' && typeof assemble({ base, donor, id, ...fit, pivot: 'Hinge' }) !== 'string') {
            return 'Hinge';
        }
    }, [base, donor, id, fit, kit, model]);
    return { canPair, suggestion, snaps, kit, model, donor };
}

function useSnapChoices({ studio, base, choice, fit, id }: PreviewProps) {
    const kit = 'kind' in choice ? choice : undefined;
    // Evaluate the same snap candidates the buttons select. Nudging the active
    // joint must not rescan the other faces on every pointer movement.
    const { divisor, pivot, orientation } = fit;
    const room = studio.room;
    const source = useMemo(() => room ? drawingGift(choice.item).objects[0] : choice.item, [room, choice]);
    const snaps = useMemo(() =>
        sides.map((side) => {
            if (kit?.kind === 'Door' && side !== 'Front') {
                return 'Doors fit the front.';
            }
            const donor = kit ? orientKitPart(kit, side) : source;
            return assemble({ base, donor, id, side, divisor, pivot, orientation, kit: kit?.kind });
        }), [base, source, divisor, id, kit, pivot, orientation]);
    const donor = useMemo(() => kit ? orientKitPart(kit, fit.side) : source, [source, kit, fit.side]);
    return { kit, snaps, donor };
}
