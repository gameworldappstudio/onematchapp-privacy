import React from 'react';
import { Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { font, scale } from '../utils/responsive';
import type { ThemeColors } from '../context/ThemeContext';

type Props = {
  visible: boolean;
  message: string;
  playStoreUrl: string;
  appStoreUrl: string;
  colors: ThemeColors;
  onDismiss: () => void;
};

export default function SoftUpdateModal({ visible, message, playStoreUrl, appStoreUrl, colors, onDismiss }: Props) {
  const url = Platform.OS === 'ios' ? appStoreUrl || playStoreUrl : playStoreUrl;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.title, { color: colors.text }]}>發現新版本</Text>
          <Text style={[styles.body, { color: colors.textMuted }]}>{message}</Text>
          <Pressable
            style={({ pressed }) => [
              styles.primary,
              { backgroundColor: colors.primary },
              pressed && { opacity: 0.88 },
            ]}
            onPress={() => {
              if (url) {
                void Linking.openURL(url);
              }
            }}
          >
            <Text style={[styles.primaryText, { color: colors.primaryText }]}>前往更新</Text>
          </Pressable>
          <Pressable style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.7 }]} onPress={onDismiss}>
            <Text style={[styles.secondaryText, { color: colors.textMuted }]}>稍後再說</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    paddingHorizontal: scale(24),
  },
  card: {
    borderRadius: scale(16),
    borderWidth: 1,
    padding: scale(22),
  },
  title: {
    fontSize: font(18, 17, 20),
    fontWeight: '800',
    marginBottom: scale(10),
    textAlign: 'center',
  },
  body: {
    fontSize: font(14, 13, 16),
    lineHeight: font(21, 20, 24),
    marginBottom: scale(20),
    textAlign: 'center',
  },
  primary: {
    paddingVertical: scale(12),
    borderRadius: scale(12),
    alignItems: 'center',
    marginBottom: scale(10),
  },
  primaryText: {
    fontSize: font(16, 15, 18),
    fontWeight: '700',
  },
  secondary: {
    paddingVertical: scale(10),
    alignItems: 'center',
  },
  secondaryText: {
    fontSize: font(14, 13, 16),
    fontWeight: '600',
  },
});
