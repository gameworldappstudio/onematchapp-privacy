import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** 目前原生建置編號（Android: versionCode；iOS: CFBundleVersion），Web 回傳大數字略過版本門檻 */
export function getNativeBuildNumber(): number {
  if (Platform.OS === 'web') {
    return 999_999;
  }
  const native = Application.nativeBuildVersion;
  if (native != null && String(native).length > 0) {
    const n = parseInt(String(native), 10);
    if (Number.isFinite(n)) {
      return n;
    }
  }
  const androidCode = Constants.expoConfig?.android?.versionCode;
  if (typeof androidCode === 'number') {
    return androidCode;
  }
  const iosBuild = Constants.expoConfig?.ios?.buildNumber;
  if (typeof iosBuild === 'string') {
    const n = parseInt(iosBuild, 10);
    if (Number.isFinite(n)) {
      return n;
    }
  }
  return 1;
}
