import { expect, it } from 'vitest';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
it('ignores hitches and only promotes after sustained frame headroom', () => {
    const graphics = new GraphicsQuality();
    expect(graphics.level).toBe(1);
    for (let i = 0; i < 400; i++) {
        graphics.frame(i % 5 === 0 ? 0.05 : 0.022);
    }
    expect(graphics.level).toBe(1);
    for (let i = 0; i < 60; i++) {
        graphics.frame(.05);
    }
    expect(graphics.level).toBe(0);
    for (let i = 0; i < 120; i++) {
        graphics.frame(.016);
    }
    expect(graphics.level).toBe(0);
    for (let i = 0; i < 360; i++) {
        graphics.frame(.016);
    }
    expect(graphics.level).toBe(1);
});
it('holds manual settings, caps auto under power constraints and falls back after loss', () => {
    const graphics = new GraphicsQuality();
    graphics.limited = true;
    for (let i = 0; i < 1200; i++) {
        graphics.frame(.016);
    }
    expect(graphics.level).toBe(0);
    graphics.choose('Ultra');
    for (let i = 0; i < 300; i++) {
        graphics.frame(.06);
    }
    expect(graphics.level).toBe(3);
    graphics.choose('Automatic');
    expect(graphics.level).toBe(0);
    graphics.limited = false;
    graphics.recover();
    expect(graphics.level).toBe(0);
});
it('steps down when pictures take about a second or longer, also with short frames between them', () => {
    for (const seconds of [.9, 2.3]) {
        const graphics = new GraphicsQuality();
        for (let i = 0; i < 3; i++) {
            graphics.frame(seconds);
            graphics.frame(.017);
        }
        expect(graphics.level).toBe(0);
    }
});
it('keeps its level when the page was hidden, also twice within a second', () => {
    const graphics = new GraphicsQuality();
    for (let i = 0; i < 2; i++) {
        graphics.frame(30);
        for (let j = 0; j < 40; j++) {
            graphics.frame(.016);
        }
    }
    expect(graphics.level).toBe(1);
});
it('keeps its level at uneven frames that come fast enough on average', () => {
    const graphics = new GraphicsQuality();
    for (let i = 0; i < 120; i++) {
        graphics.frame(.05);
        graphics.frame(.017);
        graphics.frame(.017);
    }
    expect(graphics.level).toBe(1);
});
