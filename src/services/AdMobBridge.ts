import { Platform } from 'react-native';
import * as NativeBridge from './AdMobBridge.native';
import * as WebBridge from './AdMobBridge.web';

const bridge = Platform.OS === 'web' ? WebBridge : NativeBridge;

export const isAdMobSupported = bridge.isAdMobSupported;
export const testRewardedId = bridge.testRewardedId;
export const adEventType = bridge.adEventType as {
  CLOSED: unknown;
  ERROR: unknown;
};
export const rewardedAdEventType = bridge.rewardedAdEventType as {
  LOADED: unknown;
  EARNED_REWARD: unknown;
};
export const initializeMobileAds = bridge.initializeMobileAds;
export const createRewardedAd = bridge.createRewardedAd as (rewardedAdUnitId: string) => {
  addAdEventListener: (type: unknown, listener: () => void) => () => void;
  load: () => void;
  show: () => Promise<void> | void;
};
