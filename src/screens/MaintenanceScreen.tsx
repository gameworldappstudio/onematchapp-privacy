import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { font, scale } from '../utils/responsive';
import { useThemeMode } from '../context/ThemeContext';

type Props = {
  message: string;
};

export default function MaintenanceScreen({ message }: Props) {
  const { colors } = useThemeMode();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.center}>
        <Text style={[styles.emoji]}>🔧</Text>
        <Text style={[styles.title, { color: colors.text }]}>維護中</Text>
        <Text style={[styles.body, { color: colors.textMuted }]}>{message}</Text>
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
  },
});
