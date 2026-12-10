export const sessionKeys = {
    all: ['session'] as const,
    me: () => [...sessionKeys.all, 'me'] as const,
    profile: () => [...sessionKeys.all, 'profile'] as const,
};
