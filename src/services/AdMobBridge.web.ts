export const isAdMobSupported = false;
export const testRewardedId = '';

export const adEventType = {
  CLOSED: 'CLOSED',
  ERROR: 'ERROR',
} as const;

export const rewardedAdEventType = {
  LOADED: 'LOADED',
  EARNED_REWARD: 'EARNED_REWARD',
} as const;

export async function initializeMobileAds() {
  return;
}

export function createRewardedAd(_rewardedAdUnitId: string) {
  return {
    addAdEventListener: (_type: unknown, _listener: () => void) => () => undefined,
    load: () => undefined,
    show: () => undefined,
  };
}
