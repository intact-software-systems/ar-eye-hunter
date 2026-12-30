import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button } from './studio-controls.ts';

const screens = [{ width: 320, height: 480 }, { width: 480, height: 320 }];

async function chooseLargeMirroredControls(page: Page) {
    await button(page, 'Settings').click();
    await page.getByLabel('Left-handed play').check();
    await page.getByLabel('Stick size').selectOption('132');
    await page.getByLabel('Action size').selectOption('56');
    await button(page, 'Close').click();
}

async function checkTargets(page: Page) {
    const targets = await page.locator('.play :is(button, summary, select):visible').evaluateAll((elements) =>
        elements.map((element) => {
            const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
            const centre = document.elementFromPoint(left + width / 2, top + height / 2);
            const inside = left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
            const label = element.ariaLabel || element.textContent;
            return { label, left, right, top, bottom, width, height, inside, reachable: element.contains(centre) };
        })
    );
    for (const [index, target] of targets.entries()) {
        expect(target.reachable).toBe(true);
        expect(target.inside).toBe(true);
        expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
        for (const other of targets.slice(index + 1)) {
            expect(
                target.left >= other.right || other.left >= target.right ||
                    target.top >= other.bottom || other.top >= target.bottom,
                target.label + ' overlaps ' + other.label
            ).toBe(true);
        }
    }
}

function computeObstructedArea() {
    const boxes = [];
    for (const element of document.querySelectorAll('.play *')) {
        if (
            element.matches('canvas, svg, svg *, option') ||
            !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        ) {
            continue;
        }
        const style = getComputedStyle(element);
        const text = [...element.childNodes].some((node) =>
            node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
        );
        const panel = style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' ||
            style.borderTopWidth !== '0px';
        if (text || panel || element.matches('button, summary, select, input, [role="button"]')) {
            boxes.push(element.getBoundingClientRect());
        }
    }

    const edges = [...new Set(boxes.flatMap((box) => [box.left, box.right]))].sort((a, b) => a - b);
    boxes.sort((a, b) => a.top - b.top);
    let area = 0;
    for (const [index, right] of edges.slice(1).entries()) {
        const left = edges[index];
        let coveredTo = 0;
        for (const box of boxes) {
            if (box.left >= right || box.right <= left || box.bottom <= coveredTo) {
                continue;
            }
            area += (right - left) * (box.bottom - Math.max(box.top, coveredTo));
            coveredTo = box.bottom;
        }
    }
    return area;
}

for (
    const [journey, steps] of Object.entries({
        Rescue: ['Choose world', 'Rescue in a car'],
        Flight: ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Fly now'],
        Bridge: ['Choose world', 'The Broken Bridge by plane'],
        Lighthouse: ['Choose world', 'The Lost Lighthouse by boat'],
        Archipelago: ['Choose world', 'Archipelago']
    })
) {
    test(journey + ' keeps the subject clear on small screens', async ({ page, hasTouch }) => {
        test.skip(!hasTouch);
        await page.goto('/');
        for (const step of steps) {
            await button(page, step).tap();
        }
        await expect(button(page, 'Movement stick')).toBeVisible();
        if (journey === 'Rescue') {
            await checkRescueGate(page, false);
        }
        for (const screen of screens) {
            await page.setViewportSize(screen);
            const { width, height } = screen;
            await checkTargets(page);
            expect(await page.evaluate(computeObstructedArea)).toBeLessThanOrEqual(width * height / 4);
            if (journey === 'Rescue') {
                const quest = page.getByText(/Collect Stranded trout/);
                await expect(quest).toBeInViewport({ ratio: 1 });
                expect((await quest.boundingBox())!.y).toBeLessThan(24);
            }
            const region = await page.evaluate(() => {
                const centre = document.elementFromPoint(innerWidth / 2, innerHeight * .6);
                return centre?.closest('button,summary');
            });
            expect(region).toBeNull();
        }
    });
}

for (const action of ['Fly now', 'Swim now']) {
    test(action + ' keeps large mirrored controls separate from navigation', async ({ page, hasTouch }) => {
        test.skip(!hasTouch);
        await page.goto('/');
        await chooseLargeMirroredControls(page);
        for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', action]) {
            await button(page, step).tap();
        }
        await expect(button(page, 'Movement stick')).toBeVisible();
        await expect(page.getByText(/Lives here · /)).toBeVisible();
        // Check again after two home checks with the swimmer drifting in the current.
        await page.waitForTimeout(650);
        await expect(page.getByText(/Lives here · /)).toBeVisible({ timeout: 500 });
        await expect(button(page, 'Keep here')).toBeHidden();
        const key = action === 'Fly now' ? 'r' : 'a';
        await page.keyboard.down(key);
        await expect(page.getByText(/Away from home/)).toBeVisible();
        await page.keyboard.up(key);
        for (const screen of screens) {
            await page.setViewportSize(screen);
            const map = (await button(page, 'Map').boundingBox())!;
            expect(map.x).toBeGreaterThan(screen.width / 2);
            expect(map.y).toBeLessThan(24);
            await checkTargets(page);
        }
        await button(page, 'Keep here').tap();
        await expect(button(page, 'Draw another')).toBeVisible();
        for (const screen of screens) {
            await page.setViewportSize(screen);
            await checkTargets(page);
        }
    });
}

async function meetCompanion(page: Page) {
    for (
        const step of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Fly',
            'Here · Fjordfall',
            'Edit world',
            'Worlds',
            'Home'
        ]
    ) {
        await button(page, step).tap();
    }
}

async function checkRescueGate(page: Page, mirrored: boolean) {
    // Bounds of the blue crossbar at the opening chase camera, in CSS pixels.
    for (
        const { width, height, left, right, top } of [
            { width: 480, height: 320, left: 175, right: 305, top: 34 },
            { width: 844, height: 390, left: 342, right: 502, top: 41 }
        ]
    ) {
        await page.setViewportSize({ width, height });
        await checkTargets(page);
        if (!mirrored) {
            expect(await page.evaluate(computeObstructedArea)).toBeLessThanOrEqual(width * height / 4);
        }
        const goal = (await page.locator('summary').filter({ hasText: /Collect Stranded trout/ }).boundingBox())!;
        expect(goal.y + goal.height <= top || goal.x >= right || goal.x + goal.width <= left).toBe(true);
    }
}

test('Smooth dive leaves Return to shore clear of Map and My companion', async ({ page, hasTouch }) => {
    test.skip(!hasTouch);
    await page.goto('/');
    await meetCompanion(page);
    for (
        const step of [
            'Draw new',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim now',
            'Play menu',
            'Shots',
            'Smooth dive'
        ]
    ) {
        await button(page, step).tap();
    }
    for (const width of [480, 568, 740, 844]) {
        await page.setViewportSize({ width, height: width >= 740 ? 390 : 320 });
        await expect(button(page, 'Steady')).toBeVisible();
        await expect(button(page, 'My companion')).toBeVisible();
        await expect(button(page, 'Map')).toBeVisible();
        await expect(button(page, 'Return to shore')).toBeVisible();
        await checkTargets(page);
    }
});

for (const mirrored of [false, true]) {
    test(
        'the companion and objective leave the Rescue gate clear in short landscape ' +
            (mirrored ? 'with large left-handed controls' : 'with default controls'),
        async ({ page, hasTouch }) => {
            test.skip(!hasTouch);
            await page.goto('/');
            if (mirrored) {
                await chooseLargeMirroredControls(page);
            }
            await meetCompanion(page);
            await button(page, 'Choose world').tap();
            await button(page, 'Rescue in a car').tap();
            await expect(button(page, 'My companion')).toBeVisible();
            await expect(page.getByLabel('Companion guide')).toBeVisible();
            await checkRescueGate(page, mirrored);
        }
    );
}

test('the Bridge pilot can find Draw and Map and land to edit', async ({ page }) => {
    await page.setViewportSize(screens[0]);
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'The Broken Bridge by plane').click();
    await button(page, 'Map').click();
    await page.getByRole('dialog', { name: 'Exploration map' }).getByRole('button', { name: 'Back', exact: true })
        .click();
    await button(page, 'Play menu').click();
    const menu = page.getByRole('dialog', { name: 'Play menu' });
    await expect(menu.getByRole('button', { name: 'Draw', exact: true })).toBeVisible();
    await button(page, 'Close').click();
    await page.keyboard.down('w');
    await expect(button(page, 'Exit Plane')).toBeVisible();
    await page.keyboard.up('w');
    await page.keyboard.down('q');
    await page.waitForTimeout(1400);
    await page.keyboard.up('q');
    await button(page, 'Play menu').click();
    await menu.getByRole('button', { name: 'Exit Plane' }).click();
    await expect(button(page, 'Draw')).toBeVisible();
    await expect(button(page, 'Map')).toBeVisible();
    await checkTargets(page);
    await button(page, 'Edit world').click();
    await expect(button(page, 'Build')).toBeVisible();
});
