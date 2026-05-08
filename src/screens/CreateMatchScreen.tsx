import React, { useCallback, useMemo, useState } from 'react';
import { Text, TextInput, Pressable, StyleSheet, Alert, View, Modal, Platform } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import ScreenContainer from '../components/ScreenContainer';
import { font, scale } from '../utils/responsive';
import { RootStackParamList } from '../types/navigation';
import { FirestoreMatchService } from '../services/FirestoreMatchService';
import { ProfileService } from '../services/ProfileService';
import { MembershipService } from '../services/MembershipService';
import { adEventType, createRewardedAd, isAdMobSupported, rewardedAdEventType, testRewardedId } from '../services/AdMobBridge';
import { useThemeMode } from '../context/ThemeContext';
import { nonVipDailyRoomLimitNotice } from '../utils/roomCreationLimit';
import { useMatchHubRegion } from '../context/RegionContext';
import { MATCH_REGION_LABEL, MATCH_REGION_ORDER, type MatchHubRegion } from '../constants/matchRegion';

type CreateMatchNavigationProp = NativeStackNavigationProp<RootStackParamList, 'CreateMatch'>;

const gameOptions = [
  { label: '爆旋陀螺', value: 'B' },
  { label: '遊戲王', value: 'Y' },
  { label: '寶可夢', value: 'P' },
  { label: '數碼暴龍', value: 'D' },
  { label: 'SWITCH', value: 'S' },
  { label: '其他', value: 'O' },
] as const;
const durationQuickOptions = ['1', '2', '4', '8', '12', '24'] as const;

function formatDateInput(date: Date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatTimeInput(date: Date) {
  const hour = `${date.getHours()}`.padStart(2, '0');
  const minute = `${date.getMinutes()}`.padStart(2, '0');
  return `${hour}:${minute}`;
}

function normalizeTimeInput(raw: string) {
  const digitsOnly = raw.replace(/[^0-9]/g, '').slice(0, 4);
  if (digitsOnly.length <= 2) {
    return digitsOnly;
  }
  return `${digitsOnly.slice(0, 2)}:${digitsOnly.slice(2)}`;
}

function normalizeDateInput(raw: string) {
  const digitsOnly = raw.replace(/[^0-9]/g, '').slice(0, 8);
  if (digitsOnly.length <= 4) {
    return digitsOnly;
  }
  if (digitsOnly.length <= 6) {
    return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4)}`;
  }
  return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4, 6)}-${digitsOnly.slice(6)}`;
}

function resolveBattleRange(date: string, startTime: string, endTime: string) {
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const startTimeValid = /^\d{2}:\d{2}$/.test(startTime);
  const endTimeValid = /^\d{2}:\d{2}$/.test(endTime);
  if (!dateValid || !startTimeValid || !endTimeValid) {
    return { error: '格式錯誤，日期用 YYYY-MM-DD，時間用 HH:mm' as const };
  }

  const startParsed = new Date(`${date}T${startTime}:00`);
  const endParsed = new Date(`${date}T${endTime}:00`);
  if (Number.isNaN(startParsed.getTime()) || Number.isNaN(endParsed.getTime())) {
    return { error: '約戰日期時間無效' as const };
  }

  const resolvedEnd = new Date(endParsed);
  // 若結束時間小於或等於開始時間，視為跨日（翌日結束）
  if (resolvedEnd.getTime() <= startParsed.getTime()) {
    resolvedEnd.setDate(resolvedEnd.getDate() + 1);
  }

  return { start: startParsed, end: resolvedEnd };
}

export default function CreateMatchScreen() {
  const { colors } = useThemeMode();
  const navigation = useNavigation<CreateMatchNavigationProp>();
  const { region: hubRegion, setRegion: persistHubRegion } = useMatchHubRegion();
  const [roomRegion, setRoomRegion] = useState<MatchHubRegion>(hubRegion);

  useFocusEffect(
    useCallback(() => {
      setRoomRegion(hubRegion);
    }, [hubRegion])
  );
  const [roomName, setRoomName] = useState('');
  const [locationName, setLocationName] = useState('');
  const [venueRules, setVenueRules] = useState('');
  const [customGameName, setCustomGameName] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [maxPlayers, setMaxPlayers] = useState('');
  const [durationHours, setDurationHours] = useState('');
  const [battleDate, setBattleDate] = useState(() => formatDateInput(new Date()));
  const [battleStartTime, setBattleStartTime] = useState(() => {
    return formatTimeInput(new Date());
  });
  const [battleEndTime, setBattleEndTime] = useState(() => {
    const inOneHour = new Date(Date.now() + 60 * 60 * 1000);
    return formatTimeInput(inOneHour);
  });
  const [selectedGameType, setSelectedGameType] = useState<(typeof gameOptions)[number]['value']>('B');
  const [submitting, setSubmitting] = useState(false);
  const [lastSubmitAt, setLastSubmitAt] = useState(0);
  const [adGateVisible, setAdGateVisible] = useState(false);
  const [adGateMessage, setAdGateMessage] = useState('');
  const [noticeVisible, setNoticeVisible] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [isCompetitive, setIsCompetitive] = useState(false);
  const [tournamentRules, setTournamentRules] = useState('');
  const rewardedAdUnitId =
    process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID && process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID.trim().length > 0
      ? process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID
      : testRewardedId;

  const showMessage = (title: string, message: string) => {
    setNoticeTitle(title);
    setNoticeMessage(message);
    setNoticeVisible(true);
  };

  const playersCount = Number(maxPlayers);
  const playerCountError = useMemo(() => {
    if (maxPlayers.trim().length === 0) {
      return '';
    }
    if (!Number.isFinite(playersCount)) {
      return '請輸入有效人數';
    }
    const maxCap = 64;
    if (playersCount > maxCap) {
      return `人數超出上限（最多 ${maxCap} 人）`;
    }
    if (playersCount < 2) {
      return '人數不能少於 2';
    }
    return '';
  }, [isCompetitive, maxPlayers, playersCount]);

  const canSubmit = useMemo(
    () =>
      roomName.trim().length > 0 &&
      locationName.trim().length > 0 &&
      Number.isFinite(playersCount) &&
      playersCount >= 2 &&
      playersCount <= 64 &&
      Number.isFinite(Number(durationHours)) &&
      Number(durationHours) >= 1 &&
      Number(durationHours) <= 24 &&
      battleDate.trim().length > 0 &&
      battleStartTime.trim().length > 0 &&
      battleEndTime.trim().length > 0 &&
      (selectedGameType !== 'O' || customGameName.trim().length > 0) &&
      (!isCompetitive || tournamentRules.trim().length > 0) &&
      roomPassword.trim().length <= 20 &&
      playerCountError.length === 0,
    [
      roomName,
      locationName,
      playersCount,
      playerCountError,
      durationHours,
      battleDate,
      battleStartTime,
      battleEndTime,
      selectedGameType,
      customGameName,
      isCompetitive,
      tournamentRules,
      roomPassword,
    ]
  );

  const durationError = useMemo(() => {
    if (durationHours.trim().length === 0) {
      return '';
    }
    const value = Number(durationHours);
    if (!Number.isFinite(value)) {
      return '請輸入有效時數';
    }
    if (value < 1) {
      return '房間時間不能少於 1 小時';
    }
    if (value > 24) {
      return '房間時間不能超過 24 小時';
    }
    return '';
  }, [durationHours]);

  const startTimeError = useMemo(() => {
    if (battleDate.trim().length === 0 || battleStartTime.trim().length === 0 || battleEndTime.trim().length === 0) {
      return '請輸入約戰日期與時間區間';
    }

    const range = resolveBattleRange(battleDate, battleStartTime, battleEndTime);
    if ('error' in range) {
      return range.error;
    }

    const now = new Date();
    now.setSeconds(0, 0);
    if (range.start.getTime() < now.getTime()) {
      return '約戰時間不能早於現在';
    }

    return '';
  }, [battleDate, battleStartTime, battleEndTime]);

  const handleCreateMatch = async () => {
    const now = Date.now();
    if (now - lastSubmitAt < 2000 || submitting) {
      return;
    }

    if (!Number.isFinite(playersCount) || maxPlayers.trim().length === 0) {
      Alert.alert('資料未完成', '請輸入人數上限（2-64）。');
      return;
    }

    if (playerCountError) {
      Alert.alert('人數設定錯誤', playerCountError);
      return;
    }

    if (!canSubmit) {
      if (startTimeError) {
        Alert.alert('資料未完成', startTimeError);
      } else if (durationHours.trim().length === 0 || durationError) {
        Alert.alert('資料未完成', durationError || '請輸入房間時間（1-24 小時）。');
      } else if (selectedGameType === 'O' && customGameName.trim().length === 0) {
        Alert.alert('資料未完成', '選擇其他時，請輸入遊戲名稱。');
      } else {
        Alert.alert('資料未完成', '請先輸入房名與地點。');
      }
      return;
    }

    setSubmitting(true);
    setLastSubmitAt(now);

    try {
      const profile = await ProfileService.getProfile();
      const membership = await MembershipService.getMembership(profile.uid);
      if (isCompetitive && !membership.vip) {
        showMessage('權限不足', '競技模式僅限決鬥者Plus建立。');
        return;
      }
      if (!membership.removeAds) {
        if (!isAdMobSupported) {
          showMessage('提示', 'Web 不支援真實 AdMob，請用手機 Development Build 測試。');
          return;
        }
        const watched = await new Promise<boolean>((resolve) => {
          const rewarded = createRewardedAd(rewardedAdUnitId);
          let earnedReward = false;
          setAdGateVisible(true);
          setAdGateMessage('廣告載入中...');

          const unsubscribeLoaded = rewarded.addAdEventListener(rewardedAdEventType.LOADED, () => {
            setAdGateMessage('廣告播放中，請完整觀看...');
            void rewarded.show();
          });
          const unsubscribeEarned = rewarded.addAdEventListener(rewardedAdEventType.EARNED_REWARD, () => {
            earnedReward = true;
          });
          const unsubscribeClosed = rewarded.addAdEventListener(adEventType.CLOSED, () => {
            unsubscribeLoaded();
            unsubscribeEarned();
            unsubscribeClosed();
            unsubscribeError();
            setAdGateVisible(false);
            resolve(earnedReward);
          });
          const unsubscribeError = rewarded.addAdEventListener(adEventType.ERROR, () => {
            unsubscribeLoaded();
            unsubscribeEarned();
            unsubscribeClosed();
            unsubscribeError();
            setAdGateVisible(false);
            Alert.alert('廣告播放失敗', '暫時無法載入廣告，請稍後再試。');
            resolve(false);
          });

          rewarded.load();
        });
        if (!watched) {
          Alert.alert('提示', '需完整觀看廣告才可建立房間。');
          return;
        }
      }
      const occupiedRoom = await FirestoreMatchService.getUserActiveRoom(profile.uid);
      if (occupiedRoom) {
        Alert.alert('無法創建', `你已在房間「${occupiedRoom.roomName}」中，請先離開房間。`);
        return;
      }

      const range = resolveBattleRange(battleDate, battleStartTime, battleEndTime);
      if ('error' in range) {
        Alert.alert('資料未完成', range.error);
        return;
      }

      const startTime = range.start.toISOString();
      const endTime = range.end.toISOString();
      await FirestoreMatchService.createMatch({
        hostId: profile.uid,
        hostName: profile.displayName,
        region: roomRegion,
        roomName,
        gameType: selectedGameType,
        customGameName,
        maxPlayers: Math.max(2, Math.min(64, playersCount)),
        durationHours: Math.max(1, Math.min(24, Number(durationHours))),
        locationName,
        venueRules,
        startTime,
        endTime,
        isCompetitive,
        tournamentRules,
        roomPassword,
      });

      showMessage('建立成功', `房間已發佈到${MATCH_REGION_LABEL[roomRegion]}約戰大廳。`);
      navigation.replace('MatchHub');
    } catch (error) {
      if (error instanceof Error && error.message === 'ROOM_LIMIT_REACHED') {
        const { title, message } = nonVipDailyRoomLimitNotice();
        showMessage(title, message);
      } else {
        showMessage('建立失敗', '請稍後再試。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.container}>
      <Text style={[styles.title, { color: colors.text }]}>創建房間</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>一般用戶每日最多 2 次，決鬥者Plus無限制（但同時僅可在一個房間中）</Text>

      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>遊戲類型</Text>
      <View style={styles.gameTypeRow}>
        {gameOptions.map(option => {
          const active = option.value === selectedGameType;
          return (
            <Pressable
              key={option.value}
              style={({ pressed }) => [
                styles.gameTypeChip,
                { backgroundColor: colors.surface, borderColor: colors.border },
                active && styles.gameTypeChipActive,
                active && { backgroundColor: colors.primary, borderColor: colors.primary },
                pressed && styles.pressablePressed,
              ]}
              onPress={() => setSelectedGameType(option.value)}
            >
              <Text style={[styles.gameTypeChipText, { color: colors.text }, active && styles.gameTypeChipTextActive, active && { color: colors.primaryText }]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {selectedGameType === 'O' ? (
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          placeholder="自訂遊戲名稱（例如：One Piece 卡牌）"
          placeholderTextColor={colors.textMuted}
          maxLength={30}
          value={customGameName}
          onChangeText={setCustomGameName}
        />
      ) : null}

      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>房間地區（與約戰大廳篩選一致）</Text>
      <View style={styles.modeRow}>
        {MATCH_REGION_ORDER.map(code => {
          const active = roomRegion === code;
          return (
            <Pressable
              key={code}
              style={({ pressed }) => [
                styles.modeChip,
                { backgroundColor: colors.surface, borderColor: colors.border },
                active && { backgroundColor: colors.primary, borderColor: colors.primary },
                pressed && styles.pressablePressed,
              ]}
              onPress={() => {
                setRoomRegion(code);
                persistHubRegion(code);
              }}
            >
              <Text style={[styles.modeChipText, { color: active ? colors.primaryText : colors.text }]}>
                {MATCH_REGION_LABEL[code]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>房間模式</Text>
      <View style={styles.modeRow}>
        <Pressable
          style={({ pressed }) => [
            styles.modeChip,
            { backgroundColor: colors.surface, borderColor: colors.border },
            !isCompetitive && { backgroundColor: colors.primary, borderColor: colors.primary },
            pressed && styles.pressablePressed,
          ]}
          onPress={() => setIsCompetitive(false)}
        >
          <Text style={[styles.modeChipText, { color: !isCompetitive ? colors.primaryText : colors.text }]}>一般約戰</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.modeChip,
            { backgroundColor: colors.surface, borderColor: colors.border },
            isCompetitive && { backgroundColor: colors.primary, borderColor: colors.primary },
            pressed && styles.pressablePressed,
          ]}
          onPress={() => setIsCompetitive(true)}
        >
          <Text style={[styles.modeChipText, { color: isCompetitive ? colors.primaryText : colors.text }]}>競技模式（決鬥者Plus）</Text>
        </Pressable>
      </View>
      {isCompetitive ? (
        <TextInput
          style={[styles.input, styles.multiLineInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          placeholder="競技規則（例如：單淘汰賽，每輪 BO3，決賽 BO5）"
          placeholderTextColor={colors.textMuted}
          maxLength={220}
          value={tournamentRules}
          onChangeText={setTournamentRules}
          multiline
          textAlignVertical="top"
        />
      ) : null}

      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        placeholder="房間名（例如：週末速戰 BO3）"
        placeholderTextColor={colors.textMuted}
        maxLength={30}
        value={roomName}
        onChangeText={setRoomName}
      />

      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        placeholder="地點（例如：商場卡店 / 社區中心）"
        placeholderTextColor={colors.textMuted}
        maxLength={50}
        value={locationName}
        onChangeText={setLocationName}
      />

      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>約戰日期與時段</Text>
      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }, startTimeError ? styles.inputError : undefined]}
        placeholder="日期（YYYY-MM-DD）"
        placeholderTextColor={colors.textMuted}
        value={battleDate}
        onChangeText={(text) => setBattleDate(normalizeDateInput(text))}
        keyboardType="number-pad"
        maxLength={10}
      />
      <View style={styles.timeRangeRow}>
        <TextInput
          style={[styles.input, styles.timeRangeInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }, startTimeError ? styles.inputError : undefined]}
          placeholder="開始時間"
          placeholderTextColor={colors.textMuted}
          value={battleStartTime}
          onChangeText={(text) => setBattleStartTime(normalizeTimeInput(text))}
          keyboardType="number-pad"
          maxLength={5}
        />
        <TextInput
          style={[styles.input, styles.timeRangeInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }, startTimeError ? styles.inputError : undefined]}
          placeholder="結束時間"
          placeholderTextColor={colors.textMuted}
          value={battleEndTime}
          onChangeText={(text) => setBattleEndTime(normalizeTimeInput(text))}
          keyboardType="number-pad"
          maxLength={5}
        />
      </View>
      {startTimeError ? <Text style={styles.errorText}>{startTimeError}</Text> : null}

      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }, durationError ? styles.inputError : undefined]}
        placeholder="房間持續時間（1-24 小時）"
        placeholderTextColor={colors.textMuted}
        keyboardType="number-pad"
        value={durationHours}
        onChangeText={(text) => {
          const sanitized = text.replace(/[^0-9]/g, '').slice(0, 2);
          setDurationHours(sanitized);
        }}
      />
      {durationError ? <Text style={styles.errorText}>{durationError}</Text> : null}
      <View style={styles.durationQuickRow}>
        {durationQuickOptions.map((hours) => {
          const active = durationHours === hours;
          return (
            <Pressable
              key={hours}
              style={({ pressed }) => [
                styles.durationQuickChip,
                { backgroundColor: colors.surface, borderColor: colors.border },
                active && styles.durationQuickChipActive,
                active && { backgroundColor: colors.primary, borderColor: colors.primary },
                pressed && styles.pressablePressed,
              ]}
              onPress={() => setDurationHours(hours)}
            >
              <Text style={[styles.durationQuickChipText, { color: colors.text }, active && styles.durationQuickChipTextActive, active && { color: colors.primaryText }]}>
                {hours}h
              </Text>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }, playerCountError ? styles.inputError : undefined]}
        placeholder="人數上限（2-64）"
        placeholderTextColor={colors.textMuted}
        keyboardType="number-pad"
        value={maxPlayers}
        onChangeText={(text) => {
          const sanitized = text.replace(/[^0-9]/g, '').slice(0, 2);
          setMaxPlayers(sanitized);
        }}
      />
      {playerCountError ? <Text style={styles.errorText}>{playerCountError}</Text> : null}

      <TextInput
        style={[styles.input, styles.multiLineInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        placeholder="場地規則（例如：禁飲食、請自備卡套）"
        placeholderTextColor={colors.textMuted}
        maxLength={120}
        value={venueRules}
        onChangeText={setVenueRules}
        multiline
        textAlignVertical="top"
      />
      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        placeholder="房間密碼（選填，最多 20 字）"
        placeholderTextColor={colors.textMuted}
        maxLength={20}
        value={roomPassword}
        onChangeText={setRoomPassword}
      />

      <Pressable
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: colors.primary },
          (!canSubmit || submitting) && styles.buttonDisabled,
          pressed && styles.pressablePressed,
        ]}
        onPress={handleCreateMatch}
      >
        <Text style={[styles.buttonText, { color: colors.primaryText }]}>{submitting ? '建立中...' : '建立房間'}</Text>
      </Pressable>
      <View pointerEvents={adGateVisible ? 'auto' : 'none'} style={[styles.overlayRoot, !adGateVisible && styles.overlayHidden]}>
        <View style={styles.overlayBackdrop}>
          <View style={[styles.overlayCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.overlayTitle, { color: colors.text }]}>建立前廣告</Text>
            <Text style={[styles.overlayDesc, { color: colors.textMuted }]}>完整觀看後才會建立房間。</Text>
            <Text style={[styles.overlayStatus, { color: colors.primary }]}>{adGateMessage}</Text>
          </View>
        </View>
      </View>
      <Modal
        visible={noticeVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setNoticeVisible(false)}
      >
        <View style={styles.overlayBackdrop}>
          <View style={[styles.overlayCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.overlayTitle, { color: colors.text }]}>{noticeTitle}</Text>
            <Text style={[styles.overlayDesc, { color: colors.textMuted }]}>{noticeMessage}</Text>
            <Pressable
              style={({ pressed }) => [
                styles.noticeOkButton,
                { backgroundColor: colors.primary },
                pressed && styles.pressablePressed,
              ]}
              onPress={() => setNoticeVisible(false)}
            >
              <Text style={[styles.noticeOkText, { color: colors.primaryText }]}>知道了</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: {},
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
  fieldLabel: {
    color: '#9aa5b1',
    fontSize: font(13, 12, 16),
    marginBottom: scale(8),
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
  multiLineInput: {
    minHeight: scale(96),
    paddingTop: scale(12),
  },
  timeRangeRow: {
    flexDirection: 'row',
    gap: scale(8),
  },
  timeRangeInput: {
    flex: 1,
    minWidth: 0,
  },
  inputError: {
    borderColor: '#ef4444',
    marginBottom: scale(8),
  },
  errorText: {
    color: '#fca5a5',
    fontSize: font(13, 12, 16),
    marginBottom: scale(12),
  },
  gameTypeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: scale(8),
    marginBottom: scale(20),
  },
  durationQuickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: scale(8),
    marginBottom: scale(16),
  },
  modeRow: {
    flexDirection: 'row',
    gap: scale(8),
    marginBottom: scale(12),
  },
  modeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    minHeight: scale(40),
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: scale(10),
  },
  modeChipText: {
    fontSize: font(13, 12, 16),
    fontWeight: '700',
  },
  durationQuickChip: {
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 999,
    paddingHorizontal: scale(12),
    paddingVertical: scale(8),
    backgroundColor: '#111827',
  },
  durationQuickChipActive: {
    backgroundColor: '#22d3ee',
    borderColor: '#22d3ee',
  },
  durationQuickChipText: {
    color: '#e5e7eb',
    fontSize: font(13, 12, 16),
    fontWeight: '600',
  },
  durationQuickChipTextActive: {
    color: '#001219',
  },
  gameTypeChip: {
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 999,
    paddingHorizontal: scale(12),
    paddingVertical: scale(8),
    backgroundColor: '#111827',
  },
  gameTypeChipActive: {
    backgroundColor: '#22d3ee',
    borderColor: '#22d3ee',
  },
  gameTypeChipText: {
    color: '#e5e7eb',
    fontSize: font(13, 12, 16),
    fontWeight: '600',
  },
  gameTypeChipTextActive: {
    color: '#001219',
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
    opacity: 0.55,
  },
  buttonText: {
    color: '#001219',
    fontWeight: '700',
    textAlign: 'center',
    fontSize: font(16, 14, 20),
  },
  overlayRoot: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  overlayHidden: {
    opacity: 0,
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: scale(20),
  },
  overlayCard: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: scale(16),
    alignItems: 'center',
  },
  overlayTitle: {
    fontSize: font(18, 16, 22),
    fontWeight: '700',
    marginBottom: scale(6),
  },
  overlayDesc: {
    fontSize: font(13, 12, 16),
    marginBottom: scale(8),
    textAlign: 'center',
  },
  overlayStatus: {
    fontSize: font(15, 13, 18),
    fontWeight: '700',
  },
  noticeOkButton: {
    width: '100%',
    minHeight: scale(42),
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: scale(4),
  },
  noticeOkText: {
    fontSize: font(14, 12, 17),
    fontWeight: '700',
  },
  pressablePressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
});
