import { KNOWN_CAPABILITIES } from '@ptbk/engine-api';
import { createInMemoryEngineApiClient } from '@ptbk/engine-api/in-memory';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../testing/render-with-providers';

describe('the project member profile', () => {
    it('loads the optional home prompt with the suggested name and greets the member after saving it', async () => {
        const engineApi = createInMemoryEngineApiClient({
            member: { displayName: 'Owner', role: 'owner', permissions: [] },
            capabilities: [KNOWN_CAPABILITIES.memberProfile],
        });
        const readProfile = engineApi.me.getProfile.bind(engineApi.me);
        vi.spyOn(engineApi.me, 'getProfile').mockImplementation(async (signal) => {
            const response = await readProfile(signal);
            if (response.kind !== 'ok' || response.data.displayName !== null) return response;
            return { ...response, data: { ...response.data, suggestedDisplayName: 'Pavol' } };
        });
        const { user } = renderWithProviders({ path: '/', engineApi });
        const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Display name' });
        expect(input.value).toBe('Pavol');
        await user.click(screen.getByRole('button', { name: 'Save name' }));
        expect(
            await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Pavol$/u }),
        ).toBeDefined();
    });

    it('saves a name in Settings without requiring member management permission', async () => {
        const engineApi = createInMemoryEngineApiClient({
            member: { displayName: 'Owner', role: 'owner', permissions: [] },
            capabilities: [KNOWN_CAPABILITIES.memberProfile],
        });
        const { user } = renderWithProviders({ path: '/settings', engineApi });
        await user.type(await screen.findByRole('textbox', { name: 'Display name' }), 'Pavol');
        await user.click(screen.getByRole('button', { name: 'Save name' }));
        expect(await screen.findByText('Name saved.')).toBeDefined();
        expect(await engineApi.me.get(new AbortController().signal)).toMatchObject({
            kind: 'ok',
            data: { displayName: 'Pavol', role: 'owner' },
        });
    });

    it('does not offer profile settings to an older engine', async () => {
        const engineApi = createInMemoryEngineApiClient({ capabilities: [] });
        renderWithProviders({ path: '/settings', engineApi });
        await screen.findByRole('heading', { name: 'Settings', level: 1 });
        expect(screen.queryByRole('heading', { name: 'My profile' })).toBeNull();
    });
});
