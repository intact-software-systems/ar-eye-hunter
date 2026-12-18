import { expect, test, type Page } from '@playwright/test';

import { button, drawBoot, picture, worldFile } from './studio-controls.ts';

async function driveOverBump(page: Page, result: RegExp) {
    await expect(button(page, 'Restart')).toBeVisible();
    const feedback = page.getByRole('note', { name: 'How to try Cart' }).getByRole('status');
    await expect(feedback).toContainText('Hold W');
    await picture(page, result.source.startsWith('Load') ? 'firm' : 'soft');
    await page.keyboard.down('w');
    await expect(feedback).toContainText(result, { timeout: 30000 });
    await page.keyboard.up('w');
    await expect(feedback).toBeInViewport({ ratio: 1 });
    const bounds = (await feedback.boundingBox())!;
    const back = (await button(page, 'Back').boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual(back.y + back.height);
    await picture(page, result.source.startsWith('Load') ? 'tipped' : 'steady');
}

test('tune my boot cart on the same rough road and keep the springs', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Parts').click();
    await button(page, 'Wheels').click();
    await expect(button(page, 'Attach trailer')).toBeVisible({ timeout: 3000 });
    await button(page, 'Attach trailer').click();
    await picture(page, 'springs');
    const tint = page.getByRole('group', { name: 'Wheels colour' });
    const colours = await tint.boundingBox();
    const springs = await button(page, 'Firm springs').boundingBox();
    expect.soft(springs!.y - colours!.y - colours!.height).toBeLessThan(20);
    const testCart = button(page, 'Test cart');
    const keep = button(page, 'Keep Drive');
    expect.soft(Math.abs((await testCart.boundingBox())!.y - (await keep.boundingBox())!.y)).toBeLessThan(4);
    await testCart.click();
    await driveOverBump(page, /Load tipped/);
    await button(page, 'Try soft springs').click({ timeout: 3500 });
    await driveOverBump(page, /Soft springs held/);
    await button(page, 'Keep cart').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].travelDesign?.wheels).toMatchObject({ springs: 'Soft' });
});
