import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import ScreenContainer from '../components/ScreenContainer';
import { font, scale } from '../utils/responsive';
import { useThemeMode } from '../context/ThemeContext';
import { CURRENT_LEGAL_VERSION, LegalConsentService } from '../services/LegalConsentService';

type LegalConsentScreenProps = {
  onAccepted: () => void;
};

export default function LegalConsentScreen({ onAccepted }: LegalConsentScreenProps) {
  const { colors } = useThemeMode();
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleConfirm = async () => {
    if (!accepted || saving) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      await LegalConsentService.accept();
      onAccepted();
    } catch {
      setError('暫時無法儲存同意狀態，請稍後再試。');
    } finally {
      setSaving(false);
    }
  };

  const openExternalUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      setError('無法開啟連結，請稍後再試。');
    }
  };

  return (
    <ScreenContainer contentStyle={styles.container}>
      <Text style={[styles.title, { color: colors.text }]}>服務條款與隱私聲明</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>請先閱讀並同意，才可使用登入與約戰功能。</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>13-15 歲使用者請在監護人同意與陪同下使用本服務。</Text>
      <Text style={[styles.versionText, { color: colors.textMuted }]}>條款版本：v{CURRENT_LEGAL_VERSION}</Text>

      <View style={[styles.block, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.blockTitle, { color: colors.text }]}>使用條款重點</Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          1. 本平台只提供玩家間約戰資訊媒合，不介入任何線下交易、對戰、場地安排或金流往來。
        </Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          2. 用戶須自行確保發布內容與約戰行為合法，並自行承擔由其發文、開房、聊天、線下互動所產生的一切民事、刑事或行政責任。
        </Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          3. 因用戶開房資訊、線下邀約、糾紛、詐欺、侵權、違法行為或任何第三方行為所生爭議、損失或求償，平台與開發者不負連帶法律責任。
        </Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          4. 平台保留依規則刪除房間、限制帳號、調整功能、更新條款及配合依法調查之權利。
        </Text>
      </View>

      <View style={[styles.block, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.blockTitle, { color: colors.text }]}>隱私聲明重點</Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          1. 平台會處理登入識別資訊、稱號、房間資訊與必要使用紀錄，用於提供服務、安全維護與功能優化。
        </Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          2. 本服務含廣告與應用程式內購買（例如去廣告與會員），相關功能可能使用第三方服務（例如 Google）之識別資料與裝置資訊，實際處理方式依該第三方政策為準。
        </Text>
        <Text style={[styles.blockText, { color: colors.textMuted }]}>
          3. 你可依「刪除帳號說明」要求刪除帳號與關聯資料。
        </Text>
      </View>

      <View style={[styles.block, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.blockTitle, { color: colors.text }]}>完整文件連結</Text>
        <Pressable
          style={({ pressed }) => [styles.linkButton, { borderColor: colors.border }, pressed && styles.pressed]}
          onPress={() => void openExternalUrl('https://one-match-app-w0724.web.app/privacy.html')}
        >
          <Text style={[styles.linkText, { color: colors.primary }]}>查看完整隱私權政策</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.linkButton, { borderColor: colors.border }, pressed && styles.pressed]}
          onPress={() => void openExternalUrl('https://one-match-app-w0724.web.app/delete-account.html')}
        >
          <Text style={[styles.linkText, { color: colors.primary }]}>查看刪除帳號說明</Text>
        </Pressable>
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.checkboxRow,
          { borderColor: colors.border, backgroundColor: colors.surface },
          pressed && styles.pressed,
        ]}
        onPress={() => setAccepted((prev) => !prev)}
      >
        <View style={[styles.checkbox, { borderColor: colors.border, backgroundColor: accepted ? colors.primary : 'transparent' }]}>
          {accepted ? <Text style={[styles.checkboxTick, { color: colors.primaryText }]}>✓</Text> : null}
        </View>
        <Text style={[styles.checkboxText, { color: colors.text }]}>我已閱讀並同意上述服務條款與隱私聲明</Text>
      </Pressable>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <Pressable
        style={({ pressed }) => [
          styles.confirmButton,
          { backgroundColor: colors.primary },
          (!accepted || saving) && styles.disabled,
          pressed && styles.pressed,
        ]}
        disabled={!accepted || saving}
        onPress={() => void handleConfirm()}
      >
        <Text style={[styles.confirmButtonText, { color: colors.primaryText }]}>{saving ? '處理中...' : '同意並繼續'}</Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingBottom: scale(24),
  },
  title: {
    fontSize: font(24, 20, 30),
    fontWeight: '700',
    marginBottom: scale(6),
  },
  subtitle: {
    fontSize: font(13, 12, 16),
    marginBottom: scale(4),
  },
  versionText: {
    fontSize: font(12, 11, 14),
    marginBottom: scale(12),
  },
  block: {
    borderWidth: 1,
    borderRadius: 12,
    padding: scale(12),
    marginBottom: scale(10),
  },
  blockTitle: {
    fontSize: font(15, 13, 18),
    fontWeight: '700',
    marginBottom: scale(6),
  },
  blockText: {
    fontSize: font(12, 11, 15),
    lineHeight: font(18, 16, 21),
    marginBottom: scale(4),
  },
  linkButton: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: scale(10),
    paddingHorizontal: scale(12),
    marginBottom: scale(8),
  },
  linkText: {
    fontSize: font(13, 12, 16),
    fontWeight: '700',
  },
  checkboxRow: {
    borderWidth: 1,
    borderRadius: 12,
    padding: scale(10),
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(10),
    marginTop: scale(4),
  },
  checkbox: {
    width: scale(22),
    height: scale(22),
    borderWidth: 1,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxTick: {
    fontSize: font(13, 12, 16),
    fontWeight: '800',
  },
  checkboxText: {
    flex: 1,
    fontSize: font(13, 12, 16),
    fontWeight: '600',
  },
  confirmButton: {
    marginTop: scale(12),
    minHeight: scale(46),
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmButtonText: {
    fontSize: font(15, 13, 18),
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
  errorText: {
    marginTop: scale(8),
    color: '#ef4444',
    fontSize: font(12, 11, 15),
    fontWeight: '600',
  },
});

