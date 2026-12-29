import { expect, test } from '@playwright/test';

import { loseGraphicsContext } from './rendering-checks.ts';
import { button, drawInQuickWorld, picture, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('open the lagoon and start a sketch or continue without replacing it', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Fjordfall' })).toBeVisible();
    await expect(button(page, 'Create Start drawing')).toBeVisible();
    await expect(button(page, 'Play Choose world or adventure')).toBeVisible({ timeout: 1800 });
    await expect(button(page, 'Start drawing')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Choose world')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Play together')).toBeVisible();
    await expect(button(page, 'My library')).toBeVisible();
    await expect(button(page, 'Settings')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Fjordfall lagoon' })).toHaveJSProperty('complete', true);
    await picture(page, 'home');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Continue')).toBeVisible();
    await expect(button(page, 'Create Draw new')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Continue')).toBeVisible();
    await picture(page, 'returning');
    await expect(button(page, 'Open Fjordfall')).toHaveCount(0);
    await button(page, 'Continue').click();
    await button(page, 'More tools').click();
    await expect(button(page, 'Clear')).toBeVisible();
    await page.reload();
    await button(page, 'More tools').click();
    await expect(button(page, 'Clear')).toBeVisible();
});

test('recognise and resume a pending placement offline in one tap', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Worlds', 'Home']) {
        await button(page, name).click();
    }
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    const resume = button(page, 'Continue');
    await expect(resume).toBeInViewport({ ratio: 1 });
    await picture(page, 'resume-placement');
    const cue = resume.getByText('Choose spot', { exact: true });
    await expect(resume).toHaveAccessibleDescription('Choose spot · Fjordfall · Creation 1');
    await expect(button(page, 'Open Fjordfall')).toHaveCount(0);
    await expect(cue).toBeVisible();
    const labelColour = await resume.evaluate((element) => getComputedStyle(element).color);
    await expect(cue).toHaveCSS('color', labelColour, { timeout: 2000 });
    await expect(resume.locator('svg path[fill="#f56726"]')).toBeInViewport({ ratio: 1 });
    await resume.click();
    await expect(page.getByText('Place Creation 1')).toBeVisible();
    await button(page, 'Place here').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].sketch.grid).toContain(3);
});

test('Home identifies the placed resident and resumes a move without placing a copy', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Move again')).toBeEnabled();
    const original = (await worldFile(page)).world;
    await button(page, 'Home').click();
    const resume = button(page, 'Continue');
    await expect(resume).toBeVisible();
    await picture(page, 'arrival');
    await expect.soft(button(page, 'Open Fjordfall')).toHaveCount(0, { timeout: 1000 });
    await resume.click();
    for (const name of ['Move again', 'Air', 'Home screen']) {
        await button(page, name).click();
    }
    await expect(resume).toBeVisible();
    await picture(page, 'move');
    await expect(resume).toHaveAccessibleDescription('Move preview · Fjordfall · Creation 1');
    await expect(button(page, 'Open Fjordfall')).toHaveCount(0);
    await resume.click();
    await button(page, 'Move here').click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const { id, sketch } = original.objects[0];
    expect((await worldFile(page)).world.objects).toMatchObject([{ id, sketch, height: 4 }]);
});

test('explore a demo without writing a project', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Explore lagoon').click();
    await expect(button(page, 'Back home')).toBeVisible();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Back home').click();
    await page.reload();
    await expect(button(page, 'Start drawing')).toBeVisible();
    await expect(button(page, 'Continue')).toHaveCount(0);
});

test('choose an island world before creating and see the project on Home', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await expect(button(page, 'Draw mine')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Open Archipelago')).toHaveCount(0);
    const resume = button(page, 'Continue');
    await expect.soft(resume.getByText('Archipelago', { exact: true })).toBeInViewport({ ratio: 1, timeout: 1400 });
    const frame = (await resume.boundingBox())!;
    const preview = resume.getByRole('img', { name: 'Archipelago landscape' });
    await expect(preview).toBeInViewport({ ratio: 1 });
    const bounds = (await preview.boundingBox())!;
    expect.soft(bounds.x).toBeGreaterThanOrEqual(frame.x);
    expect.soft(bounds.y).toBeGreaterThanOrEqual(frame.y);
    expect.soft(bounds.x + bounds.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect.soft(bounds.y + bounds.height).toBeLessThanOrEqual(frame.y + frame.height);
    await resume.click();
    await expect(button(page, 'Worlds')).toContainText('Archipelago');
});

test('opens the library, multiplayer form and settings without requiring a login', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My library').click();
    await expect(page.getByText('Versions stay in this browser.', { exact: false })).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Play together').click();
    await button(page, 'Join').click();
    await expect(page.getByLabel('Room code')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await openEditorSettings(page);
    await expect(page.getByLabel('Graphics quality')).toHaveValue('Low');
});

test('lagoon shortcuts remain usable with motion disabled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const fish = button(page, 'Meet the trout');
    await expect(fish).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Explore the islands')).toBeInViewport({ ratio: 1 });
    await expect(fish.locator('svg')).toHaveCSS('animation-name', 'none');
    await fish.click();
    await expect(button(page, 'Edit fish')).toHaveCount(0);
    await button(page, 'Back home').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(fish.locator('svg')).not.toHaveCSS('animation-name', 'none');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await expect(fish.locator('svg')).toHaveCSS('animation-name', 'none');
    await button(page, 'Explore the islands').click();
    await expect(button(page, 'Archipelago')).toBeVisible();
});

test('a short landscape screen keeps actions reachable with keyboard and high contrast', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/');
    await expect(button(page, 'Explore lagoon')).toBeInViewport({ ratio: 1 });
    const choice = button(page, 'Choose world');
    await choice.focus();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Archipelago')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(choice).toBeFocused();
});

test('graphics loss in the demo still lets a player leave and resume drawing', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Explore lagoon').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await page.locator('canvas').evaluate(loseGraphicsContext);
    await expect(page.getByText(/Graphics paused/)).toBeVisible();
    await button(page, 'Back home').click();
    await button(page, 'Start drawing').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
});

test('distinguish two projects made from the same landscape', async ({ page }) => {
    await page.goto('/');
    for (let count = 0; count < 2; count++) {
        await button(page, 'Choose world').click();
        await drawInQuickWorld(page, 'Archipelago');
        await button(page, 'Worlds').click();
        await button(page, 'Home').click();
    }
    await expect(button(page, 'Continue')).toContainText('Archipelago 2');
    await button(page, 'Open Archipelago').click();
    await expect(button(page, 'Worlds')).toContainText('Archipelago');
    await expect(button(page, 'Worlds')).not.toContainText('2');
});

test('compare illustrated landscapes before starting and recognise a saved world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    const dialog = page.getByRole('dialog');
    const pictures = dialog.getByRole('img');
    await expect(pictures).toHaveCount(7);
    const images = await pictures.evaluateAll((nodes) =>
        nodes.map((node) => node instanceof HTMLCanvasElement ? node.toDataURL() : '')
    );
    expect(new Set(images).size).toBe(7);
    await picture(page, 'landscapes');
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    const saved = button(page, 'Archipelago · 0 objects');
    await expect(saved.getByRole('img')).toBeVisible();
    await saved.click();
    await expect(button(page, 'Draw mine')).toBeVisible();
});

test('design a new world in a live preview and keep the previous world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Grasslands');
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'Back to worlds').click();
    await expect(button(page, 'Grasslands · 0 objects')).toBeVisible();
    await button(page, 'Design your world').click();
    const landscape = page.getByLabel('Landscape type');
    await expect(landscape.getByRole('option')).toHaveCount(7);
    await landscape.selectOption('Archipelago');
    await page.getByLabel('World size').selectOption('512');
    await button(page, 'Details').click();
    const seed = page.getByLabel('World seed');
    const original = await seed.inputValue();
    await button(page, 'Randomize seed').click();
    await expect(seed).not.toHaveValue(original);
    await seed.fill('2147483648');
    await expect(button(page, 'Create world')).toBeDisabled();
    await seed.fill('42');
    const survey = page.getByRole('region', { name: 'Landscape preview' });
    await expect(survey).toHaveAttribute('aria-busy', 'false', { timeout: 12000 });
    await picture(page, 'design-islands');
    await page.getByLabel('Climate').selectOption('Polar');
    await page.getByLabel('Weather').selectOption('Snow');
    await page.getByLabel('Time of day').selectOption('Night');
    await page.getByLabel('Mountains', { exact: true }).press('End');
    await page.getByLabel('Vegetation', { exact: true }).press('Home');
    await page.getByLabel('Islands', { exact: true }).press('End');
    const preview = page.getByLabel('World preview', { exact: true });
    await button(page, 'Rotate right').click();
    await button(page, 'Zoom in').click();
    await expect(preview).toBeInViewport();
    await expect(button(page, 'Create world')).toBeInViewport();
    await expect(survey).toHaveAttribute('aria-busy', 'false', { timeout: 12000 });
    await picture(page, 'world-design');
    await button(page, 'Create world').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.terrain).toMatchObject({
        landscape: 'Archipelago',
        size: 512,
        seed: 42,
        night: true,
        weather: 'Snow',
        generation: { climate: 'Polar', mountains: 100, vegetation: 0, islands: 100 }
    });
    await button(page, 'Home').click();
    await button(page, 'Open Grasslands').click();
    expect((await worldFile(page)).world.terrain?.landscape).toBe('Grasslands');
});

test('compare the quick choices without losing a design or showing selection handles', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'Details').click();
    await page.getByLabel('World seed').fill('423');
    const preview = page.getByLabel('World preview', { exact: true });
    await page.getByLabel('Landscape type').selectOption('Blank world');
    await button(page, 'Zoom in').click();
    await expect(page.getByRole('region', { name: 'Landscape preview' })).toHaveAttribute('aria-busy', 'false', {
        timeout: 12000
    });
    const pixels = await preview.screenshot();
    const selected = await page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const rgba = context.getImageData(0, 0, image.width, image.height).data;
        let count = 0;
        for (let i = 0; i < rgba.length; i += 4) {
            if (rgba[i + 1] > rgba[i] + 48 && rgba[i + 2] > rgba[i] + 38 && rgba[i + 1] > rgba[i + 2] + 12) {
                count++;
            }
        }
        return count;
    }, pixels.toString('base64'));
    expect(selected).toBe(0);
    await page.getByLabel('Weather').selectOption('Rain');
    await expect(page.getByRole('img', { name: 'Rain preview' })).toBeVisible({ timeout: 1000 });
    await button(page, 'Back to worlds').click();
    await button(page, 'Design your world').click();
    await expect(page.getByLabel('World seed')).toHaveValue('423', { timeout: 1200 });
    await button(page, 'Close').click();
    await expect(button(page, 'Start drawing')).toBeVisible();
});

test('switch landscapes without overwriting custom settings on a small screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'Details').click();
    const seed = page.getByLabel('World seed');
    await seed.fill('2147483647');
    await expect(seed.evaluate((input) => input.scrollWidth <= input.clientWidth)).resolves.toBe(true);
    await page.getByLabel('Climate').selectOption('Dry');
    await page.getByLabel('Vegetation', { exact: true }).press('End');
    const type = page.getByLabel('Landscape type');
    await type.selectOption('Snowlands');
    await type.selectOption('Blank world');
    await type.selectOption('Grasslands');
    await expect(page.getByLabel('Climate')).toHaveValue('Dry', { timeout: 1000 });
    await expect(page.getByLabel('Vegetation', { exact: true })).toHaveValue('100', { timeout: 1000 });
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Create world')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Zoom in')).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel('World preview', { exact: true })).toBeInViewport({ ratio: .98 });
    await expect(page.getByRole('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth)).resolves.toBe(true);
});

test('preview daylight without changing the starting time, then edit the cycle in Build', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'Details').click();
    const cycle = page.getByRole('combobox', { name: 'Day cycle', exact: true });
    await expect(cycle).toHaveValue('0');
    await cycle.selectOption('2');
    const light = page.getByLabel('Preview light');
    const survey = page.getByRole('region', { name: 'Landscape preview' });
    await expect(survey).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
    const preview = page.getByLabel('World preview', { exact: true });
    async function redLevel() {
        const png = await preview.screenshot();
        return page.evaluate(async (bytes) => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + bytes;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 32;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0, 32, 32);
            const pixels = context.getImageData(0, 0, 32, 32).data;
            let total = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                total += pixels[i];
            }
            return total / 1024;
        }, png.toString('base64'));
    }
    await light.selectOption('Sunset');
    await expect.poll(redLevel).toBeGreaterThan(75);
    await picture(page, 'cycle-sunset');
    await light.selectOption('Midnight');
    await expect.poll(redLevel).toBeLessThan(50);
    await picture(page, 'cycle-midnight');
    for (const field of [cycle, light]) {
        expect.soft((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByLabel('Time of day')).toHaveValue('Day');
    await button(page, 'Create world').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
    expect((await worldFile(page)).world.terrain).toMatchObject({ night: false, dayCycleMinutes: 2 });
    await button(page, 'Close').click();
    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await button(page, 'Details').click();
    await expect(cycle).toHaveValue('2');
    expect.soft((await cycle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await cycle.selectOption('0');
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.terrain).not.toHaveProperty('dayCycleMinutes');
});

test('create directly, keep the drawing through a demo and start a separate project', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    const tools = page.getByRole('navigation', { name: 'Fjordfall tools' });
    await expect(tools).toBeVisible();
    const row = await tools.getByRole('button').evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().top)
    );
    expect.soft(new Set(row).size).toBe(1);
    await expect(button(page, 'Continue')).toHaveCount(0);
    await expect(page.getByText('Create', { exact: true })).toBeVisible();
    await button(page, 'Start drawing').click();
    const canvas = page.getByLabel('Drawing canvas', { exact: true });
    await expect(canvas).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Continue')).toHaveCount(0);

    await button(page, 'Start drawing').click();
    await canvas.click();
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    expect(original.sketch.grid.filter(Boolean)).toHaveLength(1);
    await button(page, 'Home').click();
    await page.reload();
    await button(page, 'Explore lagoon').click();
    await button(page, 'Back home').click();
    await button(page, 'Continue').click();
    expect((await worldFile(page)).world.sketch).toEqual(original.sketch);
    await button(page, 'Home').click();

    await button(page, 'New world').click();
    await expect(canvas).toBeVisible();
    const blank = (await worldFile(page)).world;
    expect(blank.id).not.toBe(original.id);
    expect(blank.sketch.grid.filter(Boolean)).toHaveLength(0);
    await button(page, 'Home').click();
    await page.reload();
    await button(page, 'Continue').click();
    expect((await worldFile(page)).world.id).toBe(blank.id);
    await button(page, 'Home').click();

    const portrait = button(page, 'Open ' + original.name);
    await expect(portrait).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Continue')).toContainText(blank.name);
    await picture(page, 'recent');
    const fish = await button(page, 'Meet the trout').boundingBox();
    const recent = await page.getByRole('region', { name: 'Recent projects' }).boundingBox();
    expect(fish!.y + fish!.height).toBeLessThanOrEqual(recent!.y);
    await portrait.click();
    expect((await worldFile(page)).world.sketch).toEqual(original.sketch);
});

test('Play opens the world catalogue directly', async ({ page }) => {
    await page.goto('/');
    await page.getByText('Play', { exact: true }).click();
    await expect(button(page, 'Archipelago')).toBeVisible();
    await expect(button(page, 'Adventures')).toBeVisible();
});

test('three recent projects fit beside lagoon shortcuts in both orientations', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    for (
        const name of [
            'New world',
            'Home screen',
            'New world',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Shape',
            'Home screen'
        ]
    ) {
        await button(page, name).click();
    }
    const projects = page.getByRole('region', { name: 'Recent projects' }).getByRole('button');
    await expect(projects).toHaveCount(3);
    for (const [width, height] of [[568, 320], [844, 390], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height });
        for (const percent of [100, 125]) {
            await page.evaluate((size) => document.documentElement.style.fontSize = size + '%', percent);
            await picture(page, 'recent-' + width + '-' + percent);
            const blocked = await page.getByRole('button').evaluateAll((buttons) => {
                const boxes = buttons.map((button) => button.getBoundingClientRect());
                return boxes.flatMap((box, index) => {
                    const overlaps = boxes.some((other) =>
                        other !== box && box.left < other.right && box.right > other.left &&
                        box.top < other.bottom && box.bottom > other.top
                    );
                    const clipped = box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
                    return overlaps || clipped || box.width < 44 || box.height < 44
                        ? [buttons[index].getAttribute('aria-label') ?? buttons[index].textContent]
                        : [];
                });
            });
            expect.soft(blocked, width + 'px at ' + percent + '%').toEqual([]);
        }
    }

    const first = projects.first();
    const box = await first.boundingBox();
    const position = { x: box!.width / 2, y: box!.height - 6 };
    if (hasTouch) {
        await first.tap({ position });
    }
    else {
        await first.click({ position });
    }
    await expect(button(page, 'Worlds')).toContainText('Blank world 2');
});

test('empty library leads straight to Draw and settings link to offline scenery', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Settings').click();
    const pack = button(page, 'Offline');
    await expect(pack).toBeInViewport({ ratio: 1, timeout: 1500 });
    await pack.click();
    await expect(button(page, 'Download Alpine Flowers')).toBeInViewport({ ratio: 1 });
    await button(page, 'Workspace layout').click();
    await expect(page.getByText(/Simple.*Advanced.*shortcuts/)).toBeVisible();
    await button(page, 'Cancel layout').click();
    await button(page, 'Close').click();
    await button(page, 'My library').click();
    const draw = page.getByRole('dialog').getByRole('button', { name: 'Draw', exact: true });
    await expect(draw).toBeInViewport({ ratio: 1, timeout: 1800 });
    await draw.click();
    await expect(button(page, 'Draw mine')).toBeVisible();
});

test('Draw new keeps the current world and offers the unfinished drawing on return', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    const original = (await worldFile(page)).world;
    await button(page, 'Home').click();
    await button(page, 'Draw new').click();
    const blank = (await worldFile(page)).world;
    expect(blank.id).toEqual(original.id);
    expect(blank.sketch.grid.some(Boolean)).toBe(false);
    await button(page, 'Close').click();
    await button(page, 'Resume drawing').click();
    await button(page, 'Resume 1').click();
    expect((await worldFile(page)).world).toEqual(original);
    await button(page, 'Home').click();
    await button(page, 'New world').click();
    expect((await worldFile(page)).world.id).not.toEqual(original.id);
});

test('a fresh visit leaves steering while Continue resumes it', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'Continue').click();
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Home screen').click();
    const visit = button(page, 'Open Fjordfall');
    await expect.soft(visit).toHaveAccessibleDescription('Play from start', { timeout: 1500 });
    await visit.click();
    await expect(button(page, 'Become fish')).toBeVisible();
    await expect(button(page, 'Dive')).toBeHidden();
});

test('a folded workshop and an empty Build resume through Continue alone', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Home screen']) {
        await button(page, name).click();
    }
    const resume = button(page, 'Continue');
    const project = button(page, 'Open Fjordfall');
    await expect(resume).toBeVisible();
    await expect.soft(project).toHaveCount(0, { timeout: 1000 });
    await resume.click();
    await expect(button(page, 'Shape')).toHaveAttribute('aria-expanded', 'false');
    await button(page, 'Build').click();
    await button(page, 'Home screen').click();
    await expect(resume).toContainText('Build');
    await expect.soft(project).toHaveCount(0, { timeout: 1000 });
    await resume.click();
    await expect(button(page, 'Build')).toHaveAttribute('aria-pressed', 'true');
});
