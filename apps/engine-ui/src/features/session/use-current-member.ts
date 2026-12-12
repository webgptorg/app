import type { MemberId, OrgId, Permission, Role } from '@ptbk/engine-api';
import { useSuspenseQuery } from '@tanstack/react-query';

import { useEngineApi } from '../../app/engine-api-context';
import { isDefaultMemberDisplayName, memberDisplayName } from './member-display-name';
import { knownPermissions } from './permissions';
import { meQueryOptions } from './session-queries';

export interface CurrentMember {
    readonly memberId: MemberId;
    readonly displayName: string;
    readonly isDefaultName: boolean;
    readonly orgId: OrgId;
    /** For display only. Code decides by `permissions` (through `usePermissions()`), never by role. */
    readonly roleLabel: Role;
    readonly permissions: ReadonlySet<Permission>;
}

export function useCurrentMember(): CurrentMember {
    const { data } = useSuspenseQuery(meQueryOptions(useEngineApi()));
    return {
        memberId: data.memberId,
        displayName: memberDisplayName(data),
        isDefaultName: isDefaultMemberDisplayName(data),
        orgId: data.orgId,
        roleLabel: data.role,
        permissions: knownPermissions(data.permissions),
    };
}
