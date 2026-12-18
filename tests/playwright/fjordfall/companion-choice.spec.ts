import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';

async function meet(page: Page, name?: string) {
    await page.goto('/#studio');
    await drawTrout(page, name);
    await button(page, 'Fjordfall · 0 objects').click();
    await button(page, 'Meet companion').click();
    await button(page, 'My companion').click();
    await expect(button(page, 'Forget companion')).toBeEnabled();
}

async function drawTrout(page: Page, name?: string) {
    for (const action of ['Try the trout', 'Make 3D', 'Bring to life', 'Companion']) {
        await button(page, action).click();
    }
    if (name) {
        await page.getByLabel('Companion name').fill(name);
    }
}

async function prepareSecondFriend(page: Page) {
    for (const name of ['Close', 'Edit world', 'Worlds', 'New world']) {
        await button(page, name).click();
    }
    await drawTrout(page, 'Pebble');
    await page.getByRole('button', { name: /^Save .*Fjordfall · 0 objects$/ }).click();
}

test('explain what a friend keeps and leave the first one active after cancelling', async ({ page }) => {
    await meet(page, 'Pebble');
    await prepareSecondFriend(page);
    const action = button(page, 'Meet companion');
    const consequence = 'Your other friend keeps their home, tricks and personality.';
    await expect(action).toHaveAccessibleDescription(consequence);
    for (const [width, height] of [[568, 320], [320, 568], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(action).toBeInViewport({ ratio: 1 });
        await picture(page, 'another-friend-' + width);
        await expect(page.getByText(consequence)).toBeInViewport({ ratio: 1 });
    }
    await button(page, 'Cancel').click();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu).toContainText('Visiting');
    await expect(menu).toContainText('Pebble');
    await button(page, 'My friends').click();
    await expect(menu.getByText('Pebble', { exact: true })).toHaveCount(1);
    await button(page, 'Make another friend').click();
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
});

async function switchFriends(page: Page, personality: 'Playful' | 'Shy') {
    await button(page, 'My friends').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu.getByText('Pebble', { exact: true })).toHaveCount(2);
    await expect(menu.getByText('Current companion')).toBeVisible();
    const card = menu.locator('section').filter({ hasText: personality });
    await picture(page, 'choose-' + personality);
    await card.getByRole('button', { name: 'Come along' }).click();
    await expect(button(page, 'Personality')).toContainText(personality);
}

async function teachFirstPebble(page: Page) {
    await meet(page, 'Pebble');
    for (const name of ['Fly', 'Personality', 'Playful', 'Pet', 'Back', 'Home', 'Round', 'Save home', 'Tricks']) {
        await button(page, name).click();
    }
    await page.getByLabel('Trick name').fill('Splash');
    for (const name of ['Hop', 'Spin', 'Teach trick']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Show Splash')).toBeEnabled();
    await button(page, 'Back').click();
}

async function openFriendsOffline(page: Page) {
    await teachFirstPebble(page);
    await prepareSecondFriend(page);
    await failDatabaseOpen(page, 'fjordfall-companions', 'once');
    await button(page, 'Meet companion').click();
    await button(page, 'My companion').click();
    const warning = page.getByRole('alert').filter({ hasText: 'This choice lasts for this session only.' });
    await expect(warning).toBeVisible();
    await picture(page, 'retry-new-friend');
    await button(page, 'Retry saving').click();
    await expect(warning).toBeHidden();
    for (const name of ['Personality', 'Shy', 'Back']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Personality')).toContainText('Shy');
    await expect(button(page, 'Forget companion')).toBeEnabled();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
}

test('switch between two Pebbles offline and forget only the active friend', async ({ page }) => {
    await openFriendsOffline(page);
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await switchFriends(page, 'Playful');
    await expect(menu).toContainText('Visiting');
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Personality').click();
    await expect(menu).toContainText('Favourite · Pet');
    await button(page, 'Back').click();
    await button(page, 'Tricks').click();
    await expect(button(page, 'Show Splash')).toBeEnabled();
    await button(page, 'Back').click();
    await switchFriends(page, 'Shy');
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Tricks').click();
    await expect(page.getByLabel('Trick name')).toBeVisible();
    await expect(button(page, 'Show Splash')).toHaveCount(0);
    for (const name of ['Back', 'Forget companion', 'Confirm forget companion']) {
        await button(page, name).click();
    }
    await button(page, 'My companion').click();
    await expect(button(page, 'Personality')).toContainText('Playful');
    await expect(button(page, 'Forget companion')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
    await expect(menu.getByText('Pebble', { exact: true })).toHaveCount(1);
    await expect(menu).toContainText('Playful');
    await button(page, 'Back').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Round')).toHaveAttribute('aria-pressed', 'true');
});

test('a stale tab cannot change or forget a friend edited in another tab', async ({ page }) => {
    await meet(page);
    const stale = await page.context().newPage();
    await stale.goto('/#studio');
    await button(stale, 'Enter world').click();
    await button(stale, 'My companion').click();
    await expect(button(stale, 'Ground')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Fly').click();
    await expect(button(page, 'Forget companion')).toBeEnabled();
    await button(stale, 'Swim').click();
    const warning = stale.getByRole('alert').filter({ hasText: 'Friends changed in another tab' });
    await expect(warning).toContainText('Reload');
    await button(stale, 'Forget companion').click();
    await button(stale, 'Confirm forget companion').click();
    await expect(warning).toContainText('Reload');
    await stale.reload();
    await button(stale, 'Enter world').click();
    await button(stale, 'My companion').click();
    await expect(button(stale, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await stale.close();
});

test('retry forgetting after device storage fails and keep the choice after reload', async ({ page }) => {
    await meet(page);
    await failDatabaseOpen(page, 'fjordfall-companions', 'once');
    await button(page, 'Forget companion').click();
    await button(page, 'Confirm forget companion').click();
    const warning = page.getByRole('alert').filter({ hasText: 'Could not forget permanently' });
    await expect(warning).toBeVisible();
    await picture(page, 'forget-failed');
    await changePlaySpeed(page, '0');
    await expect(button(page, 'Resume')).toBeVisible();
    await expect(warning).toBeVisible();
    await button(page, 'Retry').click();
    await expect(warning).toBeHidden();
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'My companion')).toHaveCount(0);
});

test('name a travelling companion and distinguish the local Follow choice', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Launch as…']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Companion')).toContainText('this world only');
    await button(page, 'Back').click();
    await button(page, 'Companion').click();
    await page.getByLabel('Companion name').fill('Pebble');
    await picture(page, 'choose-home');
    await button(page, 'Fjordfall · 0 objects').click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true })).toHaveCount(0);
    await button(page, 'Meet companion').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Pebble');
    await picture(page, 'pebble');
});

test('change how an existing companion follows and remember it after a rest', async ({ page }) => {
    await meet(page);
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await button(page, 'Fly').click();
    await expect(menu).toContainText('Flying with you');
    await button(page, 'Send home').click();
    await expect(menu).toContainText('At home');
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Come along').click();
    await expect(menu).toContainText('Flying with you');
    await button(page, 'Ground').click();
    await expect(menu).toContainText('Following you');
});

test('offer a swimming destination when the saved cove has no swimmable water', async ({ page }) => {
    await meet(page);
    await button(page, 'Swim').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu).toContainText('Waiting for water');
    await expect(menu).toContainText('Archipelago');
    await button(page, 'Fly').click();
    await expect(menu).toContainText('Flying with you');
});

test('freeze companion changes until play resumes and can check for water', async ({ page }) => {
    await meet(page);
    await button(page, 'Close').click();
    await changePlaySpeed(page, '0');
    await expect(button(page, 'Resume')).toBeVisible();
    await expect(button(page, 'My companion')).toBeHidden();
    await button(page, 'Resume').click();
    await button(page, 'My companion').click();
    await button(page, 'Swim').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Waiting for water');
});

test('play first and leave each care tool at its trigger', async ({ page }) => {
    await meet(page);
    for (const [width, height] of [[480, 320], [320, 480], [390, 844]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Play', 'Tricks', 'Home', 'Personality']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1, timeout: 1000 });
        }
        await expect(button(page, 'Personality')).toContainText('Curious');
    }
    await button(page, 'Play').click();
    await expect(button(page, 'High five')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('High five!');
    await button(page, 'Back').click();
    await expect(button(page, 'Play')).toBeFocused();
    for (const name of ['Tricks', 'Home', 'Personality']) {
        await button(page, name).press('Enter');
        await expect(button(page, 'Back')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(button(page, name)).toBeFocused();
    }
    await button(page, 'Close').click();
    await expect(button(page, 'My companion')).toBeFocused();
});

test('explain the loss and default to keeping a companion', async ({ page }) => {
    await meet(page);
    await button(page, 'Fly').click();
    const forget = button(page, 'Forget companion');
    for (const cancel of ['Escape', 'Enter']) {
        await forget.click();
        await expect(button(page, 'Keep companion')).toBeFocused({ timeout: 1000 });
        await expect(button(page, 'Confirm forget companion')).toHaveAccessibleDescription(
            /personality.*favourites.*tricks.*house.*drawing stays/i
        );
        await page.keyboard.press(cancel);
        await expect(forget).toBeFocused();
    }
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Flying with you');
});

test('a repeated tap on Forget in landscape cannot confirm removal', async ({ page }) => {
    await meet(page);
    await page.setViewportSize({ width: 480, height: 320 });
    const forget = button(page, 'Forget companion');
    await forget.scrollIntoViewIfNeeded();
    const box = await forget.boundingBox();
    if (!box) {
        throw new Error('Missing Forget button');
    }
    const x = box.x + box.width / 2;
    const y = box.y + 5;
    await page.mouse.click(x, y);
    await expect(button(page, 'Keep companion')).toBeFocused();
    await page.mouse.click(x, y);
    await expect(page.getByRole('dialog', { name: 'My companion' })).toBeVisible({ timeout: 900 });
});
