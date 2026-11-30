import { describe, expect, it } from 'vitest';

import { licenseBadge, localizedLabel, productName } from './license-name';

describe('productName', () => {
    it.each([
        ['Business', 'Business'],
        ['Business – zkušební období', 'Business'],
        ['Business (měsíčně)', 'Business'],
        ['Start - roční', 'Start'],
        ['Team 5+', 'Team 5+'],
    ])('reads %s as the plan %s', (label, name) => {
        expect(productName(label)).toBe(name);
    });

    it.each([
        ['2 aktivní licence'],
        ['Platnost licence skončila'],
        ['Licence začne platit později'],
        ['Bez aktivní licence'],
        ['Podnikový'],
        ['A very long plan name that is surely a sentence and not a name'],
    ])('leaves %s to the status', (label) => {
        expect(productName(label)).toBeNull();
    });

    it('keeps the Czech label as written for Czech readers only', () => {
        expect(localizedLabel('Business – zkušební období', 'cs')).toBe('Business – zkušební období');
        expect(localizedLabel('Business – zkušební období', 'en')).toBe('Business');
        expect(localizedLabel(null, 'cs')).toBeNull();
    });
});

describe('licenseBadge', () => {
    it('shows nothing without a known licence', () => {
        expect(licenseBadge({ status: null, label: null }, 'en')).toBeNull();
        expect(licenseBadge({ status: 'none', label: 'Bez aktivní licence' }, 'cs')).toBeNull();
    });

    it('names the plan in English, with the state beside it unless simply active', () => {
        expect(licenseBadge({ status: 'active', label: 'Business' }, 'en')).toEqual({
            name: 'Business',
            state: null,
            held: true,
        });
        expect(licenseBadge({ status: 'trial', label: 'Business – zkušební období' }, 'en')).toEqual({
            name: 'Business',
            state: { tone: 'info', label: 'Trial' },
            held: true,
        });
        expect(licenseBadge({ status: 'expired', label: 'Platnost licence skončila' }, 'en')).toEqual({
            name: 'ptbk.io license',
            state: { tone: 'neutral', label: 'Expired' },
            held: false,
        });
        expect(licenseBadge({ status: 'scheduled', label: null }, 'en')).toMatchObject({
            state: { label: 'Starts later' },
            held: false,
        });
    });

    it('shows the Czech label alone to Czech readers, as it already says the state', () => {
        expect(licenseBadge({ status: 'trial', label: 'Business – zkušební období' }, 'cs')).toEqual({
            name: 'Business – zkušební období',
            state: null,
            held: true,
        });
    });
});
