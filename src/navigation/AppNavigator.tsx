import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { NavigationContainer, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { HeaderBackButton } from '@react-navigation/elements';
import { signOut } from 'firebase/auth';
import AuthScreen from '../screens/AuthScreen';
import ProfileSetupScreen from '../screens/ProfileSetupScreen';
import MatchHubScreen from '../screens/MatchHubScreen';
import CreateMatchScreen from '../screens/CreateMatchScreen';
import ProfileScreen from '../screens/ProfileScreen';
import LegalConsentScreen from '../screens/LegalConsentScreen';
import RoomBattleScreen from '../screens/RoomBattleScreen';
import TournamentBracketScreen from '../screens/TournamentBracketScreen';
import { RootStackParamList } from '../types/navigation';
import { useAuth } from '../context/AuthContext';
import { auth, isFirebaseConfigured } from '../services/firebase';
import { useThemeMode } from '../context/ThemeContext';
import { LegalConsentService } from '../services/LegalConsentService';
import { AppRemoteConfigService } from '../services/AppRemoteConfigService';
import { getNativeBuildNumber } from '../utils/appBuildInfo';
import type { ResolvedAppRemoteConfig } from '../types/appRemoteConfig';
import MaintenanceScreen from '../screens/MaintenanceScreen';
import ForceUpdateScreen from '../screens/ForceUpdateScreen';
import SoftUpdateModal from '../components/SoftUpdateModal';

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  const { user, loading, hasProfile } = useAuth();
  const { colors } = useThemeMode();
  const [legalReady, setLegalReady] = useState(false);
  const [hasLegalConsent, setHasLegalConsent] = useState(false);
  const [resettingSessionForLegal, setResettingSessionForLegal] = useState(false);
  const [remoteConfig, setRemoteConfig] = useState<ResolvedAppRemoteConfig | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(true);
  const [softUpdateDismissed, setSoftUpdateDismissed] = useState(false);
  const appTheme = {
    ...DarkTheme,
    colors: {
      ...DarkTheme.colors,
      background: colors.background,
      card: colors.surface,
      primary: colors.primary,
      text: colors.text,
      border: colors.border,
    },
  };

  useEffect(() => {
    let mounted = true;
    const run = async () => {
      try {
        const accepted = await LegalConsentService.hasConsented();
        if (mounted) {
          setHasLegalConsent(accepted);
        }
      } finally {
        if (mounted) {
          setLegalReady(true);
        }
      }
    };
    void run();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const cfg = await AppRemoteConfigService.fetch();
      if (mounted) {
        setRemoteConfig(cfg);
        setRemoteLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const nativeBuild = useMemo(() => getNativeBuildNumber(), []);
  const remoteGate = useMemo(() => {
    if (!remoteConfig) {
      return { maintenance: false, forceUpdate: false, softUpdate: false };
    }
    if (remoteConfig.maintenanceEnabled) {
      return { maintenance: true, forceUpdate: false, softUpdate: false };
    }
    if (Platform.OS === 'web') {
      return { maintenance: false, forceUpdate: false, softUpdate: false };
    }
    if (Platform.OS === 'android') {
      const minV = remoteConfig.androidMinVersionCode;
      const softV = remoteConfig.androidSoftVersionCode;
      if (minV > 0 && nativeBuild < minV) {
        return { maintenance: false, forceUpdate: true, softUpdate: false };
      }
      if (softV > 0 && nativeBuild < softV) {
        return { maintenance: false, forceUpdate: false, softUpdate: true };
      }
      return { maintenance: false, forceUpdate: false, softUpdate: false };
    }
    if (Platform.OS === 'ios') {
      const minV = remoteConfig.iosMinBuild;
      const softV = remoteConfig.iosSoftBuild;
      if (minV > 0 && nativeBuild < minV) {
        return { maintenance: false, forceUpdate: true, softUpdate: false };
      }
      if (softV > 0 && nativeBuild < softV) {
        return { maintenance: false, forceUpdate: false, softUpdate: true };
      }
    }
    return { maintenance: false, forceUpdate: false, softUpdate: false };
  }, [remoteConfig, nativeBuild]);

  useEffect(() => {
    if (loading || !legalReady || hasLegalConsent || !user || !auth) {
      return;
    }

    let active = true;
    setResettingSessionForLegal(true);
    void signOut(auth)
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setResettingSessionForLegal(false);
        }
      });

    return () => {
      active = false;
    };
  }, [loading, legalReady, hasLegalConsent, user]);

  if (loading || !legalReady || resettingSessionForLegal || remoteLoading || !remoteConfig) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.background,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  if (remoteGate.maintenance) {
    return <MaintenanceScreen message={remoteConfig.maintenanceMessage} />;
  }

  if (remoteGate.forceUpdate) {
    return (
      <ForceUpdateScreen
        message={remoteConfig.forceUpdateMessage}
        playStoreUrl={remoteConfig.playStoreUrl}
        appStoreUrl={remoteConfig.appStoreUrl}
      />
    );
  }

  return (
    <>
    <NavigationContainer theme={appTheme}>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          animation: 'slide_from_right',
        }}
      >
        {!hasLegalConsent ? (
          <Stack.Screen
            name="LegalConsent"
            options={{ title: '服務條款與隱私聲明', headerBackVisible: false, gestureEnabled: false }}
          >
            {() => <LegalConsentScreen onAccepted={() => setHasLegalConsent(true)} />}
          </Stack.Screen>
        ) : !isFirebaseConfigured ? (
          <>
            <Stack.Screen name="Auth" component={AuthScreen} options={{ title: '登入' }} />
            <Stack.Screen
              name="ProfileSetup"
              component={ProfileSetupScreen}
              options={{ title: '設定決鬥者稱號' }}
            />
            <Stack.Screen name="MatchHub" component={MatchHubScreen} options={{ title: '' }} />
            <Stack.Screen
              name="CreateMatch"
              component={CreateMatchScreen}
              options={{ title: '' }}
            />
            <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: '' }} />
            <Stack.Screen name="RoomBattle" component={RoomBattleScreen} options={{ title: '房內對戰中心' }} />
            <Stack.Screen name="TournamentBracket" component={TournamentBracketScreen} options={{ title: '競技淘汰賽' }} />
          </>
        ) : !user ? (
          <Stack.Screen name="Auth" component={AuthScreen} options={{ title: '登入' }} />
        ) : !hasProfile ? (
          <Stack.Screen
            name="ProfileSetup"
            component={ProfileSetupScreen}
            options={{
              title: '設定決鬥者稱號',
              headerLeft: () => (
                <HeaderBackButton
                  tintColor={colors.text}
                  onPress={() => {
                    if (auth) {
                      void signOut(auth);
                    }
                  }}
                />
              ),
            }}
          />
        ) : (
          <>
            <Stack.Screen name="MatchHub" component={MatchHubScreen} options={{ title: '' }} />
            <Stack.Screen
              name="CreateMatch"
              component={CreateMatchScreen}
              options={{ title: '' }}
            />
            <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: '' }} />
            <Stack.Screen name="RoomBattle" component={RoomBattleScreen} options={{ title: '房內對戰中心' }} />
            <Stack.Screen name="TournamentBracket" component={TournamentBracketScreen} options={{ title: '競技淘汰賽' }} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
    <SoftUpdateModal
      visible={remoteGate.softUpdate && !softUpdateDismissed}
      message={remoteConfig.softUpdateMessage}
      playStoreUrl={remoteConfig.playStoreUrl}
      appStoreUrl={remoteConfig.appStoreUrl}
      colors={colors}
      onDismiss={() => setSoftUpdateDismissed(true)}
    />
    </>
  );
}
