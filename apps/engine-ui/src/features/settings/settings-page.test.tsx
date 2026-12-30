import { KNOWN_CAPABILITIES, OWNER_PERMISSIONS } from '@ptbk/engine-api';
import { createInMemoryEngine, DEFAULT_CAPABILITIES } from '@ptbk/engine-api/in-memory';
import { deriveVersionFingerprint } from '@ptbk/protocol';
import { THEME_STORAGE_KEY } from '@ptbk/ui';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY } from '../../app/locale-storage';
import { STEP_UP_INTENT_KEY } from '../step-up/step-up-intent';
import { expectNoAxeViolations } from '../../testing/axe';
import { renderWithProviders } from '../../testing/render-with-providers';
import { createFakePopups } from '../../testing/fake-popups';
import { createMemoryStorage } from '../../testing/memory-storage';
import { createSecurityEngine } from '../../testing/security-engine';
import { TEST_NOW, problemResponse } from '../../testing/test-engine-api';

const TIMEOUT_MS = 20_000;

function renderSettings(options: Parameters<typeof createSecurityEngine>[0] = {}) {
    const engine = createSecurityEngine(options);
    return { ...renderWithProviders({ path: '/settings', engineApi: engine.client }), engine };
}

type User = ReturnType<typeof renderWithProviders>['user'];

/** Picks an option the way a member does: open the combobox, click the option. */
async function choose(user: User, name: string, option: string | RegExp) {
    await user.click(await screen.findByRole('combobox', { name }));
    await user.click(await screen.findByRole('option', { name: option }));
}

const updatesCard = () => screen.getByRole('heading', { name: 'Updates' }).closest('section') as HTMLElement;

describe('settings', { timeout: TIMEOUT_MS }, () => {
    it('changes language and theme for this device, to any member', async () => {
        const { user, storage, container } = renderWithProviders({ path: '/settings', permissions: [] });

        await choose(user, 'Theme', 'Dark');
        expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
        await waitFor(() => {
            expect(document.documentElement.classList.contains('dark')).toBe(true);
        });

        await choose(user, 'Language', 'Čeština');
        expect(await screen.findByRole('heading', { level: 1, name: 'Nastavení' })).toBeDefined();
        expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe('cs');
        // Each language keeps its own name, so the way back reads the same in any language.
        expect(screen.getByRole('combobox', { name: 'Jazyk' }).textContent).toBe('Čeština');
        expect(screen.getByRole('combobox', { name: 'Jazyk' }).querySelector('[lang="cs"]')).not.toBeNull();
        await user.click(screen.getByRole('combobox', { name: 'Jazyk' }));
        expect(await screen.findByRole('option', { name: 'English' })).toBeDefined();
        expect(screen.queryByRole('heading', { name: 'Aktualizace' })).toBeNull();
        await expectNoAxeViolations(container);
    });
});

describe('settings: updates', { timeout: TIMEOUT_MS }, () => {
    it('shows release and installation dates for the running versions, the public engine link and a copyable fingerprint', async () => {
        const { engine } = renderSettings();
        const overview = engine.controller.updateSecurity({});
        const publishedAt = '2026-10-01T10:00:00Z';
        const installedAt = '2026-10-10T10:00:00Z';
        const commit = 'b'.repeat(40);
        engine.controller.updateSecurity({
            engine: { ...overview.engine, commit, publishedAt, installedAt },
            ui: { ...overview.ui, commit: 'a'.repeat(40), publishedAt, installedAt },
        });
        await screen.findByText('Engine release published');
        const card = updatesCard();
        expect(card.querySelectorAll('time[datetime="2026-10-01T10:00:00.000Z"]')).toHaveLength(2);
        expect(card.querySelectorAll('time[datetime="2026-10-10T10:00:00.000Z"]')).toHaveLength(2);
        expect(
            card.querySelector('a[href="https://github.com/webgptorg/promptbook/commit/' + commit + '"]'),
        ).not.toBeNull();
        expect(card.querySelector('a[href*="webgptorg/app"]')).toBeNull();
        const fingerprint = deriveVersionFingerprint({
            appVersion: '1.0.0',
            appCommit: 'a'.repeat(40),
            engineVersion: overview.engine.version,
            engineCommit: commit,
        });
        expect(within(card).getByText(fingerprint.formatted)).toBeDefined();
        expect(within(card).getByRole('button', { name: 'Copy version fingerprint' })).toBeDefined();
    });

    it('does not present a newer served app release as the browser version before reload', async () => {
        const { engine } = renderSettings();
        const overview = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            ui: {
                ...overview.ui,
                version: '2.0.0',
                commit: 'c'.repeat(40),
                publishedAt: '2026-10-01T10:00:00Z',
                installedAt: '2026-10-10T10:00:00Z',
            },
        });
        await screen.findByRole('button', { name: 'Reload' });
        expect(updatesCard().querySelector('time[datetime="2026-10-01T10:00:00.000Z"]')).toBeNull();
        expect(within(updatesCard()).getByText(/Source commit unavailable/)).toBeDefined();
    });

    it('advances the offered engine version and reports the priority until installation can start', async () => {
        const { user, engine } = renderSettings();
        const { update } = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            update: { ...update, status: 'pending', availableVersion: '1.1.0', canPrioritize: true },
        });
        const prioritize = vi.spyOn(engine.client.updates, 'prioritizeEngine');

        await user.click(await screen.findByRole('button', { name: 'Update now' }));

        expect(prioritize).toHaveBeenCalledExactlyOnceWith('1.1.0', expect.any(AbortSignal));
        expect(await screen.findByText('Update priority raised.')).toBeDefined();
        expect(
            await within(updatesCard()).findByText(/install as soon as the engine can restart safely/),
        ).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Check now' })).toBeDefined();
    });

    it('uses the same button under manual policy, requires passkey step-up, then schedules only the offered release', async () => {
        const engine = createSecurityEngine();
        const { update } = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            update: {
                ...update,
                policy: 'manual',
                status: 'available',
                availableVersion: '1.1.0',
                checkedAt: TEST_NOW.toISOString(),
                command: 'ptbk update',
            },
        });
        const request = vi
            .spyOn(engine.client.updates, 'requestEngine')
            .mockImplementationOnce(() => problemResponse('step-up-required'));
        const popups = createFakePopups();
        const { user } = renderWithProviders({ path: '/settings', engineApi: engine.client, popups });
        await user.click(await screen.findByRole('button', { name: 'Update now' }));
        const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        expect(request).toHaveBeenCalledOnce();
        expect(screen.queryByText('ptbk update')).toBeNull();
        await user.click(within(dialog).getByRole('button', { name: 'Continue with passkey' }));
        popups.confirm();
        expect(await screen.findByText('Update scheduled. Running tasks will finish first.')).toBeDefined();
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[1]?.[0]).toBe('1.1.0');
        const result = await engine.client.security.get(AbortSignal.timeout(1000));
        expect(result).toMatchObject({
            kind: 'ok',
            data: { update: { status: 'pending', policy: 'manual', prioritized: true } },
        });
        expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull();
    });

    it('reports when the offered engine version is no longer pending', async () => {
        const { user, engine } = renderSettings();
        const { update } = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            update: { ...update, status: 'pending', availableVersion: '1.1.0', canPrioritize: true },
        });
        vi.spyOn(engine.client.updates, 'prioritizeEngine').mockImplementation(() =>
            problemResponse('engine-update-not-pending'),
        );

        await user.click(await screen.findByRole('button', { name: 'Update now' }));

        expect(await screen.findByText('That version is no longer waiting to install.')).toBeDefined();
        expect(screen.queryByText('Update priority raised.')).toBeNull();
    });

    it('has no action for an older engine response or without permission', async () => {
        const legacy = renderSettings();
        const { update } = legacy.engine.controller.updateSecurity({});
        const offer = { ...update, status: 'pending' as const, availableVersion: '1.1.0' };
        legacy.engine.controller.updateSecurity({ update: offer });
        await screen.findByText('Update waiting to install');
        expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull();
        legacy.unmount();

        const readOnly = renderSettings({
            permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'settings.manage'),
        });
        readOnly.engine.controller.updateSecurity({ update: { ...offer, canPrioritize: true } });
        await screen.findByText('Update waiting to install');
        expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull();
    });

    it('explains why an automatic engine update waits and whether new work can start', async () => {
        const { engine } = renderSettings();
        const { update } = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            update: {
                ...update,
                status: 'pending',
                availableVersion: '1.1.0',
                progress: { reason: 'draining', since: TEST_NOW.toISOString(), activeWork: 2 },
            },
        });
        await screen.findByText('Active work is finishing. New requests remain queued.');
        expect(within(updatesCard()).getByText('1.1.0')).toBeDefined();
    });

    it('shows the running version and changes the policy', async () => {
        const { user, container } = renderSettings();
        await screen.findByRole('combobox', { name: 'Policy' });
        expect(within(updatesCard()).getByText('Update status not confirmed')).toBeDefined();
        expect(within(updatesCard()).queryByText('Up to date')).toBeNull();
        await expectNoAxeViolations(container);

        await choose(user, 'Policy', 'Pinned to a version');
        const version = screen.getByRole('textbox', { name: /^Version/ });
        expect((version as HTMLInputElement).value).toBe('1.0.0');
        expect(version.getAttribute('placeholder')).toBeNull();
        expect(screen.getByText('This project runs 1.0.0 now.')).toBeDefined();

        await user.clear(version);
        await user.type(version, 'nope');
        await user.click(screen.getByRole('button', { name: 'Save policy' }));
        expect(await screen.findByText('Enter a version such as 1.4.0.')).toBeDefined();

        await user.clear(version);
        await user.type(version, '1.0.0');
        await user.click(screen.getByRole('button', { name: 'Save policy' }));
        expect(await screen.findByText('Update policy set to Pinned to 1.0.0')).toBeDefined();
        expect(screen.getByText(/recorded in the audit log/)).toBeDefined();
    });

    it('offers the save only once the policy changed, and not again after changing it back', async () => {
        const { user } = renderSettings();
        await screen.findByRole('combobox', { name: 'Policy' });
        const save = screen.getByRole('button', { name: 'Save policy' });
        expect(save.hasAttribute('disabled')).toBe(true);
        await choose(user, 'Policy', 'Manual');
        expect(save.hasAttribute('disabled')).toBe(false);
        await choose(user, 'Policy', 'Automatic');
        expect(save.hasAttribute('disabled')).toBe(true);
    });

    it('asks for a fresh passkey when the engine wants step-up, and changes nothing', async () => {
        const { user, engine } = renderSettings({ stepUp: 'required' });
        await choose(user, 'Policy', 'Manual');
        await user.click(screen.getByRole('button', { name: 'Save policy' }));
        expect(await screen.findByRole('dialog', { name: 'Confirm it is you' })).toBeDefined();
        const overview = await engine.client.security.get(AbortSignal.timeout(1000));
        expect(overview.kind === 'ok' && overview.data.update.policy).toBe('auto');
    });

    it('saves the change once the passkey is confirmed in the popup, without another click', async () => {
        const engine = createSecurityEngine();
        const save = vi
            .spyOn(engine.client.settings, 'setUpdatePolicy')
            .mockImplementationOnce(() => problemResponse('step-up-required'));
        const popups = createFakePopups();
        const { user } = renderWithProviders({ path: '/settings', engineApi: engine.client, popups });
        await choose(user, 'Policy', 'Manual');
        await user.click(screen.getByRole('button', { name: 'Save policy' }));
        const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        await user.click(within(dialog).getByRole('button', { name: 'Continue with passkey' }));
        expect(within(dialog).getByText(/in the window that opened/)).toBeDefined();
        popups.confirm();
        expect(await screen.findByText(/^Update policy set to/)).toBeDefined();
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.calls[1]?.[0]).toEqual({ policy: 'manual' });
    });

    it('saves the change by itself on return when the popup was blocked, once and only while fresh', async () => {
        const storage = createMemoryStorage();
        const engine = createSecurityEngine();
        const save = vi
            .spyOn(engine.client.settings, 'setUpdatePolicy')
            .mockImplementationOnce(() => problemResponse('step-up-required'));
        const first = renderWithProviders({
            path: '/settings',
            engineApi: engine.client,
            storage,
            popups: createFakePopups({ blocked: true }),
        });
        await choose(first.user, 'Policy', 'Manual');
        await first.user.click(screen.getByRole('button', { name: 'Save policy' }));
        const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        await first.user.click(within(dialog).getByRole('button', { name: 'Continue with passkey' }));
        expect(first.location.assign).toHaveBeenCalledOnce();
        first.unmount();

        const second = renderWithProviders({ path: '/settings', engineApi: engine.client, storage });
        expect(await screen.findByText(/^Update policy set to/)).toBeDefined();
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.calls[1]?.[0]).toEqual({ policy: 'manual' });
        second.unmount();

        renderWithProviders({ path: '/settings', engineApi: engine.client, storage });
        await screen.findByRole('button', { name: 'Save policy' });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('drops a saved change older than two minutes instead of saving it', async () => {
        const at = Date.now() - 3 * 60_000;
        const storage = createMemoryStorage({
            [STEP_UP_INTENT_KEY]: JSON.stringify({
                action: 'settings.update-policy',
                data: { policy: 'manual', pinnedVersion: '' },
                auto: true,
                path: '/settings',
                at,
            }),
        });
        const engine = createSecurityEngine();
        const save = vi.spyOn(engine.client.settings, 'setUpdatePolicy');
        renderWithProviders({ path: '/settings', engineApi: engine.client, storage });
        await screen.findByRole('button', { name: 'Save policy' });
        await waitFor(() => {
            expect(storage.getItem(STEP_UP_INTENT_KEY)).toBe('');
        });
        expect(save).not.toHaveBeenCalled();
    });

    it('says the passkey was not confirmed when the window is closed, and changes nothing', async () => {
        const engine = createSecurityEngine({ stepUp: 'required' });
        const save = vi.spyOn(engine.client.settings, 'setUpdatePolicy');
        const popups = createFakePopups();
        const { user } = renderWithProviders({ path: '/settings', engineApi: engine.client, popups });
        await choose(user, 'Policy', 'Manual');
        await user.click(screen.getByRole('button', { name: 'Save policy' }));
        const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
        await user.click(within(dialog).getByRole('button', { name: 'Continue with passkey' }));
        popups.opened[0]?.close();
        expect(await within(dialog).findByText(/^It wasn't confirmed/, {}, { timeout: 3_000 })).toBeDefined();
        await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
        expect(popups.open).toHaveBeenCalledTimes(2);
        expect(save).toHaveBeenCalledOnce();
    });

    it('reports a refused change', async () => {
        const { user, engine } = renderSettings();
        vi.spyOn(engine.client.settings, 'setUpdatePolicy').mockImplementation(() => problemResponse('internal-error'));
        await choose(user, 'Policy', 'Manual');
        await user.click(screen.getByRole('button', { name: 'Save policy' }));
        expect(await screen.findByText('The update policy could not be changed.')).toBeDefined();
    });

    it('is read-only without settings.manage', async () => {
        renderSettings({ permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'settings.manage') });
        await screen.findByRole('heading', { name: 'Updates' });
        await within(updatesCard()).findByText('Automatic');
        expect(within(updatesCard()).queryByRole('combobox')).toBeNull();
        // Copying the fingerprint and playing the version tune are both read-only actions.
        expect(within(updatesCard()).getAllByRole('button')).toEqual([
            within(updatesCard()).getByRole('button', { name: 'Copy version fingerprint' }),
            within(updatesCard()).getByRole('button', { name: 'Play the version tune' }),
        ]);
    });

    it('plays the app tune, then the engine tune, from the version tag', async () => {
        const started: number[] = [];
        const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
        class FakeAudioContext {
            readonly state = 'running';
            readonly currentTime = 0;
            readonly destination = {};
            readonly resume = vi.fn();
            readonly createGain = () => ({ gain: param(), connect: vi.fn() });
            readonly createOscillator = () => ({
                type: 'sine',
                frequency: param(),
                connect: vi.fn(),
                start: (at: number) => {
                    started.push(at);
                },
                stop: vi.fn(),
            });
        }
        vi.stubGlobal('AudioContext', FakeAudioContext);
        try {
            const { user } = renderSettings();
            await screen.findByRole('heading', { name: 'Updates' });
            await user.click(await within(updatesCard()).findByRole('button', { name: 'Play the version tune' }));
            await vi.waitFor(() => {
                expect(started).toHaveLength(10);
            });
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('is left out without security.read, and the overview is never asked for', async () => {
        const engine = createSecurityEngine({
            permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'security.read'),
        });
        const get = vi.spyOn(engine.client.security, 'get');
        renderWithProviders({ path: '/settings', engineApi: engine.client });
        await screen.findByRole('combobox', { name: 'Theme' });
        expect(screen.queryByRole('heading', { name: 'Updates' })).toBeNull();
        expect(get).not.toHaveBeenCalled();
    });
});

describe('settings: app updates (updates@1)', { timeout: TIMEOUT_MS }, () => {
    const later = new Date(TEST_NOW.getTime() + 3_600_000).toISOString();

    it('runs the regular check early and says in plain words why a release waits', async () => {
        const { user, engine, container } = renderSettings();
        engine.controller.setUiRelease({ version: '1.1.0', eligibleAt: later });
        const checkNow = await screen.findByRole('button', { name: 'Check now' });
        expect(screen.getByText(/waits out its full delay/)).toBeDefined();
        await user.click(checkNow);
        const waiting = /Version 1\.1\.0 is verified and waits until .+ so anyone can inspect them first\./;
        expect((await screen.findAllByText(waiting)).length).toBeGreaterThan(0);
        // Waiting changes nothing: the app version row still shows the served 1.0.0, with no reload offered.
        expect(within(updatesCard()).queryByRole('button', { name: 'Reload' })).toBeNull();
        await expectNoAxeViolations(container);

        await user.click(screen.getByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('A check ran a moment ago. Try again in a minute.')).toBeDefined();
    });

    it('says when a check could not be started', async () => {
        const { user, engine } = renderSettings();
        vi.spyOn(engine.client.updates, 'checkUi').mockImplementation(() => problemResponse('internal-error'));
        await user.click(await screen.findByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('The check could not be started.')).toBeDefined();
    });

    it('says the store could not be reached, without alarm', async () => {
        const { user, engine } = renderSettings();
        engine.controller.failUiReleaseStore(true);
        await user.click(await screen.findByRole('button', { name: 'Check now' }));
        expect(
            await screen.findByText('The release store could not be reached. The project tries again on its own.'),
        ).toBeDefined();
    });

    it('offers no check under manual, and none without settings.manage or the capability', async () => {
        const manual = renderSettings();
        const { update } = manual.engine.controller.updateSecurity({});
        manual.engine.controller.updateSecurity({ update: { ...update, policy: 'manual' } });
        expect(await screen.findByText('Only when an owner approves a release on the server')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
        manual.unmount();

        renderSettings({ permissions: OWNER_PERMISSIONS.filter((permission) => permission !== 'settings.manage') });
        expect(await screen.findByText('Next check')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    });

    it('never shows the host command, and offers a reload once it serves a newer app', async () => {
        const { engine } = renderSettings();
        const overview = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            update: {
                ...overview.update,
                status: 'available',
                availableVersion: '1.1.0',
                command: 'npm install --global ptbk@1.1.0',
            },
            ui: { ...overview.ui, version: '1.2.0' },
        });
        expect(
            await screen.findByText('The project now serves version 1.2.0. Reload this page to use it.'),
        ).toBeDefined();
        expect(screen.queryByText('npm install --global ptbk@1.1.0')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Copy update command' })).toBeNull();
        expect(within(updatesCard()).getByRole('button', { name: 'Reload' })).toBeDefined();
    });

    it('says the engine is current only after the engine reports a completed check', async () => {
        const { engine } = renderSettings();
        const { update } = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({ update: { ...update, checkedAt: TEST_NOW.toISOString() } });
        await screen.findByText('Engine version last checked');
        expect(within(updatesCard()).getByText('Up to date')).toBeDefined();
        expect(within(updatesCard()).queryByText('Update status not confirmed')).toBeNull();
    });

    it('shows understandable guidance for a legacy or unsupported engine without exposing a command', async () => {
        const { engine } = renderSettings({
            capabilities: DEFAULT_CAPABILITIES.filter((ref) => ref !== KNOWN_CAPABILITIES.engineUpdateManual),
        });
        const { update } = engine.controller.updateSecurity({});
        engine.controller.updateSecurity({
            update: { ...update, status: 'available', availableVersion: '1.1.0-10', command: null },
        });
        await screen.findByText('Updating from the app is not supported by this engine version or installation.');
        expect(within(updatesCard()).getByText('1.1.0-10')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Copy update command' })).toBeNull();
    });

    it('offers a reload on every page once a check installed another app version', async () => {
        const { engine } = renderSettings();
        await screen.findByRole('button', { name: 'Check now' });
        engine.controller.emit({ type: 'updates.changed', uiVersion: '1.0.0' });
        engine.controller.emit({ type: 'updates.changed', uiVersion: '2.0.0' });
        expect(await screen.findByText('A new version of the app is ready')).toBeDefined();
        expect(screen.getByText(/Reload to use version 2\.0\.0\./)).toBeDefined();
    });

    it('updates desktop settings without offering to reload for the web bundle', async () => {
        const engine = createSecurityEngine();
        const getSecurity = vi.spyOn(engine.client.security, 'get');
        renderWithProviders({ path: '/settings', origin: 'https://desktop.localhost', engineApi: engine.client });
        await screen.findByRole('button', { name: 'Check now' });
        const readsBeforeUpdate = getSecurity.mock.calls.length;

        engine.controller.emit({ type: 'updates.changed', uiVersion: '0.2.9' });

        await waitFor(() => {
            expect(getSecurity.mock.calls.length).toBeGreaterThan(readsBeforeUpdate);
        });
        expect(screen.queryByText('A new version of the app is ready')).toBeNull();
    });
});

describe('project decision autonomy settings', () => {
    it('chooses a preset and saves custom thresholds in the engine', async () => {
        const { client } = createInMemoryEngine({
            capabilities: [...DEFAULT_CAPABILITIES, KNOWN_CAPABILITIES.decisionAutonomy],
        });
        const { user } = renderWithProviders({ path: '/settings', engineApi: client, locale: 'en' });
        expect((await screen.findByRole('combobox', { name: 'Decision autonomy' })).textContent).toBe('Balanced');
        await choose(user, 'Decision autonomy', 'Autonomous');
        await user.click(screen.getByText('Advanced thresholds'));
        const samples = screen.getByRole('spinbutton', { name: 'Minimum consistent decisions' });
        await user.clear(samples);
        await user.type(samples, '4');
        await user.click(screen.getByRole('button', { name: 'Save autonomy' }));
        await waitFor(async () => {
            expect(await client.decisions.getPolicy(AbortSignal.timeout(1000))).toMatchObject({
                kind: 'ok',
                data: { mode: 'autonomous', lowImpact: 3, highImpact: 4, sampleSize: 4 },
            });
        });
    });
});
