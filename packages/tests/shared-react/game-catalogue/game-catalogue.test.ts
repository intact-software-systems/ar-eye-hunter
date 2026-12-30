// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { CatalogueCard } from '@shared-react/game-catalogue/game-catalogue.tsx';

it('offers a destination as a native link with a separate favorite control', () => {
    const card = createElement(CatalogueCard, {
        image: '/cards.webp',
        category: 'Card games',
        title: 'Crazy Eights',
        description: 'Shed your cards.',
        action: 'Play',
        href: '/eights',
        favorite: { checked: true, disabled: true, onChange() {} }
    });
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(card);
    const link = container.querySelector('a');
    const favorite = container.querySelector('input');
    expect(link?.getAttribute('href')).toBe('/eights');
    expect(link?.textContent).toMatch(/Crazy Eights.*Play$/);
    expect(favorite?.checked).toBe(true);
    expect(favorite?.disabled).toBe(true);
    expect(link?.contains(favorite)).toBe(false);
});
