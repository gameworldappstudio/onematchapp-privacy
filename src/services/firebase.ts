import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  Auth,
  initializeAuth,
  getAuth,
  getReactNativePersistence,
  GoogleAuthProvider,
  OAuthProvider,
} from 'firebase/auth';
import { Firestore, getFirestore } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

/**
 * 以 Expo + Firebase Spark Plan 為前提：
 * - 所有敏感鍵值請改用 app.config.ts / EAS Secrets 注入。
 * - 這裡先提供可運行的本地初始化骨架。
 */
const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
};

const requiredConfigValues = [
  firebaseConfig.apiKey,
  firebaseConfig.authDomain,
  firebaseConfig.projectId,
  firebaseConfig.appId,
];

export const isFirebaseConfigured = requiredConfigValues.every(value => value.trim().length > 0);

const hasInitializedApp = getApps().length > 0;
const app = isFirebaseConfigured ? (hasInitializedApp ? getApp() : initializeApp(firebaseConfig)) : null;

const canUseNativePersistence = Platform.OS !== 'web';

function createAuth(): Auth | null {
  if (!app) {
    return null;
  }
  if (hasInitializedApp) {
    return getAuth(app);
  }

  if (canUseNativePersistence) {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  }
  return getAuth(app);
}

export const auth: Auth | null = createAuth();
export const db: Firestore | null = app ? getFirestore(app) : null;

// 先準備好三種登入 Provider（後續步驟接 UI + Token Flow）。
export const googleProvider = isFirebaseConfigured ? new GoogleAuthProvider() : null;
export const appleProvider = isFirebaseConfigured ? new OAuthProvider('apple.com') : null;

if (!isFirebaseConfigured) {
  // 讓 UI 可先預覽，避免 Web 因 Firebase key 未配置直接白屏。
  console.warn('Firebase 未完成配置：目前為預覽模式，登入與資料功能暫停。');
}

export default app;
