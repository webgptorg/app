import type { OnboardingDetail, ReadOnboardingPrompt } from '@ptbk/engine-api';

import { legacyEngineCopy } from '../../app/legacy-engine-copy';
import type { PatternCopy } from '../../app/legacy-engine-copy';
import { m } from '../../paraglide/messages';
import { getLocale } from '../../paraglide/runtime';

const exact = new Map<string, () => string>([
    ['Harnesses', m.ai_tools_title],
    ['AI tools', m.ai_tools_title],
    ['Which AI tools should your agents use?', m.onboarding_tools_question],
    ['Which AI tools should run this project?', m.onboarding_tools_question],
    ['Which harnesses should run this project?', m.onboarding_tools_question],
    [
        'Choosing a harness authorizes installation for the engine user if needed. The engine checks sign-in and tests the selected tools.',
        m.onboarding_tools_hint,
    ],
    ['Project name', m.onboarding_project_name],
    ['What should this project be called?', m.onboarding_name_question],
    ['Project folder', m.onboarding_project_folder],
    ['Choose a new folder name in your Promptbook projects home.', m.onboarding_folder_question],
    ['Decision autonomy', m.decision_autonomy_title],
    ['How independently should agents make decisions?', m.decision_autonomy_setup_question],
    [
        'High or unknown impact always requires human judgment. You can change autonomy later in Settings.',
        m.decision_autonomy_hint,
    ],
    ['Cautious', m.decision_autonomy_cautious],
    ['cautious', m.decision_autonomy_cautious],
    ['balanced', m.decision_autonomy_balanced],
    ['autonomous', m.decision_autonomy_autonomous],
    ['Balanced (recommended)', m.decision_autonomy_setup_balanced],
    ['Autonomous', m.decision_autonomy_autonomous],
    ['Ask more often; require five consistent precedents.', m.decision_autonomy_setup_cautious],
    ['Require three consistent precedents.', m.decision_autonomy_setup_medium],
    ['Learn from two consistent precedents.', m.decision_autonomy_setup_auto],
    ['Choose an autonomy mode.', m.decision_autonomy_setup_question],
    ['Project', m.onboarding_summary_project],
    ['Folder', m.onboarding_summary_folder],
    ['AI tools needing setup', m.onboarding_tools_needing_setup],
    ['Harnesses needing setup', m.onboarding_tools_needing_setup],
    ['Skipped AI tools', m.onboarding_summary_skipped_tools],
    ['Skipped harnesses', m.onboarding_summary_skipped_tools],
    ['Wallet', m.wallet_title],
    ['Finish setup', m.onboarding_finish_title],
    ['Retry finishing the project setup?', m.onboarding_finish_question],
    ['Choose AI tools', m.onboarding_choose_tools],
    ['Choose Harnesses', m.onboarding_choose_tools],
    ['Later', m.onboarding_later],
    ['Retry', m.ui_retry],
    ['Local models', m.onboarding_local_models],
    ['Runs on the engine host. Additional model disk space could not be determined.', m.onboarding_local_space_unknown],
    ['Runs on the engine host. No suitable model was found.', m.onboarding_local_no_model],
    ['Prepare local models', m.onboarding_prepare_local],
    ['Open the provider’s sign-in page and enter the one-time code there.', m.onboarding_login_device_question],
    ['Open the provider sign-in page, sign in, then paste its returned code here.', m.onboarding_login_return_question],
    ['Enter your provider API key.', m.onboarding_login_api_question],
    ['The key is verified before this project switches to it.', m.onboarding_login_checked_key],
    ['The engine verifies the key without putting it in the setup draft or history.', m.onboarding_login_key_history],
    ['Sign in with your account instead', m.onboarding_login_account_alternative],
    ['Use an API key instead', m.onboarding_login_key_alternative],
    ['Sign in in a terminal instead', m.onboarding_login_terminal_alternative],
    ['Open the sign-in terminal', m.onboarding_login_terminal_alternative],
    ['Check sign-in', m.onboarding_login_check],
    ['Sign in in the native terminal.', m.onboarding_login_terminal],
    ['Connect a provider API key or sign in in the native terminal.', m.onboarding_login_key_or_terminal],
    [
        'The provider did not accept the key or could not answer its verification request. Check the key and try again.',
        m.onboarding_login_key_refused,
    ],
    [
        'Browser sign-in is unavailable. Retry with an API key or start a new account sign-in.',
        m.onboarding_login_browser_unavailable,
    ],
    ['The engine could not verify a real provider response.', m.onboarding_login_no_response],
    ['The CLI could not verify a response.', m.onboarding_login_no_response],
    ['The provider sign-in expired. Start again for a fresh code.', m.onboarding_login_expired],
    ['The installation did not complete. Retry or check the engine host.', m.onboarding_install_failed],
    ['The tool could not be prepared and verified.', m.onboarding_tool_prepare_failed],
    ['No selected harness passed its check.', m.onboarding_no_tool_ready],
    ['Enter a project title.', m.onboarding_title_required],
    ['Use a folder name with lowercase letters, digits and dashes.', m.onboarding_folder_invalid],
    ['That folder already exists. Choose a new name.', m.onboarding_folder_taken],
    ['Choose at least one available harness.', m.onboarding_tools_required],
    ['Use up to 20 uploaded files from this initialization.', m.onboarding_too_many_uploads],
    [
        'Wallet credential protection could not be checked. Check the Wallet page after setup.',
        m.onboarding_wallet_check_failed,
    ],
]);

const patterns: readonly PatternCopy[] = [
    [/^(.+) sign-in$/u, ([, harness = '']) => m.onboarding_login_title({ harness })],
    [/^Sign in to (.+)$/u, ([, harness = '']) => m.onboarding_login_title({ harness })],
    [/^Skip (.+)$/u, ([, tool = '']) => m.onboarding_skip_tool({ tool })],
    [/^(.+) API key$/u, ([, provider = '']) => m.onboarding_login_api_label({ provider })],
    [
        /^(\d+) (?:attachments are saved\. New uploads are added after them|files are attached\. New ones are added to them)\.$/u,
        ([, count = '']) => m.onboarding_saved_attachments({ count }),
    ],
    [
        /^0 GB of additional model storage\. (.+) is already on the engine host\.$/u,
        ([, model = '']) => m.onboarding_local_present({ model }),
    ],
    [
        /^About (.+) of additional disk space\. (.+) runs on the engine host\.$/u,
        ([, size = '', model = '']) => m.onboarding_local_space({ size, model }),
    ],
    [
        /^Runs on the engine host\. The additional disk space for (.+) is unknown\.$/u,
        ([, model = '']) => m.onboarding_local_model_space_unknown({ model }),
    ],
    [/^Check (.+)$/u, ([, tool = '']) => m.onboarding_check_tool({ tool })],
    [/^Install (.+)$/u, ([, tool = '']) => m.onboarding_install_tool({ tool })],
    [/^Create (.+)$/u, ([, project = '']) => m.onboarding_create_project({ project })],
    [/^Open the sign-in page on this engine at (.+)$/u, ([, path = '']) => m.onboarding_login_terminal_hint({ path })],
    [
        /^You can also run (ptbk tool enable .+) on the engine host\.$/u,
        ([, command = '']) => m.onboarding_login_cli_hint({ command }),
    ],
];

const harnessCopy = new Set([
    'AI tools',
    'Harnesses',
    'Which AI tools should your agents use?',
    'Which AI tools should run this project?',
    'Which harnesses should run this project?',
    'AI tools needing setup',
    'Harnesses needing setup',
    'Skipped AI tools',
    'Skipped harnesses',
    'Choose AI tools',
    'Choose Harnesses',
]);

export function onboardingCopy(text: string): string {
    // Only the known harness labels change in English; all other engine copy keeps its existing behavior.
    if (getLocale() !== 'cs') return harnessCopy.has(text) ? (exact.get(text)?.() ?? text) : text;
    return legacyEngineCopy(text, exact, patterns);
}

function nullableCopy(text: string | null): string | null {
    return text === null ? null : onboardingCopy(text);
}

function detailCopy(detail: OnboardingDetail): OnboardingDetail {
    let text = detail.text;
    if (detail.label === 'AI tools' || detail.label === 'Harnesses') {
        text = text === 'None' ? m.onboarding_summary_no_tools() : text.split(', ').map(onboardingCopy).join(', ');
    } else if (detail.label === 'Wallet') {
        text = onboardingCopy(text);
    }
    return { label: onboardingCopy(detail.label), text };
}

const introTitles = new Set(['About your project', 'Project brief', 'Your project']);
const introQuestions = new Set(['What would you like Promptbook to help you with?', 'What are you working on?']);
const introHints = new Set([
    'You can continue without a description or files. Promptbook will set up a starter project.',
    'You can attach files. A blank brief creates a skeleton with a readiness review.',
    'Describe it in your own words and attach notes or documents. A blank brief starts with a readiness review.',
]);

export type OnboardingPromptView = ReadOnboardingPrompt & {
    readonly projectIntro?: true;
    readonly hideDecline?: true;
};

/** Match the known Promptbook confirmation in older and newer engines. Other confirmations keep both answers. */
function isProjectReview(prompt: Extract<ReadOnboardingPrompt, { kind: 'confirm' }>): boolean {
    const project = prompt.details.find(({ label }) => label === 'Project');
    const folder = prompt.details.find(({ label }) => label === 'Folder');
    if (project === undefined || folder === undefined) return false;
    return (
        (prompt.title === 'Create and start' &&
            prompt.confirmLabel === 'Create and start' &&
            (prompt.declineLabel === 'Review folder' || prompt.declineLabel === 'Change the folder') &&
            prompt.question === `Create ${project.text} in ${folder.text} and start its agenda?`) ||
        (prompt.title === 'Review your project setup' &&
            prompt.confirmLabel === 'Create and start project' &&
            prompt.declineLabel === 'Edit folder' &&
            prompt.question ===
                'Promptbook will create your project, save what you shared, and give the Expert agent its first task.')
    );
}

export function isProjectFinishConfirmation(prompt: ReadOnboardingPrompt): boolean {
    return (
        prompt.kind === 'confirm' &&
        (isProjectReview(prompt) ||
            (prompt.title === 'Finish setup' && prompt.question === 'Retry finishing the project setup?'))
    );
}

/** Project and folder names, answer values and action IDs are content, not translatable UI labels. */
export function onboardingPromptCopy(prompt: ReadOnboardingPrompt): OnboardingPromptView {
    if (prompt.kind === 'unsupported') return prompt;
    const isIntro =
        prompt.kind === 'text' &&
        prompt.multiline &&
        !prompt.required &&
        introTitles.has(prompt.title) &&
        introQuestions.has(prompt.question);
    const isReview = prompt.kind === 'confirm' && isProjectReview(prompt);
    if (getLocale() !== 'cs' && !isIntro && !isReview) {
        return {
            ...prompt,
            title: onboardingCopy(prompt.title),
            question: onboardingCopy(prompt.question),
            details: prompt.details.map((detail) => ({ ...detail, label: onboardingCopy(detail.label) })),
            alternatives: prompt.alternatives.map((alternative) => ({
                ...alternative,
                label: onboardingCopy(alternative.label),
            })),
            ...(prompt.kind === 'confirm'
                ? {
                      confirmLabel: onboardingCopy(prompt.confirmLabel),
                      declineLabel: onboardingCopy(prompt.declineLabel),
                  }
                : {}),
        };
    }
    const copy = {
        title: onboardingCopy(prompt.title),
        question: onboardingCopy(prompt.question),
        hint: nullableCopy(prompt.hint),
        details: prompt.details.map(detailCopy),
        alternatives: prompt.alternatives.map((alternative) => ({
            ...alternative,
            label: onboardingCopy(alternative.label),
            description: nullableCopy(alternative.description),
        })),
    };
    switch (prompt.kind) {
        case 'choice':
            return {
                ...prompt,
                ...copy,
                choices: prompt.choices.map((choice) =>
                    choice.id !== 'local-models'
                        ? choice
                        : {
                              ...choice,
                              label: m.onboarding_local_models(),
                              description: nullableCopy(choice.description),
                          },
                ),
            };
        case 'confirm':
            if (isReview) {
                return {
                    ...prompt,
                    ...copy,
                    title: m.onboarding_review_title(),
                    question: m.onboarding_review_body(),
                    hint: null,
                    confirmLabel: m.onboarding_create_start(),
                    declineLabel: m.onboarding_review_folder(),
                    // On this Promptbook step both actions return to its folder. Keep Back as the only way back.
                    ...(prompt.canGoBack ? { hideDecline: true as const } : {}),
                };
            }
            return {
                ...prompt,
                ...copy,
                confirmLabel: onboardingCopy(prompt.confirmLabel),
                declineLabel: onboardingCopy(prompt.declineLabel),
            };
        case 'secret':
            return { ...prompt, ...copy, label: onboardingCopy(prompt.label) };
        case 'text': {
            if (!isIntro) return { ...prompt, ...copy };
            const emptyHint = prompt.attachments
                ? m.onboarding_project_intro_hint()
                : m.onboarding_project_intro_no_files_hint();
            return {
                ...prompt,
                ...copy,
                title: m.onboarding_project_intro_title(),
                question: m.onboarding_project_intro_question(),
                placeholder: m.onboarding_project_intro_example(),
                hint: prompt.hint === null || introHints.has(prompt.hint) ? emptyHint : copy.hint,
                projectIntro: true,
            };
        }
        case 'upload':
        case 'harness-login':
            return { ...prompt, ...copy };
    }
}
