import React, { useEffect, useMemo, useState } from 'react';
import { Text, Pressable, StyleSheet, Alert, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { getRedirectUrl, Prompt, type GoogleAuthRequestConfig } from 'expo-auth-session';
import { GoogleAuthProvider, signInWithCredential, signInWithPopup } from 'firebase/auth';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import Svg, { Path } from 'react-native-svg';
import Constants from 'expo-constants';
import ScreenContainer from '../components/ScreenContainer';
import { font, scale } from '../utils/responsive';
import { auth, isFirebaseConfigured } from '../services/firebase';
import { useThemeMode } from '../context/ThemeContext';
import { Platform } from 'react-native';

WebBrowser.maybeCompleteAuthSession();

function GoogleLogo() {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18">
      <Path
        fill="#4285F4"
        d="M17.64 9.2045c0-.638-.0573-1.2518-.1636-1.8409H9v3.4818h4.8436c-.2086 1.125-.8427 2.0782-1.7963 2.7155v2.2582h2.9082c1.7027-1.5682 2.6845-3.8773 2.6845-6.6146z"
      />
      <Path
        fill="#34A853"
        d="M9 18c2.43 0 4.4673-.8055 5.9564-2.1805l-2.9082-2.2582c-.8055.54-1.8368.8591-3.0482.8591-2.3441 0-4.3282-1.5832-5.0364-3.71H.9573v2.3327C2.4382 15.9832 5.4818 18 9 18z"
      />
      <Path
        fill="#FBBC05"
        d="M3.9636 10.71c-.18-.54-.2836-1.1168-.2836-1.71s.1036-1.17.2836-1.71V4.9573H.9573C.3477 6.1732 0 7.5477 0 9s.3477 2.8268.9573 4.0427L3.9636 10.71z"
      />
      <Path
        fill="#EA4335"
        d="M9 3.5795c1.3214 0 2.5077.4541 3.4405 1.3459l2.5814-2.5814C13.4636.8905 11.4264 0 9 0 5.4818 0 2.4382 2.0168.9573 4.9573L3.9636 7.29C4.6718 5.1632 6.6559 3.5795 9 3.5795z"
      />
    </Svg>
  );
}

export default function AuthScreen() {
  const { colors } = useThemeMode();
  const isExpoGo = Constants.appOwnership === 'expo';
  const [loggingInGoogle, setLoggingInGoogle] = useState(false);
  const expoProxyRedirectUri = useMemo(() => (isExpoGo ? getRedirectUrl() : ''), [isExpoGo]);

  const googleConfigError = useMemo(() => {
    const hasAnyGoogleClientId =
      Boolean(process.env.EXPO_PUBLIC_GOOGLE_EXPO_CLIENT_ID) ||
      Boolean(process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID) ||
      Boolean(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID) ||
      Boolean(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID);

    return hasAnyGoogleClientId ? '' : 'Google 登入未設定 Client ID';
  }, []);

  const googleAuthRequestConfig: Partial<GoogleAuthRequestConfig> = useMemo(() => {
    if (Platform.OS === 'web') {
      return {
        webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
        prompt: Prompt.SelectAccount,
        selectAccount: true,
      };
    }
    if (isExpoGo) {
      return {
        expoClientId: process.env.EXPO_PUBLIC_GOOGLE_EXPO_CLIENT_ID,
        webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
        androidClientId:
          process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ||
          process.env.EXPO_PUBLIC_GOOGLE_EXPO_CLIENT_ID ||
          process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
        iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
        redirectUri: expoProxyRedirectUri,
        prompt: Prompt.Consent,
        selectAccount: true,
        scopes: ['openid', 'profile', 'email'],
      };
    }
    return {
      androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
      iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
      webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      prompt: Prompt.Consent,
      selectAccount: true,
      scopes: ['openid', 'profile', 'email'],
    };
  }, [expoProxyRedirectUri, isExpoGo]);

  const [request, response, promptAsync] = Google.useAuthRequest(googleAuthRequestConfig);

  useEffect(() => {
    if (Platform.OS === 'web' || isExpoGo) {
      return;
    }
    GoogleSignin.configure({
      webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
      scopes: ['openid', 'profile', 'email'],
    });
  }, [isExpoGo]);

  useEffect(() => {
    if (!auth || !isFirebaseConfigured) {
      return;
    }
    if (response?.type === 'error') {
      const errorMessage =
        typeof response.error?.message === 'string' && response.error.message.trim().length > 0
          ? response.error.message
          : 'OAuth 流程失敗';
      const lower = errorMessage.toLowerCase();
      if (lower.includes('invalid_request') || lower.includes('400')) {
        Alert.alert(
          'Google 登入失敗（invalid_request）',
          isExpoGo
            ? `請確認 Google Console OAuth Client 設定包含正確 Redirect URI：\n${expoProxyRedirectUri}`
            : '請確認 Android OAuth Client 的 package name 與 SHA-1 正確，且已啟用 custom URI scheme。'
        );
      } else {
        Alert.alert('Google 登入失敗', errorMessage);
      }
      setLoggingInGoogle(false);
      return;
    }
    if (response?.type === 'dismiss' || response?.type === 'cancel') {
      setLoggingInGoogle(false);
      return;
    }
    if (response?.type !== 'success') {
      return;
    }
    const firebaseAuth = auth;
    const idToken =
      response.authentication?.idToken ||
      (typeof response.params?.id_token === 'string' ? response.params.id_token : '');
    const accessToken =
      response.authentication?.accessToken ||
      (typeof response.params?.access_token === 'string' ? response.params.access_token : '');
    if (!idToken && !accessToken) {
      Alert.alert('登入失敗', 'Google 登入未返回可用憑證（idToken/accessToken）。');
      setLoggingInGoogle(false);
      return;
    }

    const run = async () => {
      try {
        const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
        await signInWithCredential(firebaseAuth, credential);
      } catch {
        Alert.alert('登入失敗', 'Google 憑證驗證失敗，請稍後再試。');
      } finally {
        setLoggingInGoogle(false);
      }
    };
    void run();
  }, [response]);

  const handleGoogleLogin = async () => {
    if (!isFirebaseConfigured || !auth) {
      Alert.alert('Firebase 未設定', '請先填寫 EXPO_PUBLIC_FIREBASE_* 環境變數。');
      return;
    }
    if (googleConfigError) {
      Alert.alert('Google 登入未完成', '請先配置 EXPO_PUBLIC_GOOGLE_* Client ID。');
      return;
    }
    if (loggingInGoogle) {
      return;
    }
    setLoggingInGoogle(true);
    try {
      if (Platform.OS === 'web') {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        await signInWithPopup(auth, provider);
        return;
      }
      if (!isExpoGo) {
        try {
          await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
          // Force account picker on each login in native flow.
          await GoogleSignin.signOut().catch(() => undefined);
          const nativeResult = await GoogleSignin.signIn();
          const idToken =
            (nativeResult as { data?: { idToken?: string } })?.data?.idToken ||
            (nativeResult as { idToken?: string })?.idToken ||
            '';
          if (!idToken) {
            Alert.alert('登入失敗', 'Google 登入暫時失敗，請稍後再試。');
            setLoggingInGoogle(false);
            return;
          }
          const credential = GoogleAuthProvider.credential(idToken);
          await signInWithCredential(auth, credential);
          return;
        } catch (nativeError) {
          const message = nativeError instanceof Error ? nativeError.message : 'Google 登入失敗，請稍後再試。';
          const lower = message.toLowerCase();
          const isNativeConfigError =
            lower.includes('developer_error') || lower.includes('12500') || lower.includes('10');
          if (Platform.OS === 'android' && isNativeConfigError) {
            Alert.alert(
              '登入失敗',
              'Google 登入設定尚未完成。請稍後再試，若持續失敗請聯絡管理員。'
            );
            setLoggingInGoogle(false);
            return;
          }
          Alert.alert('登入失敗', message);
          setLoggingInGoogle(false);
          return;
        }
      }
      if (!request) {
        Alert.alert('請稍候', 'Google 登入初始化中，請再按一次。');
        setLoggingInGoogle(false);
        return;
      }
      await promptAsync({
        showInRecents: false,
        preferEphemeralSession: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '無法啟動 Google 登入流程。';
      Alert.alert('登入失敗', message);
      setLoggingInGoogle(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.container}>
      <View style={styles.heroArea}>
        <Text style={[styles.title, { color: colors.text }]}>決鬥者城市</Text>
        <Text style={[styles.subtitle, { color: colors.primary }]}>一站式遊戲約戰平台</Text>
      </View>

      <View style={[styles.authCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Pressable
          style={({ pressed }) => [styles.googleBrandButton, pressed && styles.pressablePressed]}
          onPress={handleGoogleLogin}
        >
          <View style={styles.googleBrandButtonContent}>
            <View style={styles.googleBrandLogoWrap}>
              <GoogleLogo />
            </View>
            <Text style={styles.googleBrandButtonText}>
              {loggingInGoogle ? 'Google 登入中...' : '使用 Google 帳號登入'}
            </Text>
          </View>
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            styles.secondaryButton,
            styles.disabledButton,
            { backgroundColor: colors.surfaceAlt, borderColor: colors.border },
            pressed && styles.pressablePressed,
          ]}
          disabled
        >
          <Text style={[styles.secondaryButtonText, { color: colors.textMuted }]}>Apple 帳號登入（6 月開放）</Text>
        </Pressable>

      </View>

      <View style={[styles.hintBadge, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
        <Text style={[styles.hintText, { color: colors.textMuted }]}>
          踏入決鬥者城市，開啟你的決鬥之路。
        </Text>
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
  },
  heroArea: {
    alignItems: 'center',
    marginBottom: scale(18),
  },
  title: {
    color: '#d8f3ff',
    fontSize: font(28, 22, 34),
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: scale(12),
  },
  subtitle: {
    color: '#9aa5b1',
    textAlign: 'center',
    marginBottom: scale(8),
    fontSize: font(15, 13, 18),
  },
  authCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: scale(14),
    marginBottom: scale(12),
  },
  googleBrandButton: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#dadce0',
    borderRadius: 12,
    minHeight: scale(52),
    justifyContent: 'center',
    paddingVertical: scale(14),
    paddingHorizontal: scale(12),
    marginBottom: scale(12),
  },
  googleBrandButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleBrandLogoWrap: {
    marginRight: scale(10),
  },
  googleBrandButtonText: {
    color: '#3c4043',
    fontWeight: '600',
    textAlign: 'center',
    fontSize: font(16, 14, 20),
  },
  secondaryButton: {
    backgroundColor: '#1f2937',
    borderWidth: 1,
    borderRadius: 12,
    minHeight: scale(52),
    justifyContent: 'center',
    paddingVertical: scale(14),
    paddingHorizontal: scale(12),
    marginBottom: scale(12),
  },
  secondaryButtonText: {
    color: '#e5e7eb',
    fontWeight: '600',
    textAlign: 'center',
    fontSize: font(16, 14, 20),
  },
  disabledButton: {
    opacity: 0.55,
  },
  pressablePressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  hintText: {
    textAlign: 'center',
    fontSize: font(12, 11, 14),
    lineHeight: font(17, 15, 20),
  },
  hintBadge: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: scale(12),
    paddingVertical: scale(8),
  },
});
