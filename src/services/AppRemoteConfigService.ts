import { doc, getDoc } from 'firebase/firestore';
import type { AppRemoteConfigDoc, ResolvedAppRemoteConfig } from '../types/appRemoteConfig';
import { db, isFirebaseConfigured } from './firebase';
import Constants from 'expo-constants';

const DOC_PATH = ['AppRemoteConfig', 'app'] as const;

function defaultPlayStoreUrl(): string {
  const pkg = Constants.expoConfig?.android?.package ?? 'com.anonymous.onematchapp';
  return `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}`;
}

function resolveConfig(raw: AppRemoteConfigDoc | undefined): ResolvedAppRemoteConfig {
  return {
    maintenanceEnabled: Boolean(raw?.maintenanceEnabled),
    maintenanceMessage:
      typeof raw?.maintenanceMessage === 'string' && raw.maintenanceMessage.trim().length > 0
        ? raw.maintenanceMessage.trim()
        : '系統維護中，請稍後再試。',
    androidMinVersionCode: typeof raw?.androidMinVersionCode === 'number' ? raw.androidMinVersionCode : 0,
    androidSoftVersionCode: typeof raw?.androidSoftVersionCode === 'number' ? raw.androidSoftVersionCode : 0,
    iosMinBuild: typeof raw?.iosMinBuild === 'number' ? raw.iosMinBuild : 0,
    iosSoftBuild: typeof raw?.iosSoftBuild === 'number' ? raw.iosSoftBuild : 0,
    playStoreUrl:
      typeof raw?.playStoreUrl === 'string' && raw.playStoreUrl.trim().length > 0
        ? raw.playStoreUrl.trim()
        : defaultPlayStoreUrl(),
    appStoreUrl: typeof raw?.appStoreUrl === 'string' && raw.appStoreUrl.trim().length > 0 ? raw.appStoreUrl.trim() : '',
    forceUpdateMessage:
      typeof raw?.forceUpdateMessage === 'string' && raw.forceUpdateMessage.trim().length > 0
        ? raw.forceUpdateMessage.trim()
        : '請更新至最新版本以繼續使用。',
    softUpdateMessage:
      typeof raw?.softUpdateMessage === 'string' && raw.softUpdateMessage.trim().length > 0
        ? raw.softUpdateMessage.trim()
        : '已有新版本，建議更新以獲得最佳體驗。',
  };
}

export const AppRemoteConfigService = {
  /** 未配置 Firebase 或讀取失敗時「放行」，避免網路問題導致無法開啟 App */
  async fetch(): Promise<ResolvedAppRemoteConfig> {
    if (!isFirebaseConfigured || !db) {
      return resolveConfig(undefined);
    }
    try {
      const snap = await getDoc(doc(db, DOC_PATH[0], DOC_PATH[1]));
      if (!snap.exists()) {
        return resolveConfig(undefined);
      }
      return resolveConfig(snap.data() as AppRemoteConfigDoc);
    } catch {
      return resolveConfig(undefined);
    }
  },
};
