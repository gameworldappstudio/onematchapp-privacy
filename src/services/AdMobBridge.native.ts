import mobileAds, {
  AdEventType,
  RewardedAd,
  RewardedAdEventType,
  TestIds,
} from 'react-native-google-mobile-ads';

export const isAdMobSupported = true;
export const testRewardedId = TestIds.REWARDED;
export const adEventType = AdEventType;
export const rewardedAdEventType = RewardedAdEventType;

let initialized = false;

export async function initializeMobileAds() {
  if (initialized) {
    return;
  }
  await mobileAds().initialize();
  initialized = true;
}

export function createRewardedAd(rewardedAdUnitId: string) {
  const unitId = rewardedAdUnitId.trim().length > 0 ? rewardedAdUnitId : TestIds.REWARDED;
  return RewardedAd.createForAdRequest(unitId, {
    requestNonPersonalizedAdsOnly: true,
  });
}
