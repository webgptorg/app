import { useState } from 'react';

import type { GalleryEntry } from '../../gallery-entry';
import { SegmentedControl } from './segmented-control';

function SegmentedDemo() {
    const [filter, setFilter] = useState<'all' | 'unread'>('all');
    const [channel, setChannel] = useState<'off' | 'in-app' | 'email'>('email');
    return (
        <div className="flex flex-col items-start gap-4">
            <SegmentedControl
                aria-label="Show"
                size="sm"
                value={filter}
                onChange={setFilter}
                options={[
                    { value: 'all', label: 'All' },
                    { value: 'unread', label: 'Unread', count: 3 },
                ]}
            />
            <SegmentedControl
                aria-label="Project offline"
                value={channel}
                onChange={setChannel}
                options={[
                    { value: 'off', label: 'Off' },
                    { value: 'in-app', label: 'In app' },
                    { value: 'email', label: 'Email', mark: 'default' },
                ]}
            />
            <SegmentedControl
                aria-label="Disabled"
                value="in-app"
                disabled
                onChange={() => undefined}
                options={[
                    { value: 'off', label: 'Off' },
                    { value: 'in-app', label: 'In app' },
                ]}
            />
        </div>
    );
}

export const segmentedControlGallery: GalleryEntry = {
    id: 'segmented-control',
    title: 'Segmented control',
    render: () => <SegmentedDemo />,
};
