import { beforeEach, describe, expect, it } from 'vitest';

import { chatChoiceCopy, chatSystemCopy } from '../features/chat/chat-system-copy';
import { memberDisplayName } from '../features/session/member-display-name';
import { chatTaskCopy, taskConditionCopy, taskCopy, taskDisplayName } from '../features/tasks/task-copy';
import { walletVerificationCopy } from '../features/wallet/wallet-verification-copy';
import { setLocale } from '../paraglide/runtime';
import { installLocaleStorage } from './locale-storage';

describe('the Czech context for waiting work', () => {
    beforeEach(async () => {
        installLocaleStorage(undefined);
        await setLocale('cs', { reload: false });
    });

    it.each([
        ['Waiting for your reply in the chat {Shipping}.', 'Čeká na Vaši odpověď v chatu {Shipping}.'],
        ["Waiting for the user's reply in the chat {Shipping}.", 'Čeká na Vaši odpověď v chatu {Shipping}.'],
        [
            'Waiting for a website login for example.test that the owner adds in the Wallet.',
            'Čeká na přihlášení k webu example.test v Peněžence.',
        ],
        ['Waiting for {Export invoices} (failed).', 'Čeká na dokončení {Export invoices} (failed).'],
        [
            'Checkpointed until its prerequisite {Export invoices} is completed; it then continues where it stopped.',
            'Po dokončení {Export invoices} úkol naváže tam, kde skončil.',
        ],
        ['Next occurrence at 09:00.', 'Další spuštění je naplánované na 09:00.'],
        ['Earliest start 09:00.', 'Spustí se nejdříve 09:00.'],
        ['Not before 09:00', 'Nejdříve 09:00.'],
        ['Completed 09:00', 'Dokončeno 09:00.'],
        ['The task source Reports.book is not committed.', 'Soubor úkolu Reports.book ještě není uložený v Gitu.'],
        [
            'The source filename Reports.book cannot name its trace directory.',
            'Název souboru Reports.book nelze použít jako název složky se záznamy.',
        ],
        [
            'Its evidence directory Traces/Reports would be shared with other/Reports.book (same source basename).',
            'Složka se záznamy Traces/Reports by byla společná se soubory other/Reports.book, které mají stejný název.',
        ],
        [
            'Shadowed: Main.book wins the same name "Report", so this copy is not a separate task.',
            'Úkol „Report“ už je definovaný v Main.book. Tato kopie není samostatný úkol.',
        ],
        ['Router is assigning routing (Export invoices).', 'Router vybírá agenta nebo model (Export invoices).'],
    ])('translates the engine’s reason %s without rewriting its names or data', (source, expected) => {
        expect(taskCopy(source)).toBe(expected);
    });

    it('translates only generated labels, and leaves authored names and unknown details unchanged', () => {
        const name = 'Update Promptbook 0.119 → 0.120';
        expect(taskDisplayName({ kind: 'engine', name })).toBe('Aktualizovat Promptbook 0.119 → 0.120');
        expect(taskDisplayName({ kind: 'ordinary', name })).toBe(name);
        expect(taskDisplayName({ kind: 'engine', name: 'Future engine job' })).toBe('Future engine job');
        expect(taskConditionCopy({ kind: 'dependency', met: false, text: 'Invoices: August: failed' })).toBe(
            'Invoices: August: Neuspělo',
        );
        expect(taskConditionCopy({ kind: 'dependency', met: false, text: 'Invoices: curious' })).toBe(
            'Invoices: curious',
        );
        expect(taskConditionCopy({ kind: 'dependency', met: false, text: 'Invoices' })).toBe('Invoices');
        expect(chatTaskCopy('Unknown phase · Details')).toBe('Unknown phase · Details');
        expect(chatTaskCopy('Ready.')).toBe('Úkol je připravený ke spuštění.');
        expect(chatTaskCopy('executing · Details')).toBe(`${taskCopy('executing')} · Details`);
    });

    it('distinguishes known session and chat labels from user-entered names and actions', () => {
        expect(memberDisplayName({ role: 'member', displayName: 'Invited member' })).toBe('Pozvaný člen');
        expect(memberDisplayName({ role: 'member', displayName: 'Invited member', dashboardUserId: 'paired' })).toBe(
            'Invited member',
        );
        expect(chatSystemCopy('command exited with 7')).toBe('Příkaz skončil s kódem 7.');
        expect(chatChoiceCopy('Acknowledge the failure', ['Retry the task', 'Acknowledge the failure'])).toBe(
            'Vzít chybu na vědomí',
        );
        expect(chatChoiceCopy('Retry the task', ['Retry the task'])).toBe('Retry the task');
    });

    it.each([
        [
            'No browser is available for a separate login test here; the login stays unverified.',
            'Pro samostatnou zkoušku přihlášení není dostupný prohlížeč.',
        ],
        [
            'The sign-in was not approved within 90 seconds; the password was accepted, but the login stays unverified.',
            'Heslo funguje, ale přihlášení nebylo schváleno. Údaje zatím nejsou ověřené.',
        ],
        ['The website rejected this login; update it.', 'Web tyto údaje odmítl. Zkontrolujte je a upravte.'],
        [
            'No one-time code was entered; the login stays unverified.',
            'Nezadali jste jednorázový kód. Přihlášení zatím není ověřené.',
        ],
        ['The site sent a new diagnostic.', 'The site sent a new diagnostic.'],
    ])('keeps the meaning of the Wallet verification result %s', (source, expected) => {
        expect(walletVerificationCopy(source)).toBe(expected);
    });
});
