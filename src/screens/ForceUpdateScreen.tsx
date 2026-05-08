import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Platform } from 'react-native';
import { font, scale } from '../utils/responsive';
import { useThemeMode } from '../context/ThemeContext';

type Props = {
  message: string;
  playStoreUrl: string;
  appStoreUrl: string;
};

export default function ForceUpdateScreen({ message, playStoreUrl, appStoreUrl }: Props) {
  const { colors } = useThemeMode();
  const url = Platform.OS === 'ios' ? appStoreUrl || playStoreUrl : playStoreUrl;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.center}>
        <Text style={styles.emoji}>📲</Text>
        <Text style={[styles.title, { color: colors.text }]}>請更新 App</Text>
        <Text style={[styles.body, { color: colors.textMuted }]}>{message}</Text>
        <Pressable
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: colors.primary },
            pressed && { opacity: 0.88 },
          ]}
          onPress={() => {
            if (url) {
              void Linking.openURL(url);
            }
          }}
          disabled={!url}
        >
          <Text style={[styles.buttonText, { color: colors.primaryText }]}>前往商店更新</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  center: {
    flex: 1,
    paddingHorizontal: scale(28),
    justifyContent: 'center',
    alignItems: 'center',
  },
  emoji: {
    fontSize: font(48, 40, 56),
    marginBottom: scale(16),
  },
  title: {
    fontSize: font(22, 20, 26),
    fontWeight: '800',
    marginBottom: scale(12),
    textAlign: 'center',
  },
  body: {
    fontSize: font(15, 14, 17),
    lineHeight: font(22, 20, 26),
    textAlign: 'center',
    marginBottom: scale(28),
  },
  button: {
    paddingVertical: scale(14),
    paddingHorizontal: scale(28),
    borderRadius: scale(12),
    minWidth: scale(200),
    alignItems: 'center',
  },
  buttonText: {
    fontSize: font(16, 15, 18),
    fontWeight: '700',
  },
});
