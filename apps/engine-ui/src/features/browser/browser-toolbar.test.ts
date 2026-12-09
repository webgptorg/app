import { describe, expect, it } from 'vitest';

import { browserAddress } from './browser-toolbar';

describe('the virtual address bar', () => {
    it('treats a hostname with a path as an HTTPS URL', () => {
        expect(browserAddress(' Shop.Example/login?flow=setup ')?.href).toBe('https://shop.example/login?flow=setup');
        expect(browserAddress('shop.example:8443/')?.origin).toBe('https://shop.example:8443');
    });

    it.each([
        '',
        'search query',
        'http://shop.example',
        'javascript:alert(1)',
        'chrome://settings',
        'https://user:pass@shop.example',
        'https://shop.example\\login',
    ])('refuses a non-HTTPS navigation address %s', (value) => {
        expect(browserAddress(value)).toBeNull();
    });
});
