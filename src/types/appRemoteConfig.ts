/** Firestore `AppRemoteConfig/app` 欄位（皆可選，缺省由 App 端給預設） */
export type AppRemoteConfigDoc = {
  maintenanceEnabled?: boolean;
  maintenanceMessage?: string;
  /** Android：低於此 versionCode 則阻擋使用（強制更新） */
  androidMinVersionCode?: number;
  /** Android：低於此且已達 min 時顯示可關閉的更新提示 */
  androidSoftVersionCode?: number;
  /** iOS：低於此 build 則強制更新 */
  iosMinBuild?: number;
  iosSoftBuild?: number;
  playStoreUrl?: string;
  appStoreUrl?: string;
  forceUpdateMessage?: string;
  softUpdateMessage?: string;
};

export type ResolvedAppRemoteConfig = {
  maintenanceEnabled: boolean;
  maintenanceMessage: string;
  androidMinVersionCode: number;
  androidSoftVersionCode: number;
  iosMinBuild: number;
  iosSoftBuild: number;
  playStoreUrl: string;
  appStoreUrl: string;
  forceUpdateMessage: string;
  softUpdateMessage: string;
};
