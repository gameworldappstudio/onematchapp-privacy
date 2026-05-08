import React, { useState } from 'react';
import { Text, TextInput, Pressable, StyleSheet } from 'react-native';
import ScreenContainer from '../components/ScreenContainer';
import { font, scale } from '../utils/responsive';
import { ProfileService, validateDisplayName } from '../services/ProfileService';
import { useThemeMode } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

export default function ProfileSetupScreen() {
  const { colors } = useThemeMode();
  const { refreshProfileStatus } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState('');
  const validation = validateDisplayName(displayName);

  return (
    <ScreenContainer contentStyle={styles.container}>
      <Text style={[styles.title, { color: colors.text }]}>先設定決鬥者稱號</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>完成後先寫入 Users 表，再進入主頁</Text>

      <TextInput
        placeholder="輸入你的決鬥者稱號"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        value={displayName}
        onChangeText={(text) => {
          setDisplayName(text);
          setFormMessage('');
        }}
        maxLength={16}
      />
      {(validation !== 'ok' && displayName.trim().length > 0) || formMessage ? (
        <Text style={styles.errorText}>
          {formMessage ||
            (validation === 'too_long'
              ? '名字上限為 16 位。'
              : validation === 'invalid_char'
                ? '名字只可使用中文、英文字母與數字，不可含符號。'
                : '請先輸入決鬥者稱號。')}
        </Text>
      ) : null}

      <Pressable
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: colors.primary },
          saving && styles.buttonDisabled,
          pressed && styles.pressablePressed,
        ]}
        onPress={async () => {
          if (saving) {
            return;
          }
          const trimmed = displayName.trim();
          const validation = validateDisplayName(trimmed);
          if (validation === 'empty') {
            setFormMessage('請先輸入決鬥者稱號。');
            return;
          }
          if (validation === 'too_long') {
            setFormMessage('名字上限為 16 位。');
            return;
          }
          if (validation === 'invalid_char') {
            setFormMessage('名字只可使用中文、英文字母與數字，不可含符號。');
            return;
          }
          setSaving(true);
          setFormMessage('');
          try {
            await ProfileService.setDisplayName(trimmed);
            try {
              await refreshProfileStatus();
            } catch {
              // 名字寫入成功時，不因狀態刷新偶發失敗阻塞進入大廳
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : 'unknown_error';
            const messageMap: Record<string, string> = {
              NAME_TAKEN: '名字已被其他玩家使用，請換一個。',
              NAME_EMPTY: '請先輸入決鬥者稱號。',
              NAME_TOO_LONG: '名字上限為 16 位。',
              NAME_INVALID_CHAR: '名字只可使用中文、英文字母與數字，不可含符號。',
            };
            setFormMessage(messageMap[message] ?? `無法寫入 Firebase：${message}`);
          } finally {
            setSaving(false);
          }
        }}
      >
        <Text style={[styles.buttonText, { color: colors.primaryText }]}>{saving ? '儲存中...' : '儲存並進入大廳'}</Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
  },
  title: {
    color: '#d8f3ff',
    fontSize: font(24, 20, 30),
    fontWeight: '700',
    marginBottom: scale(8),
  },
  subtitle: {
    color: '#9aa5b1',
    fontSize: font(14, 12, 18),
    marginBottom: scale(24),
  },
  input: {
    backgroundColor: '#111827',
    borderColor: '#374151',
    borderWidth: 1,
    color: '#f9fafb',
    borderRadius: 12,
    paddingHorizontal: scale(14),
    paddingVertical: scale(14),
    fontSize: font(16, 14, 20),
    marginBottom: scale(16),
    minHeight: scale(52),
  },
  button: {
    backgroundColor: '#22d3ee',
    borderRadius: 12,
    minHeight: scale(52),
    justifyContent: 'center',
    paddingVertical: scale(14),
    paddingHorizontal: scale(12),
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#001219',
    fontWeight: '700',
    textAlign: 'center',
    fontSize: font(16, 14, 20),
  },
  pressablePressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  errorText: {
    color: '#f87171',
    fontSize: font(13, 12, 16),
    marginTop: -scale(8),
    marginBottom: scale(12),
    fontWeight: '600',
  },
});
