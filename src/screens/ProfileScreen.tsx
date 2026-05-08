import React, { useCallback, useState } from 'react';
import { Text, StyleSheet, TextInput, Pressable, View, Alert, Modal } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { signOut } from 'firebase/auth';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import ScreenContainer from '../components/ScreenContainer';
import { font, scale } from '../utils/responsive';
import { trimToUtf8Bytes, utf8ByteLength } from '../utils/text';
import { UserProfile } from '../types';
import { ProfileService } from '../services/ProfileService';
import { useThemeMode } from '../context/ThemeContext';
import { auth } from '../services/firebase';
import { FirestoreMatchService } from '../services/FirestoreMatchService';

export default function ProfileScreen() {
  const { mode, toggleMode, colors } = useThemeMode();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [introDraft, setIntroDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastSubmitAt, setLastSubmitAt] = useState(0);
  const [saveMessage, setSaveMessage] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutConfirmVisible, setLogoutConfirmVisible] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      ProfileService.getProfile().then(next => {
        if (!mounted) {
          return;
        }
        setProfile(next);
        setIntroDraft(next.intro ?? '');
      });

      return () => {
        mounted = false;
      };
    }, [])
  );

  const handleSave = async () => {
    if (!profile) {
      return;
    }

    const now = Date.now();
    if (saving || now - lastSubmitAt < 2000) {
      return;
    }

    setSaving(true);
    setLastSubmitAt(now);
    setSaveMessage('');
    try {
      const saved = await ProfileService.saveProfile({
        ...profile,
        intro: introDraft.trim(),
      });
      setProfile(saved);
      setSaveMessage('已儲存變更。');
      Alert.alert('成功', '個人資料已儲存。戰績將由對戰系統自動結算。');
    } catch {
      setSaveMessage('儲存失敗，請稍後再試。');
      Alert.alert('儲存失敗', '請稍後再試。');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    if (!auth || loggingOut) {
      return;
    }
    setLogoutConfirmVisible(true);
  };

  const confirmLogout = async () => {
    if (!auth || loggingOut) {
      return;
    }
    setLoggingOut(true);
    try {
      ProfileService.clearProfileCache();
      FirestoreMatchService.invalidateCache();
      // Also clear native Google session so next login shows account picker.
      await GoogleSignin.revokeAccess().catch(() => undefined);
      await GoogleSignin.signOut().catch(() => undefined);
      await signOut(auth);
    } catch {
      Alert.alert('登出失敗', '請稍後再試。');
    } finally {
      setLoggingOut(false);
      setLogoutConfirmVisible(false);
    }
  };

  if (!profile) {
    return (
      <ScreenContainer contentStyle={styles.container}>
        <Text style={styles.item}>讀取個人資料中...</Text>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer contentStyle={styles.container}>
      <View style={styles.titleRow}>
        <Text style={[styles.title, { color: colors.text }]}>決鬥者面板</Text>
        <Pressable
          style={({ pressed }) => [styles.modeButton, { backgroundColor: colors.primary }, pressed && styles.pressablePressed]}
          onPress={() => void toggleMode()}
        >
          <Text style={[styles.modeButtonText, { color: colors.primaryText }]}>
            {mode === 'day' ? 'Dark Mode' : 'Light Mode'}
          </Text>
        </Pressable>
      </View>
      <Text style={[styles.item, { color: colors.text }]}>暱稱：{profile.displayName}</Text>
      <Text style={[styles.item, { color: colors.text }]}>戰力：{profile.powerLevel}</Text>

      <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>戰績（自動結算）</Text>
      <View style={[styles.recordCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.recordText, { color: colors.text }]}>勝利：{profile.win}</Text>
        <Text style={[styles.recordText, { color: colors.text }]}>平手：{profile.draw}</Text>
        <Text style={[styles.recordText, { color: colors.text }]}>惜敗：{profile.loss}</Text>
        <Text style={[styles.recordHint, { color: colors.textMuted }]}>
          對戰結果需雙方提交，系統確認後才會更新戰績。
        </Text>
      </View>
      <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>對戰記錄</Text>
      <View style={[styles.recordCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {(profile.battleHistory ?? []).length === 0 ? (
          <Text style={[styles.recordHint, { color: colors.textMuted }]}>尚未有對戰記錄。</Text>
        ) : (
          (profile.battleHistory ?? []).slice(0, 10).map((item) => (
            <Text key={`${item.id}-${item.createdAt}`} style={[styles.recordHint, { color: colors.text }]}>
              {new Date(item.createdAt).toLocaleDateString()}｜{item.mode}｜對 {item.againstName}｜
              {item.result === 'WIN' ? '勝' : item.result === 'LOSS' ? '敗' : '和'}｜
              {item.delta >= 0 ? `+${item.delta}` : item.delta}
            </Text>
          ))
        )}
      </View>

      <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>自我介紹</Text>
      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        placeholder="321 Go Shoot"
        placeholderTextColor={colors.textMuted}
        value={introDraft}
        onChangeText={(text) => setIntroDraft(trimToUtf8Bytes(text, 60))}
        multiline
      />
      <Text style={[styles.recordHint, { color: colors.textMuted }]}>上限：60 位元組（目前 {utf8ByteLength(introDraft)}/60）</Text>

      <Pressable
        style={({ pressed }) => [
          styles.saveButton,
          { backgroundColor: colors.primary },
          saving && styles.saveButtonDisabled,
          pressed && styles.pressablePressed,
        ]}
        onPress={handleSave}
      >
        <Text style={[styles.saveButtonText, { color: colors.primaryText }]}>{saving ? '儲存中...' : '儲存變更'}</Text>
      </Pressable>
      <Pressable
        style={({ pressed }) => [
          styles.logoutButton,
          {
            borderColor: mode === 'day' ? '#6b7280' : colors.border,
            backgroundColor: mode === 'day' ? '#e5e7eb' : colors.surfaceAlt,
          },
          loggingOut && styles.saveButtonDisabled,
          pressed && styles.pressablePressed,
        ]}
        onPress={handleLogout}
        disabled={loggingOut}
      >
        <Text style={[styles.logoutButtonText, { color: colors.text }]}>
          {loggingOut ? '登出中...' : '登出'}
        </Text>
      </Pressable>
      {saveMessage ? (
        <Text style={[styles.saveMessage, { color: saveMessage.includes('失敗') ? '#ef4444' : colors.textMuted }]}>
          {saveMessage}
        </Text>
      ) : null}
      <Modal
        visible={logoutConfirmVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLogoutConfirmVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>確認登出</Text>
            <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>確定要登出目前帳號？</Text>
            <View style={styles.modalActions}>
              <Pressable
                style={({ pressed }) => [
                  styles.modalActionButton,
                  { borderColor: colors.border, backgroundColor: colors.surfaceAlt },
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => setLogoutConfirmVisible(false)}
              >
                <Text style={[styles.modalActionText, { color: colors.text }]}>取消</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.modalActionButton,
                  { backgroundColor: colors.primary, borderColor: colors.primary },
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => void confirmLogout()}
                disabled={loggingOut}
              >
                <Text style={[styles.modalActionDangerText, { color: colors.primaryText }]}>
                  {loggingOut ? '登出中...' : '登出'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: {},
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: scale(12),
    gap: scale(10),
  },
  title: {
    color: '#d8f3ff',
    fontSize: font(24, 20, 30),
    fontWeight: '700',
  },
  modeButton: {
    minHeight: scale(34),
    borderRadius: 8,
    paddingHorizontal: scale(10),
    justifyContent: 'center',
    alignItems: 'center',
  },
  modeButtonText: {
    fontSize: font(11, 10, 13),
    fontWeight: '700',
  },
  item: {
    color: '#e5e7eb',
    fontSize: font(16, 14, 20),
    marginBottom: scale(8),
  },
  sectionTitle: {
    color: '#9aa5b1',
    fontSize: font(14, 12, 18),
    marginTop: scale(12),
    marginBottom: scale(8),
    fontWeight: '600',
  },
  recordCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: scale(12),
    gap: scale(6),
  },
  recordText: {
    fontSize: font(16, 14, 20),
    fontWeight: '700',
  },
  recordHint: {
    marginTop: scale(4),
    fontSize: font(12, 11, 15),
  },
  input: {
    backgroundColor: '#111827',
    borderColor: '#374151',
    borderWidth: 1,
    color: '#f9fafb',
    borderRadius: 12,
    paddingHorizontal: scale(14),
    paddingVertical: scale(12),
    fontSize: font(15, 13, 18),
    minHeight: scale(96),
    textAlignVertical: 'top',
  },
  saveButton: {
    backgroundColor: '#22d3ee',
    borderRadius: 12,
    minHeight: scale(52),
    justifyContent: 'center',
    paddingVertical: scale(14),
    paddingHorizontal: scale(12),
    marginTop: scale(16),
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveButtonText: {
    color: '#001219',
    fontWeight: '700',
    textAlign: 'center',
    fontSize: font(16, 14, 20),
  },
  logoutButton: {
    borderRadius: 12,
    minHeight: scale(48),
    borderWidth: 1,
    justifyContent: 'center',
    paddingVertical: scale(12),
    paddingHorizontal: scale(12),
    marginTop: scale(10),
  },
  logoutButtonText: {
    fontWeight: '700',
    textAlign: 'center',
    fontSize: font(15, 13, 18),
  },
  saveMessage: {
    marginTop: scale(8),
    fontSize: font(13, 12, 16),
    textAlign: 'center',
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    paddingHorizontal: scale(20),
  },
  modalCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: scale(16),
  },
  modalTitle: {
    fontSize: font(18, 16, 22),
    fontWeight: '700',
    marginBottom: scale(6),
  },
  modalSubtitle: {
    fontSize: font(14, 12, 18),
    marginBottom: scale(14),
  },
  modalActions: {
    flexDirection: 'row',
    gap: scale(10),
  },
  modalActionButton: {
    flex: 1,
    minHeight: scale(42),
    borderWidth: 1,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalActionText: {
    fontSize: font(14, 12, 17),
    fontWeight: '700',
  },
  modalActionDangerText: {
    fontSize: font(14, 12, 17),
    fontWeight: '700',
  },
  pressablePressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
});
