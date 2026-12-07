import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { FeedbackLauncher } from './feedback-launcher';

describe('FeedbackLauncher', () => {
    it('is a labelled button pinned to the corner that opens the reporter', async () => {
        const onOpen = vi.fn();
        render(<FeedbackLauncher label="Feedback" onOpen={onOpen} className="max-xl:hidden" />);
        const button = screen.getByRole('button', { name: 'Feedback' });
        expect(button.className).toContain('fixed');
        expect(button.className).toContain('max-xl:hidden');
        // On body, so no transformed or blurred ancestor can pin it anywhere but the viewport.
        expect(button.parentElement).toBe(document.body);
        await userEvent.click(button);
        expect(onOpen).toHaveBeenCalledOnce();
    });
});
