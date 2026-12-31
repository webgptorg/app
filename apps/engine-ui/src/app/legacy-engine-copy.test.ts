import { EditorState } from '@codemirror/state';
import { OnboardingPrompt } from '@ptbk/engine-api';
import { beforeEach, describe, expect, it } from 'vitest';

import { bookDiagnosticCopy } from '../features/book/book-diagnostic-copy';
import { editorPhrases } from '../features/book/editor/editor-phrases';
import { chatChoiceCopy } from '../features/chat/chat-system-copy';
import { onboardingPromptCopy } from '../features/onboarding/onboarding-copy';
import { memberDisplayName } from '../features/session/member-display-name';
import { taskConditionCopy, taskCopy } from '../features/tasks/task-copy';
import { walletVerificationCopy } from '../features/wallet/wallet-verification-copy';
import { setLocale } from '../paraglide/runtime';
import { installLocaleStorage } from './locale-storage';

describe('engine copy in Czech', () => {
    beforeEach(async () => {
        installLocaleStorage(undefined);
        await setLocale('cs', { reload: false });
    });

    it('translates known readiness and dependency strings, keeping names and unfamiliar prose intact', async () => {
        const reason = 'Dependency {Ship beta} was not found.';
        expect(taskCopy(reason)).toBe('Závislý úkol {Ship beta} se nenašel.');
        expect(taskConditionCopy({ kind: 'dependency', met: false, text: 'Ship beta: pending' })).toBe(
            'Ship beta: Ještě není hotovo',
        );
        expect(taskCopy('Router is assigning routing ({Ship beta}).')).toBe(
            'Router vybírá agenta nebo model ({Ship beta}).',
        );
        expect(taskCopy('Waiting for my colleague.')).toBe('Waiting for my colleague.');
        await setLocale('en', { reload: false });
        expect(taskCopy(reason)).toBe(reason);
    });

    it('translates setup without changing project names, files or the action IDs sent back', () => {
        const prompt = OnboardingPrompt.parse({
            id: 'real-review',
            kind: 'confirm',
            title: 'Create and start',
            question: 'Create Tea in April in project-tea and start its agenda?',
            canGoBack: true,
            error: null,
            hint: null,
            confirmLabel: 'Create and start',
            declineLabel: 'Review folder',
            details: [
                { label: 'Project', text: 'Tea in April' },
                { label: 'Folder', text: 'project-tea' },
                { label: 'AI tools', text: 'Local models, Claude Code' },
                { label: 'Skipped AI tools', text: 'OpenAI Codex' },
            ],
            alternatives: [{ id: 'skip-harness', label: 'Skip OpenAI Codex', description: null, href: null }],
        });
        expect(onboardingPromptCopy(prompt)).toMatchObject({
            id: prompt.id,
            title: 'Zkontrolujte nastavení projektu',
            confirmLabel: 'Vytvořit a spustit projekt',
            question: 'Promptbook vytvoří projekt, uloží do něj vaše podklady a zadá Expertovi první úkol.',
            hideDecline: true,
            details: [
                { label: 'Projekt', text: 'Tea in April' },
                { label: 'Složka', text: 'project-tea' },
                { label: 'Harnessy', text: 'Lokální modely, Claude Code' },
                { label: 'Přeskočené harnessy', text: 'OpenAI Codex' },
            ],
            alternatives: [{ id: 'skip-harness', label: 'Přeskočit OpenAI Codex' }],
        });
        const current = {
            ...prompt,
            title: 'Review your project setup',
            question:
                'Promptbook will create your project, save what you shared, and give the Expert agent its first task.',
            confirmLabel: 'Create and start project',
            declineLabel: 'Edit folder',
        };
        expect(onboardingPromptCopy(current)).toEqual(onboardingPromptCopy(prompt));
        expect(onboardingPromptCopy({ ...current, canGoBack: false })).not.toHaveProperty('hideDecline');
        expect(prompt.title).toBe('Create and start');
    });

    it('normalizes old and new harness labels without changing answer IDs or provider names', async () => {
        const prompt = OnboardingPrompt.parse({
            id: 'harness-review',
            kind: 'confirm',
            title: 'AI tools',
            question: 'Which AI tools should run this project?',
            canGoBack: false,
            error: null,
            hint: null,
            confirmLabel: 'Choose AI tools',
            declineLabel: 'Later',
            details: [
                { label: 'Harnesses', text: 'None' },
                { label: 'Wallet', text: 'None' },
                { label: 'Skipped AI tools', text: 'Claude Code' },
            ],
            alternatives: [{ id: 'choose', label: 'Choose Harnesses', description: null, href: null }],
        });
        expect(onboardingPromptCopy(prompt)).toMatchObject({
            title: 'Harnessy',
            details: [
                { label: 'Harnessy', text: 'Žádné' },
                { label: 'Peněženka', text: 'None' },
                { label: 'Přeskočené harnessy', text: 'Claude Code' },
            ],
        });
        await setLocale('en', { reload: false });
        expect(onboardingPromptCopy(prompt)).toEqual({
            ...prompt,
            title: 'Harnesses',
            question: 'Which harnesses should run this project?',
            confirmLabel: 'Choose harnesses',
            details: [
                { label: 'Harnesses', text: 'None' },
                { label: 'Wallet', text: 'None' },
                { label: 'Skipped harnesses', text: 'Claude Code' },
            ],
            alternatives: [{ id: 'choose', label: 'Choose harnesses', description: null, href: null }],
        });
    });

    it('preserves canonical Book syntax in translated structural diagnostics', async () => {
        expect(bookDiagnosticCopy('A Book defines exactly one entity; this second `TASK` declaration is invalid.')).toBe(
            'Jeden Book může obsahovat jen jednu entitu. Druhá deklarace `TASK` není platná.',
        );
        expect(bookDiagnosticCopy("`AGENT` needs the entity's name on the same line, e.g. `AGENT Ada`.")).toBe(
            'Za `AGENT` na stejném řádku doplňte název, například `AGENT Ada`.',
        );
        const wrongHeader = 'A Book must start with `AGENT <name>`, `TASK <name>` or `CHAT <name>`, not `TURN TO`.';
        expect(bookDiagnosticCopy(wrongHeader)).toBe(
            'Book musí začínat deklarací AGENT <název>, TASK <název> nebo CHAT <název>, ne `TURN TO`.',
        );
        expect(
            bookDiagnosticCopy('Unknown commitment `TASK PURPOSE OPERATIONAL`; it is preserved but has no effect.'),
        ).toBe('Neznámá instrukce `TASK PURPOSE OPERATIONAL`. Zůstane v Booku, ale nic neovlivní.');
        await setLocale('en', { reload: false });
        expect(bookDiagnosticCopy(wrongHeader)).toBe(wrongHeader);
    });

    it('does not translate a Dashboard member’s actual name or arbitrary chat options', () => {
        expect(memberDisplayName({ role: 'owner', displayName: 'Owner', dashboardUserId: 'dashboard-user' })).toBe(
            'Owner',
        );
        expect(memberDisplayName({ role: 'owner', displayName: 'Owner' })).toBe('Vlastník');
        expect(memberDisplayName({ role: 'member', displayName: 'Owner' })).toBe('Owner');
        expect(memberDisplayName({ role: 'member', displayName: 'Alice Owner' })).toBe('Alice Owner');
        expect(chatChoiceCopy('Retry the task', ['Retry the task', 'Acknowledge the failure'])).toBe('Zopakovat úkol');
        expect(chatChoiceCopy('Retry the task', ['Retry the task', 'Something else'])).toBe('Retry the task');
    });

    it('keeps the web host in a Wallet verification message and the syntax in a Book diagnostic', () => {
        expect(
            walletVerificationCopy(
                'No login form was found on example.test (also after following its sign-in link); the login stays unverified.',
            ),
        ).toContain('Na webu example.test');
        expect(bookDiagnosticCopy('Unknown commitment `SAMPLE`; it is preserved but has no effect.')).toContain(
            'Neznámá instrukce `SAMPLE`',
        );
        const editor = EditorState.create({ extensions: editorPhrases() });
        expect(editor.phrase('Find')).toBe('Najít');
        expect(editor.phrase('$ unchanged lines', 5)).toBe('Nezměněné řádky: 5');
    });
});
