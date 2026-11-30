import { useId } from 'react';

import { cx } from '../../internal/cx';

export interface SegmentedOption<V extends string> {
    readonly value: V;
    readonly label: string;
    /**
     * A word about this option, such as "default": a small dot after the label, and the word itself for screen readers.
     * Say what the dot means somewhere on the screen.
     */
    readonly mark?: string | undefined;
    /** A quiet number after the label, e.g. how many are unread; part of the option's name. */
    readonly count?: number | undefined;
}

export interface SegmentedControlProps<V extends string> {
    readonly options: readonly SegmentedOption<V>[];
    readonly value: V;
    readonly onChange: (value: V) => void;
    readonly 'aria-label'?: string | undefined;
    readonly 'aria-labelledby'?: string | undefined;
    readonly 'aria-describedby'?: string | undefined;
    readonly disabled?: boolean | undefined;
    /** `sm` for a filter in a toolbar, `md` beside a setting's label. */
    readonly size?: 'sm' | 'md';
    readonly className?: string | undefined;
}

/** The label with its count and mark as words; undefined when the label alone says it all. */
function accessibleName(option: SegmentedOption<string>): string | undefined {
    if (option.count === undefined && option.mark === undefined) return undefined;
    const count = option.count === undefined ? '' : ` ${String(option.count)}`;
    const mark = option.mark === undefined ? '' : ` (${option.mark})`;
    return `${option.label}${count}${mark}`;
}

const SIZE_CLASSES = { sm: 'h-7 px-2.5 text-xs', md: 'h-8 px-3 text-sm' } as const;

/**
 * Two to four exclusive choices side by side, that apply at once: a filter, or a setting's few values. Native radios,
 * so Tab enters the group at the chosen one and the arrow keys move and choose, as in any radio group.
 */
export function SegmentedControl<V extends string>({
    options,
    value,
    onChange,
    disabled = false,
    size = 'md',
    className,
    ...aria
}: SegmentedControlProps<V>) {
    const name = useId();
    return (
        <div
            role="radiogroup"
            aria-label={aria['aria-label']}
            aria-labelledby={aria['aria-labelledby']}
            aria-describedby={aria['aria-describedby']}
            aria-disabled={disabled || undefined}
            className={cx(
                // Equal segments, each as wide as the widest label, so the choice never shifts as it changes.
                'inline-grid max-w-full auto-cols-fr grid-flow-col gap-0.5 rounded-control border border-(--segmented-border) bg-(--segmented-track) p-0.5',
                disabled && 'opacity-60',
                className,
            )}
        >
            {options.map((option) => (
                <label
                    key={option.value}
                    className={cx(
                        'relative inline-flex items-center justify-center gap-1 rounded-small font-medium whitespace-nowrap select-none',
                        'text-(--segmented-text) has-checked:bg-(--segmented-selected-bg) has-checked:text-(--segmented-selected-text) has-checked:shadow-subtle',
                        'has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-(--color-focus)',
                        'motion-safe:transition-[background-color,color,box-shadow] motion-safe:duration-(--motion-state)',
                        disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:text-(--segmented-text-hover)',
                        SIZE_CLASSES[size],
                    )}
                >
                    <input
                        type="radio"
                        name={name}
                        value={option.value}
                        checked={option.value === value}
                        disabled={disabled}
                        aria-label={accessibleName(option)}
                        onChange={() => {
                            onChange(option.value);
                        }}
                        className="sr-only"
                    />
                    <span>{option.label}</span>
                    {option.count === undefined ? null : (
                        <span className="text-(--segmented-count) tabular-nums">{option.count}</span>
                    )}
                    {/* In the corner, outside the label's width, so controls with the mark on different options line up. */}
                    {option.mark === undefined ? null : (
                        <span
                            aria-hidden="true"
                            className="absolute end-1 top-1 size-1 rounded-pill bg-(--segmented-mark)"
                        />
                    )}
                </label>
            ))}
        </div>
    );
}
