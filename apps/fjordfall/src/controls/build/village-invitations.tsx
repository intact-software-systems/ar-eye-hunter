import { packBasket, spreadBlanket } from '../../games/picnic.ts';
import {
    addTrail,
    wheelAction,
    workshopWheel
} from '../../games/village/village-invitations.ts';
import { useResidentChoice } from '../../terrain/resident-choice.tsx';
import type { FjordWorld } from '../../world/fjord-world.ts';

interface InvitationProps {
    readonly world: FjordWorld;
    readonly keep: (next: FjordWorld, hint?: string) => void;
    readonly ready: boolean;
}

export function VillageInvitations({ world, keep, ready }: InvitationProps) {
    const residents = useResidentChoice();
    if (!residents.visible) {
        return (
            <button disabled={residents.busy} onClick={() => residents.setWorld(world.id, true)}>Show residents</button>
        );
    }
    const action = wheelAction(world);
    const trail = world.objects.some((item) => item.id === 'cliff-star') &&
        world.objects.some((item) => item.id === 'tide-garden');
    return (
        <>
            <Picnic world={world} keep={keep} ready={ready} />
            {!trail && (
                <button
                    onClick={() =>
                        keep(
                            addTrail(world),
                            'Look east of the market for a glint. Dive east of the crossing for a garden.'
                        )}
                >
                    Add glint and garden
                </button>
            )}
            {action && (
                <button
                    onClick={() =>
                        keep(
                            workshopWheel(world, action),
                            'Resume play to inspect the wheel near the workshop. Try the motor in Village.'
                        )}
                >
                    {action === 'Set out'
                        ? 'Set out workshop wheel'
                        : action === 'Fit motor'
                        ? 'Fit wheel motor'
                        : 'Reset wheel motor'}
                </button>
            )}
            <button disabled={residents.busy} onClick={() => residents.setWorld(world.id, false)}>Quiet village</button>
        </>
    );
}

function Picnic({ world, keep, ready }: InvitationProps) {
    if (world.objects.some((item) => item.id === 'picnic-blanket')) {
        return null;
    }
    if (ready) {
        return <button onClick={() => keep(spreadBlanket(world))}>Keep the picnic at the market</button>;
    }
    if (world.objects.some((item) => item.id === 'picnic-basket')) {
        return (
            <p>
                Carry the basket by the workshop or lift it with a machine. Set it down within two metres of the market,
                then open Village.
            </p>
        );
    }
    return (
        <button
            onClick={() =>
                keep(
                    packBasket(world),
                    'Pick up the basket near the stream. Bring it to the market and reopen Village.'
                )}
        >
            Pack a picnic basket
        </button>
    );
}
