// How long Saffron stays unlocked with nothing done, in minutes, or 'never' for no such time.
export const autoLockChoices = [1, 5, 15, 30, 60, 240, 'never'] as const

export type AutoLock = (typeof autoLockChoices)[number]
