import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, Alert, Modal, Platform, ScrollView, TextInput } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { FirestoreMatchService } from '../services/FirestoreMatchService';
import { MatchRoom } from '../types';
import { RootStackParamList } from '../types/navigation';
import ScreenContainer from '../components/ScreenContainer';
import LocationPinIcon from '../components/LocationPinIcon';
import { font, scale } from '../utils/responsive';
import { ProfileService } from '../services/ProfileService';
import { MembershipService, MembershipState } from '../services/MembershipService';
import { BillingService } from '../services/BillingService';
import { syncGooglePlayEntitlements } from '../services/StoreEntitlementService';
import {
  adEventType,
  createRewardedAd,
  initializeMobileAds,
  isAdMobSupported,
  rewardedAdEventType,
  testRewardedId,
} from '../services/AdMobBridge';
import { useThemeMode } from '../context/ThemeContext';
import { useMatchHubRegion } from '../context/RegionContext';
import { MATCH_REGION_LABEL, normalizeMatchRegion, type MatchHubRegion } from '../constants/matchRegion';
import { nonVipDailyRoomLimitReached, nonVipDailyRoomLimitNotice } from '../utils/roomCreationLimit';

type MatchHubNavigationProp = NativeStackNavigationProp<RootStackParamList, 'MatchHub'>;
type TimeFilter = 'ALL' | 'STARTED' | 'NOT_STARTED';

const ENABLE_REAL_IAP = process.env.EXPO_PUBLIC_ENABLE_REAL_IAP === 'true';

export default function MatchHubScreen() {
  const { colors, mode } = useThemeMode();
  const { region, cycleRegion } = useMatchHubRegion();
  /** 與列表篩選一致：顯示「香港」時僅香港房間、「台灣」時僅台灣房間 */
  const hubRegionLabel = MATCH_REGION_LABEL[region];
  const vipGold = mode === 'day' ? '#f2b705' : '#fbbf24';
  const vipGoldText = mode === 'day' ? '#2b1800' : '#1f1300';
  const [matches, setMatches] = useState<MatchRoom[]>([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const [currentUserId, setCurrentUserId] = useState('');
  const [currentUserName, setCurrentUserName] = useState('');
  const [selectedGameType, setSelectedGameType] = useState<'ALL' | MatchRoom['gameType']>('ALL');
  const [selectedTimeFilter, setSelectedTimeFilter] = useState<TimeFilter>('ALL');
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);
  const [deleteConfirmRoomId, setDeleteConfirmRoomId] = useState<string | null>(null);
  const [vipVisible, setVipVisible] = useState(false);
  const [purchasing, setPurchasing] = useState<'removeAds' | 'vip' | null>(null);
  const [membership, setMembership] = useState<MembershipState>({ removeAds: false, vipExpireAt: null, vip: false });
  const [vipUserMap, setVipUserMap] = useState<Record<string, boolean>>({});
  const [roomDetail, setRoomDetail] = useState<MatchRoom | null>(null);
  const [roomDetailVisible, setRoomDetailVisible] = useState(false);
  const [kickingUserId, setKickingUserId] = useState<string | null>(null);
  const [detailModalBlockedUntil, setDetailModalBlockedUntil] = useState(0);
  const [adGateVisible, setAdGateVisible] = useState(false);
  const [adGateMessage, setAdGateMessage] = useState('');
  const [noticeVisible, setNoticeVisible] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [passwordPromptVisible, setPasswordPromptVisible] = useState(false);
  const [passwordPromptRoom, setPasswordPromptRoom] = useState<MatchRoom | null>(null);
  const [passwordDraft, setPasswordDraft] = useState('');
  const navigation = useNavigation<MatchHubNavigationProp>();
  const lastVipPurchaseTxRef = useRef<number | null>(null);
  const subscriptionNoticePrimedRef = useRef(false);
  const rewardedAdUnitId =
    process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID && process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID.trim().length > 0
      ? process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID
      : testRewardedId;

  const showMessage = (title: string, message: string) => {
    setNoticeTitle(title);
    setNoticeMessage(message);
    setNoticeVisible(true);
  };

  const fetchMatches = useCallback(async (options?: { forceRefresh?: boolean }) => {
    setLoading(true);
    try {
      const profile = await ProfileService.getProfile();
      setCurrentUserId(profile.uid);
      setCurrentUserName(profile.displayName.trim());
      const admin = await FirestoreMatchService.isCurrentUserAdmin();
      setIsAdminUser(admin);

      let membershipBeforePlaySync: MembershipState | null = null;
      if (ENABLE_REAL_IAP && Platform.OS === 'android') {
        try {
          membershipBeforePlaySync = await MembershipService.getMembership(profile.uid);
          const playSync = await syncGooglePlayEntitlements(profile.uid, {
            lastVipPurchaseTransactionDate: lastVipPurchaseTxRef.current,
          });
          if (playSync.vipPurchaseTransactionDate != null) {
            lastVipPurchaseTxRef.current = playSync.vipPurchaseTransactionDate;
          }
          const before = membershipBeforePlaySync;
          const after = playSync.membership;

          if (subscriptionNoticePrimedRef.current) {
            if (playSync.subscriptionSuspended && before.vip && !after.vip) {
              showMessage(
                '訂閱付款未完成',
                'Google Play 顯示你的決鬥者Plus 訂閱目前暫停（常見原因：付款方式失敗）。請到 Google Play 的「付款與訂閱」更新付款方式或完成待處理交易。'
              );
            } else if (!playSync.subscriptionSuspended && before.vip && !after.vip && playSync.subscriptionInactive) {
              showMessage(
                '訂閱已取消 / 已到期',
                '目前裝置上查不到有效的決鬥者Plus 訂閱。若你已取消或未續訂，權益會跟著調整；若你認為是誤判，請到 Google Play 重新訂閱或聯絡客服。'
              );
            } else if (!before.vip && after.vip) {
              showMessage('訂閱已生效', '決鬥者Plus 訂閱狀態已同步為有效。');
            } else if (playSync.subscriptionRenewed) {
              showMessage('續訂成功', '決鬥者Plus 已完成續訂（已從 Google Play 同步）。');
            } else if (playSync.autoRenewTurnedOff && after.vip) {
              showMessage(
                '已關閉自動續訂',
                'Google Play 顯示此訂閱的自動續訂已關閉：你可能仍可使用到目前計費週期結束；之後若要繼續，請在 Google Play 重新開啟或重新訂閱。'
              );
            }
          } else {
            subscriptionNoticePrimedRef.current = true;
          }
        } catch {
          // Play 同步失敗不阻斷約戰列表載入
        }
      }

      const data = await FirestoreMatchService.getOpenMatches({ forceRefresh: options?.forceRefresh, region });
      const currentMembership = await MembershipService.getMembership(profile.uid);
      setMembership(currentMembership);
      const allUserIds = data.flatMap(room => [room.hostId, ...room.participantIds]);
      const userVipMap = await MembershipService.getVipHostMap(allUserIds);
      setVipUserMap(userVipMap);
      setMatches(data);
    } catch {
      showMessage('錯誤', '無法獲取約戰列表');
    } finally {
      setLoading(false);
    }
  }, [region]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: currentUserName.length > 0 ? currentUserName : ' ',
    });
  }, [navigation, currentUserName]);

  useFocusEffect(
    useCallback(() => {
      void fetchMatches();
    }, [fetchMatches])
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (roomDetailVisible) {
      return;
    }
    const timeout = setTimeout(() => {
      setRoomDetail(null);
    }, 220);
    return () => clearTimeout(timeout);
  }, [roomDetailVisible]);

  useEffect(() => {
    if (!isAdMobSupported) {
      return;
    }
    void initializeMobileAds();
  }, []);

  const handleJoinMatch = async (room: MatchRoom, roomPassword?: string) => {
    if (room.currentPlayers >= room.maxPlayers) {
      showMessage('提示', '已滿房');
      return;
    }

    if (busyRoomId) {
      return;
    }

    setBusyRoomId(room.id);
    try {
      const profile = await ProfileService.getProfile();
      const result = await FirestoreMatchService.joinMatch(room.id, profile.uid, profile.displayName, profile.intro ?? '', roomPassword);
      if (result.ok) {
        showMessage('成功', '加入房間成功！');
        await fetchMatches({ forceRefresh: true });
        return;
      }

      const reasonText: Record<NonNullable<typeof result.reason>, string> = {
        not_found: '房間不存在。',
        closed: '房間已關閉。',
        expired: '房間已過期。',
        already_joined: '你已在此房間中。',
        full: '房間已滿員。',
        occupied_in_other_room: '你已在其他房間中，請先離開目前房間。',
        banned: '你已被禁止進入該房間',
        wrong_password: '密碼錯誤，請重新輸入。',
      };
      showMessage('加入失敗', result.reason ? reasonText[result.reason] : '請稍後再試。');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleDeleteMatch = async (room: MatchRoom) => {
    if (busyRoomId) {
      return;
    }

    setBusyRoomId(room.id);
    try {
      const profile = await ProfileService.getProfile();
      const result = await FirestoreMatchService.deleteMatch(room.id, profile.uid);
      if (result.ok) {
        showMessage('成功', room.hostId === profile.uid ? '房間已刪除。' : '管理員已刪除該房間。');
        await fetchMatches({ forceRefresh: true });
      } else {
        showMessage('刪除失敗', result.reason === 'not_host' ? '只有房主或管理員可刪除房間。' : '房間不存在。');
      }
    } finally {
      setBusyRoomId(null);
      setDeleteConfirmRoomId(null);
    }
  };

  const handleLeaveMatch = async (room: MatchRoom) => {
    if (busyRoomId) {
      return;
    }

    setBusyRoomId(room.id);
    try {
      const profile = await ProfileService.getProfile();
      const result = await FirestoreMatchService.leaveMatch(room.id, profile.uid);
      if (result.ok) {
        showMessage('成功', '已離開房間。');
        await fetchMatches({ forceRefresh: true });
      } else {
        const reasonText: Record<NonNullable<typeof result.reason>, string> = {
          not_found: '房間不存在。',
          host_cannot_leave: '房主不能離開房間，請改用刪除房間。',
          not_in_room: '你不在此房間中。',
        };
        showMessage('離開失敗', result.reason ? reasonText[result.reason] : '請稍後再試。');
      }
    } catch {
      showMessage('離開失敗', '暫時無法離開房間，請稍後再試。');
    } finally {
      setBusyRoomId(null);
    }
  };

  const gameTypeLabel: Record<MatchRoom['gameType'], string> = {
    B: '爆旋陀螺',
    Y: '遊戲王',
    P: '寶可夢',
    D: '數碼暴龍',
    S: 'SWITCH',
    O: '其他',
  };

  const filterOptions: Array<{ label: string; value: 'ALL' | MatchRoom['gameType'] }> = [
    { label: '全部', value: 'ALL' },
    { label: '爆旋', value: 'B' },
    { label: '寶可夢', value: 'P' },
    { label: '數碼', value: 'D' },
    { label: '遊戲王', value: 'Y' },
    { label: 'Switch', value: 'S' },
    { label: '其他', value: 'O' },
  ];
  const timeFilterOptions: Array<{ label: string; value: TimeFilter }> = [
    { label: '全部時段', value: 'ALL' },
    { label: '已開始', value: 'STARTED' },
    { label: '未開始', value: 'NOT_STARTED' },
  ];

  const filteredMatches = useMemo(
    () => {
      const filtered = matches.filter(
        room => {
          const startMs = new Date(room.startTime).getTime();
          const endMs = new Date(room.endTime).getTime();
          if (nowMs >= endMs) {
            return false;
          }
          if (selectedGameType !== 'ALL' && room.gameType !== selectedGameType) {
            return false;
          }
          if (selectedTimeFilter === 'STARTED') {
            return nowMs >= startMs;
          }
          if (selectedTimeFilter === 'NOT_STARTED') {
            return nowMs < startMs;
          }
          return true;
        }
      );
      return filtered.sort((a, b) => {
        const aVip = vipUserMap[a.hostId] ? 1 : 0;
        const bVip = vipUserMap[b.hostId] ? 1 : 0;
        if (aVip !== bVip) {
          return bVip - aVip;
        }
        // VIP 與非 VIP 群組內，皆以約戰開始時間由早到晚排序（最早最頂）
        return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
      });
    },
    [matches, selectedGameType, selectedTimeFilter, nowMs, vipUserMap]
  );

  const formatLiveStatus = (room: MatchRoom) => {
    const start = new Date(room.startTime).getTime();
    const end = new Date(room.endTime).getTime();
    if (nowMs < start) {
      return `將於 ${new Date(room.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 開始`;
    }
    if (nowMs >= end) {
      return '已結束';
    }

    const remain = end - nowMs;
    const totalSeconds = Math.floor(remain / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `剩餘 ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  const handlePurchase = async (product: 'removeAds' | 'vip') => {
    if (!currentUserId || purchasing) {
      return;
    }
    const alreadyBought = product === 'removeAds' ? membership.removeAds : membership.vip;
    if (alreadyBought) {
      return;
    }

    setPurchasing(product);
    try {
      const result = await BillingService.purchaseMembership(currentUserId, product);
      setMembership(result.membership);
      try {
        await fetchMatches({ forceRefresh: true });
      } catch {
        // 購買已成功時，不應因列表刷新失敗而改成失敗提示。
      }
      // 避免刷新期間讀到舊的遠端資料，導致剛購買成功按鈕被短暫覆蓋。
      setMembership(result.membership);
      showMessage(
        '購買成功',
        product === 'vip'
          ? '已啟用決鬥者Plus（Google Play 月費訂閱，會自動續訂；也可在 Play 商店管理訂閱）。'
          : '已啟用去廣告。'
      );
    } catch (error) {
      const code = error instanceof Error ? error.message : 'IAP_UNKNOWN_ERROR';
      const messageMap: Record<string, string> = {
        IAP_DISABLED: '內購未啟用，目前為測試購買模式。',
        IAP_NOT_SUPPORTED_ON_WEB: 'Web 暫不支援原生內購，請在手機測試。',
        IAP_PRODUCT_NOT_CONFIGURED: '內購商品尚未配置，請先設定 product id。',
        IAP_PROVIDER_NOT_WIRED: '內購 SDK 骨架已接上，待串接商店交易流程。',
      };
      showMessage('購買失敗', messageMap[code] ?? '暫時無法完成購買，請稍後再試。');
    } finally {
      setPurchasing(null);
    }
  };

  const vipExpiryText = membership.vipExpireAt
    ? new Date(membership.vipExpireAt).toLocaleDateString()
    : '';

  const getRoomGameName = (room: MatchRoom) =>
    room.gameType === 'O' && room.customGameName?.trim().length ? room.customGameName : gameTypeLabel[room.gameType];

  const handleOpenRoomDetail = (room: MatchRoom) => {
    if (Date.now() < detailModalBlockedUntil) {
      return;
    }
    setRoomDetail(room);
    setRoomDetailVisible(true);
  };

  const handleCloseRoomDetail = () => {
    // Prevent close tap from immediately re-opening via underlying room card press.
    setDetailModalBlockedUntil(Date.now() + 300);
    setRoomDetailVisible(false);
  };

  const handleRoomDetailModalHidden = () => setRoomDetail(null);

  const doKickPlayer = async (room: MatchRoom, targetUserId: string) => {
    if (!currentUserId || kickingUserId) {
      return;
    }
    setKickingUserId(targetUserId);
    try {
      const result = await FirestoreMatchService.kickParticipant(room.id, currentUserId, targetUserId);
      if (!result.ok) {
        const reasonText: Record<NonNullable<typeof result.reason>, string> = {
          not_found: '房間不存在。',
          not_host: '只有房主可以踢人。',
          cannot_kick_host: '不能踢出房主。',
          target_not_in_room: '該玩家已不在房間。',
        };
        Alert.alert('請出失敗', result.reason ? reasonText[result.reason] : '請稍後再試。');
        return;
      }
      showMessage('完成', '已請出該玩家，並禁止再次進入此房間。');
      await fetchMatches({ forceRefresh: true });
      const refreshed = await FirestoreMatchService.getOpenMatches({ region });
      const latestRoom = refreshed.find(item => item.id === room.id) ?? null;
      setRoomDetail(latestRoom);
    } finally {
      setKickingUserId(null);
    }
  };

  const handleOpenCreateMatch = async () => {
    try {
      const profile = await ProfileService.getProfile({ forceRefresh: true });
      const membership = await MembershipService.getMembership(profile.uid);
      if (nonVipDailyRoomLimitReached(profile, membership)) {
        const { title, message } = nonVipDailyRoomLimitNotice();
        showMessage(title, message);
        return;
      }
      const occupiedRoom = await FirestoreMatchService.getUserActiveRoom(profile.uid);
      if (occupiedRoom) {
        showMessage('無法創建', `你已在房間「${occupiedRoom.roomName}」中，請先離開房間。`);
        return;
      }
      navigation.navigate('CreateMatch');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown_error';
      showMessage('暫時無法開房', `請稍後再試（${message}）`);
    }
  };

  const handleKickPlayer = (room: MatchRoom, targetUserId: string) => {
    const targetName = room.participantNames[targetUserId] ?? '該';
    if (Platform.OS === 'web') {
      const confirmed = typeof window !== 'undefined'
        ? window.confirm(`你確定把 ${targetName} 玩家踢出並禁止進入房間?`)
        : false;
      if (confirmed) {
        void doKickPlayer(room, targetUserId);
      }
      return;
    }
    Alert.alert(
      '確認請出',
      `你確定把 ${targetName} 玩家踢出並禁止進入房間?`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定',
          style: 'destructive',
          onPress: () => {
            void doKickPlayer(room, targetUserId);
          },
        },
      ]
    );
  };

  const playRewardedAd = async () => {
    if (!isAdMobSupported) {
      showMessage('提示', 'Web 不支援真實 AdMob，請用手機 Development Build 測試。');
      return false;
    }
    setAdGateVisible(true);
    setAdGateMessage('廣告載入中...');

    return new Promise<boolean>((resolve) => {
      const rewarded = createRewardedAd(rewardedAdUnitId);
      let earnedReward = false;
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      let unsubscribeLoaded: () => void = () => {};
      let unsubscribeEarned: () => void = () => {};
      let unsubscribeClosed: () => void = () => {};
      let unsubscribeError: () => void = () => {};

      const cleanup = () => {
        unsubscribeLoaded();
        unsubscribeEarned();
        unsubscribeClosed();
        unsubscribeError();
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
      };

      const settle = (ok: boolean, options?: { showError?: boolean; message?: string }) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        setAdGateVisible(false);
        if (!ok && options?.showError) {
          showMessage('廣告播放失敗', options.message ?? '暫時無法載入廣告，請稍後再試。');
        }
        resolve(ok);
      };

      unsubscribeLoaded = rewarded.addAdEventListener(rewardedAdEventType.LOADED, () => {
        setAdGateMessage('廣告播放中，請完整觀看...');
        void rewarded.show();
      });
      unsubscribeEarned = rewarded.addAdEventListener(rewardedAdEventType.EARNED_REWARD, () => {
        earnedReward = true;
      });
      unsubscribeClosed = rewarded.addAdEventListener(adEventType.CLOSED, () => {
        settle(earnedReward);
      });
      unsubscribeError = rewarded.addAdEventListener(adEventType.ERROR, () => {
        settle(false, { showError: true });
      });

      timeoutId = setTimeout(() => {
        settle(false, { showError: true, message: '廣告載入逾時，請稍後再試。' });
      }, 15000);

      rewarded.load();
    });
  };

  const handleJoinMatchWithAd = async (room: MatchRoom, roomPassword?: string) => {
    if (room.currentPlayers >= room.maxPlayers) {
      return;
    }
    if (room.hasPassword && !(roomPassword ?? '').trim()) {
      setPasswordPromptRoom(room);
      setPasswordDraft('');
      setPasswordPromptVisible(true);
      return;
    }
    if (membership.removeAds) {
      await handleJoinMatch(room, roomPassword);
      return;
    }
    const watched = await playRewardedAd();
    if (!watched) {
      showMessage('提示', '需完整觀看廣告才可加入房間。');
      return;
    }
    await handleJoinMatch(room, roomPassword);
  };

  return (
    <ScreenContainer contentStyle={styles.container} scrollable={false}>
      <View style={styles.headerRow}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>🔥 約戰大廳</Text>
        <Pressable
          style={({ pressed }) => [
            styles.regionButton,
            { backgroundColor: colors.surfaceAlt, borderColor: colors.border },
            pressed && styles.pressablePressed,
          ]}
          onPress={cycleRegion}
          accessibilityRole="button"
          accessibilityLabel={`目前地區 ${hubRegionLabel}，點擊切換`}
        >
          <LocationPinIcon size={font(18, 16, 20)} color={colors.primary} />
          <Text style={[styles.regionButtonText, { color: colors.text }]}>{hubRegionLabel}</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.vipButton,
            { backgroundColor: vipGold },
            membership.vip && styles.vipButtonDisabled,
            pressed && styles.pressablePressed,
          ]}
          onPress={() => setVipVisible(true)}
        >
          <Text style={[styles.vipButtonText, { color: vipGoldText }]}>決鬥者Plus</Text>
        </Pressable>
      </View>
      <View style={styles.quickActions}>
        <Pressable
          style={({ pressed }) => [styles.quickActionPrimary, { backgroundColor: colors.primary }, pressed && styles.pressablePressed]}
          onPress={() => void handleOpenCreateMatch()}
        >
          <Text style={[styles.quickActionPrimaryText, { color: colors.primaryText }]}>創建房間</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.quickActionSecondary, { backgroundColor: colors.surfaceAlt }, pressed && styles.pressablePressed]}
          onPress={() => navigation.navigate('Profile')}
        >
          <Text style={[styles.quickActionSecondaryText, { color: colors.text }]}>決鬥者面板</Text>
        </Pressable>
      </View>
      <View style={[styles.quickActionsDivider, { backgroundColor: colors.border }]} />
      <View style={styles.lobbyFilterSection}>
        <View style={[styles.safetyNoticeCard, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
          <Text style={[styles.safetyNoticeText, { color: colors.textMuted }]}>
            安全提醒：注意個人安全，線下約戰建議在公開場所進行。
          </Text>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.categoryScrollView, styles.categoryScroll]}
          contentContainerStyle={styles.categoryRow}
        >
          {filterOptions.map(option => {
            const active = option.value === selectedGameType;
            return (
              <Pressable
                key={option.value}
                style={({ pressed }) => [
                  styles.filterChip,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                  active && styles.filterChipActive,
                  active && { backgroundColor: colors.primary, borderColor: colors.primary },
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => setSelectedGameType(option.value)}
              >
                <Text style={[styles.filterChipText, { color: colors.text }, active && styles.filterChipTextActive, active && { color: colors.primaryText }]}>{option.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={styles.timeRow}>
          {timeFilterOptions.map(option => {
            const active = option.value === selectedTimeFilter;
            return (
              <Pressable
                key={option.value}
                style={({ pressed }) => [
                  styles.filterChip,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                  active && styles.filterChipActive,
                  active && { backgroundColor: colors.primary, borderColor: colors.primary },
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => setSelectedTimeFilter(option.value)}
              >
                <Text style={[styles.filterChipText, { color: colors.text }, active && styles.filterChipTextActive, active && { color: colors.primaryText }]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <FlatList
        data={filteredMatches}
        keyExtractor={(item) => item.id}
        refreshing={loading}
        onRefresh={fetchMatches}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            目前沒有{MATCH_REGION_LABEL[region]}地區的房間，做第一個發起的人吧！
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable
            style={({ pressed }) => [
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.cardPressed,
            ]}
            onPress={() => handleOpenRoomDetail(item)}
          >
            <View style={styles.cardHeader}>
              <Text
                style={[
                  styles.roomName,
                  { color: colors.text },
                  vipUserMap[item.hostId] && styles.roomNameVip,
                  vipUserMap[item.hostId] && { color: vipGold },
                ]}
                numberOfLines={1}
              >
                {vipUserMap[item.hostId] ? `👑 ${item.roomName}` : item.roomName}
              </Text>
              <Text style={[styles.gameType, { color: mode === 'day' ? colors.primary : '#22d3ee' }]}>
                {item.gameType === 'O' && item.customGameName?.trim().length
                  ? item.customGameName
                  : gameTypeLabel[item.gameType]}
              </Text>
            </View>
            <Text style={[styles.roomMode, { color: item.isCompetitive ? colors.primary : colors.textMuted }]}>
              模式：{item.isCompetitive ? '競技模式' : '一般約戰'}
            </Text>
            <Text style={[styles.host, { color: colors.text }]}>發起人: {item.hostName}</Text>
            <View style={styles.metaRow}>
              <Text style={[styles.metaText, { color: colors.textMuted }]}>日期: {new Date(item.startTime).toLocaleDateString()}</Text>
              <Text style={[styles.metaText, { color: colors.textMuted }]}>時長: {item.durationHours}h</Text>
            </View>
            {item.hasPassword ? (
              <Text style={[styles.note, { color: colors.textMuted }]}>🔒 需要密碼加入</Text>
            ) : null}
            <Text style={[styles.note, { color: colors.textMuted }]}>
              時段: {new Date(item.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              {' - '}
              {new Date(item.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
            <Text style={[styles.liveTimer, { color: mode === 'day' ? colors.primary : '#22d3ee' }]}>{formatLiveStatus(item)}</Text>
            <Text style={[styles.note, { color: colors.textMuted }]} numberOfLines={1}>
              地點: {item.locationName}
            </Text>
            {item.venueRules.trim().length > 0 ? (
              <Text style={[styles.note, { color: colors.textMuted }]}>
                場地規則: {item.venueRules}
              </Text>
            ) : null}
            <Text style={[styles.players, { color: colors.textMuted }]}>人數: {item.currentPlayers}/{item.maxPlayers}</Text>
            {item.participantIds.includes(currentUserId) && item.hostId !== currentUserId ? (
              <Pressable
                style={({ pressed }) => [
                  styles.leaveButton,
                  busyRoomId === item.id && styles.joinButtonDisabled,
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => void handleLeaveMatch(item)}
                disabled={busyRoomId !== null}
              >
                <Text style={styles.leaveButtonText}>離開房間</Text>
              </Pressable>
            ) : null}
            <Pressable
              style={({ pressed }) => [
                styles.joinButton,
                {
                  backgroundColor:
                    item.currentPlayers >= item.maxPlayers ? (mode === 'day' ? '#d1d5db' : '#4b5563') : colors.primary,
                },
                (item.participantIds.includes(currentUserId) || busyRoomId !== null || item.currentPlayers >= item.maxPlayers) &&
                  styles.joinButtonDisabled,
                pressed && styles.pressablePressed,
              ]}
              onPress={() => handleJoinMatchWithAd(item)}
              disabled={
                item.currentPlayers >= item.maxPlayers ||
                item.participantIds.includes(currentUserId) ||
                busyRoomId !== null
              }
            >
              <Text
                style={[
                  styles.joinButtonText,
                  {
                    color:
                      item.currentPlayers >= item.maxPlayers ? (mode === 'day' ? '#6b7280' : '#d1d5db') : colors.primaryText,
                  },
                ]}
              >
                {item.participantIds.includes(currentUserId)
                  ? '已加入'
                  : item.currentPlayers >= item.maxPlayers
                    ? '已滿房'
                    : busyRoomId === item.id
                      ? '處理中...'
                      : '加入房間'}
              </Text>
            </Pressable>
            {item.hostId === currentUserId || isAdminUser ? (
              <>
                {deleteConfirmRoomId === item.id ? (
                  <View style={styles.confirmRow}>
                    <Pressable
                      style={({ pressed }) => [styles.confirmButton, styles.confirmDeleteButton, pressed && styles.pressablePressed]}
                      onPress={() => void handleDeleteMatch(item)}
                      disabled={busyRoomId !== null}
                    >
                      <Text style={styles.confirmDeleteText}>確認刪除</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.confirmButton, styles.confirmCancelButton, pressed && styles.pressablePressed]}
                      onPress={() => setDeleteConfirmRoomId(null)}
                      disabled={busyRoomId !== null}
                    >
                      <Text style={styles.confirmCancelText}>取消</Text>
                    </Pressable>
          </View>
                ) : (
                  <Pressable
                    style={({ pressed }) => [
                      styles.deleteButton,
                      { borderColor: mode === 'day' ? '#b91c1c' : '#ef4444', backgroundColor: mode === 'day' ? '#fee2e2' : 'transparent' },
                      pressed && styles.pressablePressed
                    ]}
                    onPress={() => setDeleteConfirmRoomId(item.id)}
                  >
                    <Text style={[styles.deleteButtonText, { color: mode === 'day' ? '#991b1b' : '#fecaca' }]}>
                      {item.hostId === currentUserId ? '刪除房間' : '管理刪除'}
                    </Text>
                  </Pressable>
                )}
              </>
            ) : null}
          </Pressable>
        )}
      />
      <Modal
        visible={roomDetailVisible}
        transparent
        animationType="fade"
        onRequestClose={handleCloseRoomDetail}
        onDismiss={handleRoomDetailModalHidden}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>已加入挑戰者</Text>
            {roomDetail ? (
              <>
                <View style={styles.modalRegionLine}>
                  <LocationPinIcon size={font(16, 14, 18)} color={colors.primary} />
                  <Text style={[styles.modalRegionLineText, { color: colors.textMuted }]}>
                    地區：{MATCH_REGION_LABEL[normalizeMatchRegion(roomDetail.region)]}
                  </Text>
                </View>
                <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>房間：{roomDetail.roomName}</Text>
                <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>遊戲：{getRoomGameName(roomDetail)}</Text>
                <Pressable
                  style={({ pressed }) => [
                    styles.modalEnterBattleButton,
                    { backgroundColor: colors.primary },
                    pressed && styles.pressablePressed,
                  ]}
                  onPress={() => {
                    if (!roomDetail.participantIds.includes(currentUserId)) {
                      showMessage('無法進入', '你尚未加入此房間，請先加入後再進入房內對戰中心。');
                      return;
                    }
                    setRoomDetailVisible(false);
                    navigation.navigate('RoomBattle', { roomId: roomDetail.id, roomName: roomDetail.roomName });
                  }}
                >
                  <Text style={[styles.modalEnterBattleText, { color: colors.primaryText }]}>進入房內對戰中心</Text>
                </Pressable>
                <View style={styles.participantList}>
                  {roomDetail.participantIds.map((participantId) => {
                    const isHost = participantId === roomDetail.hostId;
                    const canKick = roomDetail.hostId === currentUserId && !isHost;
                    return (
                      <View style={[styles.participantRow, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]} key={participantId}>
                        <View style={styles.participantTextWrap}>
                          <Text
                            style={[
                              styles.participantName,
                              { color: colors.text },
                              vipUserMap[participantId] && styles.participantNameVip,
                              vipUserMap[participantId] && { color: vipGold },
                            ]}
                          >
                            {roomDetail.participantNames[participantId] ?? '未命名玩家'}
                            {isHost ? '（房主）' : ''}
                          </Text>
                        </View>
                        {canKick ? (
                          <Pressable
                            style={({ pressed }) => [
                              styles.kickButton,
                              { borderColor: mode === 'day' ? '#b91c1c' : '#ef4444' },
                              kickingUserId === participantId && styles.planButtonDisabled,
                              pressed && styles.pressablePressed,
                            ]}
                            onPress={() => handleKickPlayer(roomDetail, participantId)}
                            disabled={kickingUserId !== null}
                          >
                            <Text style={[styles.kickButtonText, { color: mode === 'day' ? '#b91c1c' : '#fecaca' }]}>
                              {kickingUserId === participantId ? '處理中...' : '請出房間'}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              </>
            ) : null}
            <Pressable
              style={({ pressed }) => [styles.modalCloseButton, { borderColor: colors.border }, pressed && styles.pressablePressed]}
              onPress={handleCloseRoomDetail}
            >
              <Text style={[styles.modalCloseText, { color: colors.text }]}>關閉</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={vipVisible} transparent animationType="fade" onRequestClose={() => setVipVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>決鬥者Plus 會員中心</Text>
            <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>
              去廣告為買斷制；決鬥者Plus 為 Google Play 月費訂閱（自動續訂，可在 Play 商店取消/管理）。
            </Text>

            <View style={[styles.planBlock, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Text style={[styles.planTitle, { color: colors.text }]}>去廣告（永久）</Text>
              <Text style={[styles.planPrice, { color: vipGold }]}>$38</Text>
              <Text style={[styles.planDesc, { color: colors.textMuted }]}>移除廣告顯示</Text>
              <Pressable
                style={({ pressed }) => [
                  styles.planButton,
                  { backgroundColor: colors.primary },
                  membership.removeAds && styles.planButtonDisabled,
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => void handlePurchase('removeAds')}
                disabled={membership.removeAds || purchasing !== null}
              >
                <Text style={[styles.planButtonText, { color: colors.primaryText }]}>
                  {membership.removeAds ? '已購買' : purchasing === 'removeAds' ? '購買中...' : '立即購買'}
                </Text>
              </Pressable>
            </View>

            <View style={[styles.planBlock, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Text style={[styles.planTitle, { color: colors.text }]}>決鬥者Plus（月費訂閱）</Text>
              <Text style={[styles.planPrice, { color: vipGold }]}>$168</Text>
              <Text style={[styles.planDesc, { color: colors.textMuted }]}>👑房間名稱顯示 + 房間名稱金色 + 房間置頂 + 解鎖競技模式 + 開房次數無限制</Text>
              <Pressable
                style={({ pressed }) => [
                  styles.planButton,
                  { backgroundColor: colors.primary },
                  membership.vip && styles.planButtonDisabled,
                  pressed && styles.pressablePressed,
                ]}
                onPress={() => void handlePurchase('vip')}
                disabled={membership.vip || purchasing !== null}
              >
                <Text style={[styles.planButtonText, { color: colors.primaryText }]}>
                  {membership.vip
                    ? `已啟用至 ${vipExpiryText}`
                    : purchasing === 'vip'
                      ? '購買中...'
                      : '立即購買'}
                </Text>
              </Pressable>
            </View>

            <Pressable
              style={({ pressed }) => [styles.modalCloseButton, { borderColor: colors.border }, pressed && styles.pressablePressed]}
              onPress={() => setVipVisible(false)}
            >
              <Text style={[styles.modalCloseText, { color: colors.text }]}>關閉</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal
        visible={noticeVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setNoticeVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>{noticeTitle}</Text>
            <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>{noticeMessage}</Text>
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
      <Modal visible={passwordPromptVisible} transparent animationType="fade" onRequestClose={() => setPasswordPromptVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>輸入房間密碼</Text>
            <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>
              房間：{passwordPromptRoom?.roomName ?? ''}
            </Text>
            <TextInput
              style={[styles.passwordInput, { backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.text }]}
              value={passwordDraft}
              onChangeText={setPasswordDraft}
              placeholder="請輸入密碼"
              placeholderTextColor={colors.textMuted}
              maxLength={20}
            />
            <View style={styles.confirmRow}>
              <Pressable
                style={({ pressed }) => [styles.confirmButton, styles.confirmCancelButton, pressed && styles.pressablePressed]}
                onPress={() => {
                  setPasswordPromptVisible(false);
                  setPasswordPromptRoom(null);
                }}
              >
                <Text style={styles.confirmCancelText}>取消</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.confirmButton, styles.confirmDeleteButton, pressed && styles.pressablePressed]}
                onPress={() => {
                  const targetRoom = passwordPromptRoom;
                  setPasswordPromptVisible(false);
                  setPasswordPromptRoom(null);
                  if (targetRoom) {
                    void handleJoinMatchWithAd(targetRoom, passwordDraft);
                  }
                }}
              >
                <Text style={styles.confirmDeleteText}>確認加入</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={adGateVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          // 廣告閘門中不允許手動關閉，避免繞過流程。
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>加入前廣告</Text>
            <Text style={[styles.modalSubtitle, { color: colors.textMuted }]}>
              完整觀看廣告後會自動加入房間。
            </Text>
            <View style={[styles.adBlock, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
              <Text style={[styles.adTitle, { color: colors.text }]}>{adGateMessage}</Text>
            </View>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: scale(20), paddingTop: scale(8) },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: scale(12),
    gap: scale(10),
  },
  headerTitle: { flex: 1, fontSize: font(24, 20, 30), fontWeight: 'bold', color: '#d8f3ff' },
  regionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    flexShrink: 0,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: scale(8),
    paddingVertical: scale(6),
  },
  regionButtonText: {
    fontSize: font(13, 12, 15),
    fontWeight: '700',
  },
  modalRegionLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    marginBottom: scale(10),
  },
  modalRegionLineText: {
    fontSize: font(14, 12, 17),
    fontWeight: '600',
    flex: 1,
  },
  vipButton: {
    borderRadius: 10,
    backgroundColor: '#f59e0b',
    paddingHorizontal: scale(8),
    paddingVertical: scale(6),
    justifyContent: 'center',
    alignItems: 'center',
  },
  vipButtonDisabled: {
    opacity: 0.55,
  },
  vipButtonText: {
    color: '#1f1300',
    fontSize: font(13, 12, 15),
    fontWeight: '700',
  },
  quickActions: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: scale(12), gap: scale(10) },
  quickActionPrimary: {
    flex: 1,
    minHeight: scale(46),
    borderRadius: 12,
    backgroundColor: '#22d3ee',
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickActionPrimaryText: {
    color: '#001219',
    fontSize: font(16, 14, 20),
    fontWeight: '700',
  },
  quickActionSecondary: {
    flex: 1,
    minHeight: scale(46),
    borderRadius: 12,
    backgroundColor: '#1f2937',
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickActionSecondaryText: {
    color: '#e5e7eb',
    fontSize: font(16, 14, 20),
    fontWeight: '600',
  },
  quickActionsDivider: {
    height: 1,
    width: '100%',
    opacity: 0.7,
    marginBottom: scale(10),
  },
  safetyNoticeCard: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: scale(10),
    paddingVertical: scale(8),
    marginBottom: scale(10),
  },
  safetyNoticeText: {
    fontSize: font(12, 11, 14),
    lineHeight: font(16, 14, 18),
    fontWeight: '500',
  },
  lobbyFilterSection: {
    position: 'relative',
    zIndex: 2,
    elevation: 2,
  },
  categoryScroll: {
    marginBottom: scale(8),
  },
  categoryScrollView: {
    flexGrow: 0,
    maxHeight: scale(30),
  },
  categoryRow: {
    flexDirection: 'row',
    gap: scale(8),
    alignItems: 'center',
    minHeight: scale(28),
  },
  timeRow: {
    flexDirection: 'row',
    gap: scale(8),
    alignItems: 'center',
    marginBottom: scale(12),
  },
  filterChip: {
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 999,
    paddingHorizontal: scale(10),
    paddingVertical: scale(4),
    minHeight: scale(28),
    backgroundColor: '#111827',
    justifyContent: 'center',
  },
  filterChipActive: {
    borderColor: '#22d3ee',
    backgroundColor: '#22d3ee',
  },
  filterChipText: {
    color: '#e5e7eb',
    fontSize: font(12, 11, 14),
    lineHeight: font(14, 12, 16),
    fontWeight: '600',
    includeFontPadding: false,
  },
  filterChipTextActive: {
    color: '#001219',
  },
  card: {
    backgroundColor: '#111827',
    padding: scale(12),
    borderRadius: 10,
    marginBottom: scale(10),
    borderWidth: 1,
    borderColor: '#1f2937',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: scale(4),
    gap: scale(8),
  },
  roomName: { flex: 1, fontSize: font(16, 14, 18), fontWeight: '700', color: '#f9fafb' },
  roomNameVip: { color: '#fbbf24' },
  gameType: { fontSize: font(13, 12, 15), fontWeight: '700', color: '#22d3ee' },
  roomMode: { fontSize: font(12, 11, 14), fontWeight: '600', marginBottom: scale(3) },
  host: { fontSize: font(13, 12, 15), color: '#e5e7eb', marginBottom: scale(3) },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: scale(2),
  },
  metaText: { fontSize: font(12, 11, 14), color: '#9ca3af' },
  note: { fontSize: font(12, 11, 14), color: '#9ca3af', marginTop: scale(1) },
  liveTimer: { fontSize: font(12, 11, 14), color: '#22d3ee', marginTop: scale(2), fontWeight: '600' },
  players: { fontSize: font(12, 11, 14), color: '#9ca3af', marginTop: scale(2), marginBottom: scale(8) },
  joinButton: {
    minHeight: scale(42),
    borderRadius: 10,
    backgroundColor: '#22d3ee',
    justifyContent: 'center',
    alignItems: 'center',
  },
  joinButtonDisabled: {
    opacity: 0.5,
  },
  joinButtonText: {
    color: '#001219',
    fontWeight: '700',
    fontSize: font(15, 13, 18),
  },
  leaveButton: {
    minHeight: scale(40),
    borderRadius: 10,
    borderColor: '#6b7280',
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: scale(8),
  },
  leaveButtonText: {
    color: '#d1d5db',
    fontWeight: '700',
    fontSize: font(14, 12, 17),
  },
  deleteButton: {
    minHeight: scale(40),
    borderRadius: 10,
    borderColor: '#ef4444',
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: scale(8),
  },
  deleteButtonText: {
    color: '#fecaca',
    fontWeight: '700',
    fontSize: font(14, 12, 17),
  },
  confirmRow: {
    flexDirection: 'row',
    gap: scale(8),
    marginTop: scale(8),
  },
  confirmButton: {
    flex: 1,
    minHeight: scale(44),
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  confirmDeleteButton: {
    backgroundColor: '#ef4444',
  },
  confirmCancelButton: {
    borderWidth: 1,
    borderColor: '#6b7280',
    backgroundColor: '#111827',
  },
  confirmDeleteText: {
    color: '#fff1f2',
    fontWeight: '700',
    fontSize: font(14, 12, 17),
  },
  confirmCancelText: {
    color: '#d1d5db',
    fontWeight: '700',
    fontSize: font(14, 12, 17),
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    paddingHorizontal: scale(20),
  },
  modalCard: {
    backgroundColor: '#111827',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1f2937',
    padding: scale(16),
  },
  modalTitle: {
    color: '#f9fafb',
    fontSize: font(20, 18, 24),
    fontWeight: '700',
    marginBottom: scale(6),
  },
  modalSubtitle: {
    color: '#9ca3af',
    fontSize: font(13, 12, 16),
    marginBottom: scale(12),
  },
  passwordInput: {
    minHeight: scale(42),
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: scale(12),
    marginBottom: scale(4),
  },
  participantList: {
    gap: scale(8),
    marginBottom: scale(12),
  },
  modalEnterBattleButton: {
    minHeight: scale(42),
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: scale(10),
  },
  modalEnterBattleText: {
    fontSize: font(14, 12, 17),
    fontWeight: '800',
  },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: scale(10),
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 10,
    paddingHorizontal: scale(10),
    paddingVertical: scale(8),
    backgroundColor: '#0f172a',
  },
  participantTextWrap: {
    flex: 1,
  },
  participantName: {
    color: '#f3f4f6',
    fontSize: font(14, 13, 17),
    fontWeight: '700',
  },
  participantNameVip: {
    color: '#fbbf24',
  },
  kickButton: {
    minHeight: scale(34),
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ef4444',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: scale(10),
  },
  kickButtonText: {
    color: '#fecaca',
    fontSize: font(12, 11, 14),
    fontWeight: '700',
  },
  planBlock: {
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 12,
    padding: scale(12),
    marginBottom: scale(10),
    backgroundColor: '#0f172a',
  },
  planTitle: {
    color: '#e5e7eb',
    fontSize: font(16, 14, 20),
    fontWeight: '700',
  },
  planPrice: {
    color: '#fbbf24',
    fontSize: font(18, 16, 22),
    fontWeight: '800',
    marginTop: scale(2),
  },
  planDesc: {
    color: '#9ca3af',
    fontSize: font(13, 12, 16),
    marginTop: scale(4),
    marginBottom: scale(8),
  },
  planButton: {
    minHeight: scale(40),
    borderRadius: 10,
    backgroundColor: '#22d3ee',
    justifyContent: 'center',
    alignItems: 'center',
  },
  planButtonDisabled: {
    opacity: 0.45,
  },
  planButtonText: {
    color: '#001219',
    fontSize: font(14, 12, 17),
    fontWeight: '700',
  },
  modalCloseButton: {
    minHeight: scale(42),
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#4b5563',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: scale(2),
  },
  modalCloseText: {
    color: '#d1d5db',
    fontWeight: '700',
    fontSize: font(14, 12, 17),
  },
  adBlock: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: scale(14),
    paddingHorizontal: scale(12),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: scale(10),
  },
  adTitle: {
    fontSize: font(15, 13, 18),
    fontWeight: '700',
  },
  noticeOkButton: {
    minHeight: scale(42),
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: scale(2),
  },
  noticeOkText: {
    fontWeight: '700',
    fontSize: font(14, 12, 17),
  },
  listContent: {
    paddingTop: scale(4),
    paddingBottom: scale(16),
    flexGrow: 1,
  },
  emptyText: {
    textAlign: 'center',
    marginTop: scale(12),
    color: '#9ca3af',
    fontSize: font(14, 12, 18),
  },
  pressablePressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  cardPressed: {
    opacity: 0.95,
    transform: [{ scale: 0.995 }],
  }
});