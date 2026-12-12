import { legacyEngineCopy } from '../../app/legacy-engine-copy';
import type { PatternCopy } from '../../app/legacy-engine-copy';
import { m } from '../../paraglide/messages';

const exact = new Map([['The reply failed.', m.chat_reason_reply_failed]]);

const patterns: readonly PatternCopy[] = [
    [/^command exited with (\d+)$/u, ([, code = '']) => m.chat_system_command_exited({ code })],
];

export function chatSystemCopy(text: string): string {
    return legacyEngineCopy(text, exact, patterns);
}

const recoveryChoices = new Map([
    ['Retry the task', m.chat_choice_retry_task],
    ['Acknowledge the failure', m.chat_choice_acknowledge_failure],
]);

/** Recovery answers are matched verbatim by the engine. Only the button label is localized. */
export function chatChoiceCopy(choice: string, choices: readonly string[]): string {
    return choices.length === recoveryChoices.size && choices.every((text) => recoveryChoices.has(text))
        ? legacyEngineCopy(choice, recoveryChoices)
        : choice;
}
