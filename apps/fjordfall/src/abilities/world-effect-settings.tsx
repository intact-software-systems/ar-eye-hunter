import { Sparkles, X } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { bridgeReach } from '../play/effects/rainbow-bridge.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import {
    bridgeDrawingRange,
    effectRadius,
    effectSeconds,
    worldEffects,
    type WorldEffect
} from './world-effect.ts';

const effectHelp: Record<WorldEffect, string> = {
    'Rainbow bridge': 'Walk across a gap. Stand on a bank within ' + bridgeDrawingRange + ' m of this drawing.',
    'Rainbow trail': 'Leave a ribbon of colour. It cannot carry you across water.',
    Rain: 'Make a small shower around your drawing.',
    Warmth: 'Cast amber light around your drawing.',
    'Open flowers': 'Open a ring of flowers nearby.',
    Stars: 'Bring out stars around your drawing.',
    'Call companion': 'Call ground companions with Follow. They return to you after the call.'
};

export function WorldEffectChoice({ studio, item, open }: RuleFocus & { readonly open: () => void; }) {
    if (studio.room) {
        return null;
    }
    if (studio.snapshot().world.game) {
        return <p>World effects are unavailable during games.</p>;
    }
    return (
        <button aria-label="World effect" aria-pressed={!!item.worldEffect} onClick={open}>
            <Sparkles /> World effect {item.worldEffect && ' · ' + item.worldEffect}
        </button>
    );
}

interface EffectChoice {
    readonly effect: WorldEffect;
    readonly showInstructions: boolean;
}

function useWorldEffectScroll(choice: EffectChoice | undefined) {
    const header = useRef<HTMLDivElement>(null);
    const instructions = useRef<HTMLParagraphElement>(null);
    const actions = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (!choice) {
            header.current?.scrollIntoView({ block: 'start' });
        }
        else if (choice.showInstructions && instructions.current && actions.current) {
            instructions.current.style.scrollMarginBottom = actions.current.offsetHeight + 'px';
            instructions.current.scrollIntoView({ block: 'nearest' });
        }
    }, [choice]);
    return { header, instructions, actions };
}

export function WorldEffectSettings({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const [choice, choose] = useState<EffectChoice>();
    const kind = choice?.effect ?? item.worldEffect ?? 'Rainbow trail';
    const draft = { ...item, worldEffect: kind };
    const { worldEffect, ...withoutEffect } = item;
    const busy = studio.snapshot().busy;
    const { header, instructions, actions } = useWorldEffectScroll(choice);
    function keep(model: RuleFocus['item']) {
        if (studio.selection === item && studio.update(model)) {
            close();
        }
    }
    return (
        <>
            <div className="row" ref={header}>
                <Sparkles />
                <h2>World effect</h2>
                <button autoFocus onClick={close} aria-label="Close settings">
                    <X />
                </button>
            </div>
            <div className="world-effects">
                {worldEffects.map((effect) => (
                    <button
                        key={effect}
                        aria-pressed={effect === kind}
                        onClick={(event) => choose({ effect, showInstructions: event.detail > 0 })}
                    >
                        {effect}
                    </button>
                ))}
            </div>
            <p>{effectHelp[kind]}</p>
            {kind === 'Rainbow bridge'
                ? (
                    <p ref={instructions}>
                        Face the far bank and tap Start. Up to {bridgeReach}{' '}
                        m · Stays until you tap Stop on land or leave play.
                    </p>
                )
                : (
                    <p ref={instructions}>
                        Solo play · Tap Start nearby. The effect follows your drawing for {effectSeconds} s in a{' '}
                        {effectRadius} m radius. Stop anytime.
                    </p>
                )}
            <div className="row try-actions" ref={actions}>
                <button disabled={busy} onClick={() => studio.tryObject(draft, 'World effect')}>
                    Try World effect
                </button>
                {worldEffect && <button disabled={busy} onClick={() => keep(withoutEffect)}>Remove ability</button>}
                <button disabled={busy} className="primary" onClick={() => keep(draft)}>Keep ability</button>
            </div>
        </>
    );
}
