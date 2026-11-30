import { screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { expectNoAxeViolations } from '../../testing/axe';
import { renderUi } from '../../testing/render';
import { SegmentedControl } from './segmented-control';

type Channel = 'off' | 'in-app' | 'email';

function Harness({ onChange }: { readonly onChange: (value: Channel) => void }) {
    const [value, setValue] = useState<Channel>('in-app');
    return (
        <SegmentedControl
            aria-label="Update waiting"
            value={value}
            onChange={(next) => {
                setValue(next);
                onChange(next);
            }}
            options={[
                { value: 'off', label: 'Off' },
                { value: 'in-app', label: 'In app', mark: 'default' },
                { value: 'email', label: 'Email' },
            ]}
        />
    );
}

describe('SegmentedControl', () => {
    it.each(['light', 'dark'] as const)('is a labelled radio group with the mark read out (%s)', async (theme) => {
        const { container } = renderUi(<Harness onChange={() => undefined} />, { theme });
        expect(screen.getByRole('radiogroup', { name: 'Update waiting' })).toBeTruthy();
        expect(screen.getByRole('radio', { name: 'In app (default)' })).toHaveProperty('checked', true);
        expect(screen.getByRole('radio', { name: 'Off' })).toHaveProperty('checked', false);
        await expectNoAxeViolations(container);
    });

    it('chooses by click and by arrow keys', async () => {
        const onChange = vi.fn();
        const { user } = renderUi(<Harness onChange={onChange} />);
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'In app (default)' }));
        await user.click(screen.getByText('Email'));
        expect(onChange).toHaveBeenLastCalledWith('email');
        expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Email' }));
        await user.keyboard('{ArrowLeft}');
        expect(onChange).toHaveBeenLastCalledWith('in-app');
        expect(screen.getByRole('radio', { name: 'In app (default)' })).toHaveProperty('checked', true);
    });

    it('does nothing while disabled', async () => {
        const onChange = vi.fn();
        const { user } = renderUi(
            <SegmentedControl
                aria-label="Show"
                value="all"
                disabled
                onChange={onChange}
                options={[
                    { value: 'all', label: 'All' },
                    { value: 'unread', label: 'Unread', count: 4 },
                ]}
            />,
        );
        await user.click(screen.getByText('Unread'));
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.getByRole('radio', { name: 'Unread 4' })).toHaveProperty('disabled', true);
    });
});
