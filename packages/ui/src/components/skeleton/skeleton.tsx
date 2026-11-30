import { cx } from '../../internal/cx';

export interface SkeletonProps {
    readonly shape?: 'text' | 'block' | 'circle';
    /**
     * Sizing utilities matching the content it stands in for, so nothing shifts when that content arrives. They replace
     * the shape's default size rather than join it: two widths in one class list resolve by stylesheet order, not by
     * which came last, so a `w-16` next to the default `w-full` lost and pushed the row around it.
     */
    readonly className?: string;
}

const SHAPE_CLASSES = {
    text: 'rounded-small',
    block: 'rounded-control',
    circle: 'shrink-0 rounded-pill',
} as const;

const DEFAULT_SIZES = {
    text: 'h-4 w-full',
    block: 'h-24 w-full',
    circle: 'size-10',
} as const;

/**
 * A placeholder of fixed size, hidden from assistive technology; the container it fills sets `aria-busy` and the
 * loading announcement.
 */
export function Skeleton({ shape = 'text', className }: SkeletonProps) {
    return (
        <span
            aria-hidden="true"
            className={cx(
                'block max-w-full bg-(--skeleton-bg) motion-safe:animate-[ptbk-skeleton-pulse_var(--skeleton-period)_var(--ease-standard)_infinite]',
                SHAPE_CLASSES[shape],
                className ?? DEFAULT_SIZES[shape],
            )}
        />
    );
}
