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
    'Call companion': 'Invite nearby ground companions with Follow. They return to following you when the call ends.'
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

export function WorldEffectSettings({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const [kind, choose] = useState<WorldEffect>(item.worldEffect ?? 'Rainbow trail');
    const draft = { ...item, worldEffect: kind };
    const { worldEffect, ...withoutEffect } = item;
    const busy = studio.snapshot().busy;
    const header = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        header.current?.scrollIntoView({ block: 'start' });
    }, []);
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
                        onClick={() => choose(effect)}
                    >
                        {effect}
                    </button>
                ))}
            </div>
            <p>{effectHelp[kind]}</p>
            {kind === 'Rainbow bridge'
                ? (
                    <p>
                        Face the far bank and tap Start. Up to {bridgeReach}{' '}
                        m · Stays until you tap Stop on land or leave play.
                    </p>
                )
                : (
                    <p>
                        Solo play · Tap Start nearby. The effect follows your drawing for {effectSeconds} s in a{' '}
                        {effectRadius} m radius. Stop anytime.
                    </p>
                )}
            <div className="row try-actions">
                <button disabled={busy} onClick={() => studio.tryObject(draft, 'World effect')}>
                    Try World effect
                </button>
                {worldEffect && <button disabled={busy} onClick={() => keep(withoutEffect)}>Remove ability</button>}
                <button disabled={busy} className="primary" onClick={() => keep(draft)}>Keep ability</button>
            </div>
        </>
    );
}
