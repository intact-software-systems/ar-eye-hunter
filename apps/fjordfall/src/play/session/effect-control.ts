import type { WorldEffectControl } from '../../abilities/world-effect.ts';
import { nearestVisible } from '../nearest-interaction.ts';
import type { Participant } from '../participant.ts';
import type { SwimmerView } from '../swimming/swimmer-view.ts';
import type { SimulationState } from './simulation-state.ts';

export function effectControl(session: SimulationState, view?: SwimmerView | 'Fly'): WorldEffectControl | undefined {
    const player = session.players.get('solo');
    if (!player || session.access || session.game || player.spectating) {
        return;
    }
    if (session.crossing.bridge) {
        return session.crossing.control(player, session.space(player));
    }
    const source = session.effects.source ?? session.previewId ?? (view === 'Fly'
        ? undefined
        : view?.id ?? player.driver?.item.id ?? player.held?.item.id ?? nearbyEffect(session, player));
    const body = source ? session.byId.get(source) : undefined;
    const timed = session.effects.control(body, session.tick);
    if (
        timed || view || player.driver || session.challenge ||
        !session.objects.some((object) => object.item.worldEffect === 'Rainbow bridge')
    ) {
        return timed;
    }
    return session.crossing.control(player, session.space(player), body);
}

function nearbyEffect(session: SimulationState, player: Participant) {
    if (!session.objects.some((body) => body.item.worldEffect)) {
        return;
    }
    return nearestVisible({
        player: player.eyes,
        view: player,
        space: session.space(),
        eligible: (body) => !!body.item.worldEffect
    })?.item.id;
}

interface EffectChange {
    readonly source: string;
    readonly start: boolean;
    readonly view?: SwimmerView | 'Fly';
}

export function changeEffect(session: SimulationState, { source, start, view }: EffectChange) {
    const control = effectControl(session, view);
    if (!control || control.source !== source || control.active === start) {
        return;
    }
    if (control.kind === 'Rainbow bridge') {
        session.crossing.change(control);
    }
    else if (start) {
        session.effects.start(control, session.tick);
    }
    else {
        session.effects.stop();
    }
}
