import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { doc, onSnapshot } from 'firebase/firestore';
import ScreenContainer from '../components/ScreenContainer';
import { RootStackParamList } from '../types/navigation';
import { auth, db } from '../services/firebase';
import { MatchStatus } from '../constants';
import { normalizeMatchRegion } from '../constants/matchRegion';
import { MatchRoom, RoundResult, UserProfile } from '../types';
import { font, scale } from '../utils/responsive';
import { useThemeMode } from '../context/ThemeContext';
import { BattleScore, BattleService } from '../services/BattleService';
import { ProfileService } from '../services/ProfileService';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

type Props = NativeStackScreenProps<RootStackParamList, 'RoomBattle'>;
type DuelMode = 'BO1' | 'BO3' | 'BO5';

function modeToMaxRounds(mode: DuelMode) {
  if (mode === 'BO1') {
    return 1;
  }
  if (mode === 'BO3') {
    return 3;
  }
  return 5;
}

function mapRoom(id: string, data: Record<string, unknown>): MatchRoom {
  return {
    id,
    region: normalizeMatchRegion(data.region),
    hostId: String(data.hostId ?? ''),
    hostName: String(data.hostName ?? '房主'),
    roomName: String(data.roomName ?? ''),
    gameType: (data.gameType as MatchRoom['gameType']) ?? 'O',
    customGameName: String(data.customGameName ?? ''),
    maxPlayers: Number(data.maxPlayers ?? 2),
    durationHours: Number(data.durationHours ?? 1),
    currentPlayers: Number(data.currentPlayers ?? 1),
    participantIds: Array.isArray(data.participantIds) ? (data.participantIds as string[]) : [],
    participantNames: (data.participantNames as Record<string, string>) ?? {},
    participantIntros: (data.participantIntros as Record<string, string>) ?? {},
    participantStats: (data.participantStats as MatchRoom['participantStats']) ?? {},
    bannedUserIds: Array.isArray(data.bannedUserIds) ? (data.bannedUserIds as string[]) : [],
    locationName: String(data.locationName ?? ''),
    venueRules: String(data.venueRules ?? ''),
    startTime: new Date().toISOString(),
    endTime: new Date().toISOString(),
    expireAt: new Date().toISOString(),
    status: MatchStatus.OPEN,
    createdAt: new Date().toISOString(),
    isCompetitive: Boolean(data.isCompetitive),
    tournamentRules: String(data.tournamentRules ?? ''),
  };
}

export default function RoomBattleScreen({ route }: Props) {
  const { roomId, roomName } = route.params;
  const { colors } = useThemeMode();
  const [room, setRoom] = useState<MatchRoom | null>(null);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, UserProfile>>({});
  const [incomingInvite, setIncomingInvite] = useState<{
    id: string; fromUserName: string; mode: DuelMode;
  } | null>(null);
  const [activeBattle, setActiveBattle] = useState<any>(null);
  const [latestBattle, setLatestBattle] = useState<any>(null);
  const [completionVisible, setCompletionVisible] = useState(false);
  const [completionMessage, setCompletionMessage] = useState('');
  const [completionDeltaText, setCompletionDeltaText] = useState('');
  const [handledBattleId, setHandledBattleId] = useState('');
  const [noticeVisible, setNoticeVisible] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [editingRoundIndex, setEditingRoundIndex] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [inviteResponding, setInviteResponding] = useState(false);
  const [inviteSending, setInviteSending] = useState(false);
  const lastActiveBattleIdRef = useRef('');
  const settlementRunningRef = useRef(false);
  const dismissedInviteIdsRef = useRef<Set<string>>(new Set());
  const currentUid = auth?.currentUser?.uid ?? '';
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  useEffect(() => {
    if (!db) {
      return;
    }
    const unsub = onSnapshot(doc(db, 'Matches', roomId), (snap) => {
      if (!snap.exists()) {
        setRoom(null);
        return;
      }
      setRoom(mapRoom(snap.id, snap.data() as Record<string, unknown>));
    });
    return unsub;
  }, [roomId]);

  useEffect(() => {
    if (!room || !currentUid) {
      return;
    }
    if (room.participantIds.includes(currentUid)) {
      return;
    }
    setNoticeTitle('無法進入');
    setNoticeMessage('你尚未加入此房間，請先在約戰大廳加入房間。');
    setNoticeVisible(true);
    const timer = setTimeout(() => {
      navigation.goBack();
    }, 300);
    return () => clearTimeout(timer);
  }, [room, currentUid, navigation]);

  useEffect(() => {
    if (!room?.participantIds.length) {
      return;
    }
    void Promise.all(room.participantIds.map(async (uid) => {
      // Firestore rules block reading other users' full profile docs.
      // Only fetch own profile; others fall back to room-level info.
      if (uid !== currentUid) {
        return { uid, p: null };
      }
      const p = await ProfileService.getProfileByUid(uid);
      return { uid, p };
    })).then((items) => {
      const map: Record<string, UserProfile> = {};
      items.forEach(({ uid, p }) => {
        if (p) {
          map[uid] = p;
        }
      });
      setProfiles(map);
    });
  }, [room?.participantIds, currentUid]);

  useEffect(() => {
    if (!currentUid) {
      return;
    }
    const unsub = BattleService.listenIncomingInvites(roomId, currentUid, (items) => {
      if (activeBattle) {
        setIncomingInvite(null);
        return;
      }
      const next = items.find((item) => !dismissedInviteIdsRef.current.has(item.id));
      if (!next) {
        setIncomingInvite(null);
        return;
      }
      const first = items[0];
      if (!first || first.id !== next.id) {
        setIncomingInvite({ id: next.id, fromUserName: next.fromUserName, mode: next.mode });
        return;
      }
      setIncomingInvite({ id: first.id, fromUserName: first.fromUserName, mode: first.mode });
    });
    return unsub;
  }, [roomId, currentUid, activeBattle]);

  useEffect(() => {
    if (!currentUid) {
      return;
    }
    const unsub = BattleService.listenLatestBattle(roomId, currentUid, setLatestBattle);
    return unsub;
  }, [roomId, currentUid]);

  useEffect(() => {
    if (!currentUid) {
      return;
    }
    const unsub = BattleService.listenActiveBattle(roomId, currentUid, setActiveBattle);
    return unsub;
  }, [roomId, currentUid]);

  useEffect(() => {
    if (activeBattle?.id) {
      lastActiveBattleIdRef.current = activeBattle.id;
    }
  }, [activeBattle]);

  useEffect(() => {
    if (!activeBattle) {
      setEditingRoundIndex(0);
      return;
    }
    const maxRounds = modeToMaxRounds(activeBattle.mode as DuelMode);
    const mine = activeBattle.submissionsByUser?.[currentUid];
    const mySubmissionCount = Array.isArray(mine) ? mine.length : 0;
    const suggested = Math.min(mySubmissionCount, maxRounds - 1);
    setEditingRoundIndex(suggested);
  }, [activeBattle, currentUid]);

  const selectedProfile = selectedUid ? profiles[selectedUid] : null;
  const selectedName = selectedUid ? (room?.participantNames[selectedUid] ?? '玩家') : '';
  const score = activeBattle ? BattleScore.compute(activeBattle) : null;
  const mySubmissions = activeBattle ? (activeBattle.submissionsByUser[currentUid] ?? []) : [];
  const rivalUid = activeBattle
    ? (activeBattle.playerAId === currentUid ? activeBattle.playerBId : activeBattle.playerAId)
    : '';
  const rivalSubmissions = activeBattle ? (activeBattle.submissionsByUser[rivalUid] ?? []) : [];
  const roundRows = useMemo(() => {
    if (!activeBattle) {
      return [];
    }
    const maxRounds = modeToMaxRounds(activeBattle.mode as DuelMode);
    const maxLen = Math.max(mySubmissions.length, rivalSubmissions.length, maxRounds);
    return Array.from({ length: maxLen }).map((_, idx) => ({
      index: idx + 1,
      mine: mySubmissions[idx] ?? null,
      rival: rivalSubmissions[idx] ?? null,
    }));
  }, [activeBattle, mySubmissions, rivalSubmissions]);
  const myConfirmed = activeBattle ? (activeBattle.confirmedUserIds ?? []).includes(currentUid) : false;
  const rivalConfirmed = activeBattle ? (activeBattle.confirmedUserIds ?? []).includes(rivalUid) : false;

  const sendInvite = async (toUid: string, mode: DuelMode) => {
    if (!room || !currentUid || toUid === currentUid) {
      return;
    }
    if (activeBattle || settlementRunningRef.current || inviteSending) {
      setNoticeTitle('暫時無法邀請');
      setNoticeMessage('你目前仍在對戰流程中，請完成後再發送新邀請。');
      setNoticeVisible(true);
      return;
    }
    setInviteSending(true);
    try {
      const result = await BattleService.sendInvite({
        roomId,
        fromUserId: currentUid,
        fromUserName: room.participantNames[currentUid] ?? '我',
        toUserId: toUid,
        toUserName: room.participantNames[toUid] ?? '玩家',
        mode,
      });
      if (!result.ok) {
        if (result.reason === 'target_busy') {
          setNoticeTitle('暫時無法邀請');
          setNoticeMessage('你或對方目前正在對戰中，暫時不能發送新邀請。');
        } else if (result.reason === 'already_pending') {
          setNoticeTitle('邀請已存在');
          setNoticeMessage('你已送出待回覆邀請，請先等待對方回應。');
        } else {
          const seconds = Math.max(1, Math.ceil((result.cooldownMs ?? 0) / 1000));
          setNoticeTitle('邀請冷卻中');
          setNoticeMessage(`對方剛拒絕，請 ${seconds} 秒後再邀請同一位玩家。`);
        }
        setNoticeVisible(true);
        return;
      }
      setNoticeTitle('邀請已發送');
      setNoticeMessage(`已向 ${room.participantNames[toUid] ?? '玩家'} 發起 ${mode} 對戰邀請。`);
      setNoticeVisible(true);
    } finally {
      setInviteSending(false);
    }
  };

  const respondIncomingInvite = async (accepted: boolean) => {
    if (!incomingInvite || inviteResponding) {
      return;
    }
    const inviteId = incomingInvite.id;
    dismissedInviteIdsRef.current.add(inviteId);
    setIncomingInvite(null);
    setInviteResponding(true);
    try {
      await BattleService.respondInvite({ roomId, inviteId, accepted, responderId: currentUid });
    } catch (error) {
      dismissedInviteIdsRef.current.delete(inviteId);
      setNoticeTitle('操作失敗');
      setNoticeMessage(error instanceof Error ? error.message : '請稍後再試。');
      setNoticeVisible(true);
    } finally {
      setInviteResponding(false);
    }
  };

  const applyLocalSettlementFallback = async (battle: any, profile: UserProfile): Promise<UserProfile> => {
    const existing = (profile.battleHistory ?? []).find((item) => item.id === battle.id);
    if (existing) {
      return profile;
    }
    const score = BattleScore.compute(battle);
    let result: 'WIN' | 'LOSS' | 'DRAW' = 'DRAW';
    if (battle.winnerUserId === currentUid) {
      result = 'WIN';
    } else if (battle.winnerUserId && battle.winnerUserId !== currentUid) {
      result = 'LOSS';
    } else if (score.aWins !== score.bWins) {
      const amA = battle.playerAId === currentUid;
      const iWon = (amA && score.aWins > score.bWins) || (!amA && score.bWins > score.aWins);
      result = iWon ? 'WIN' : 'LOSS';
    }

    const nextWin = profile.win + (result === 'WIN' ? 1 : 0);
    const nextDraw = profile.draw + (result === 'DRAW' ? 1 : 0);
    const nextLoss = profile.loss + (result === 'LOSS' ? 1 : 0);
    const nextPower = 1000 + nextWin * 20 - nextLoss * 10;
    const delta = nextPower - profile.powerLevel;
    const againstUid = battle.playerAId === currentUid ? battle.playerBId : battle.playerAId;
    const againstName = battle.playerAId === currentUid ? battle.playerBName : battle.playerAName;
    const nextHistory = [
      {
        id: battle.id,
        againstUid,
        againstName,
        mode: battle.mode,
        result,
        delta,
        createdAt: new Date().toISOString(),
      },
      ...(profile.battleHistory ?? []),
    ].slice(0, 10);

    return ProfileService.saveProfile({
      ...profile,
      win: nextWin,
      draw: nextDraw,
      loss: nextLoss,
      powerLevel: nextPower,
      battleHistory: nextHistory,
    });
  };

  useEffect(() => {
    if (!latestBattle || latestBattle.status === 'active' || !currentUid) {
      return;
    }
    // Only show completion modal when a battle that was active in this screen session just ended.
    if (!lastActiveBattleIdRef.current || latestBattle.id !== lastActiveBattleIdRef.current) {
      return;
    }
    if (latestBattle.id === handledBattleId) {
      return;
    }
    if (settlementRunningRef.current) {
      return;
    }
    settlementRunningRef.current = true;
    setHandledBattleId(latestBattle.id);
    lastActiveBattleIdRef.current = '';
    const runSettlement = async () => {
      try {
        await BattleService.applyBattleResultForCurrentUser(roomId, latestBattle.id, currentUid);
      } catch {
        // keep going and still try to refresh profile below
      }
      let profile = await ProfileService.getProfile({ forceRefresh: true });
      let row = (profile.battleHistory ?? []).find((item) => item.id === latestBattle.id);
      if (!row) {
        // Firestore commit can settle slightly later on mobile; retry briefly.
        for (let i = 0; i < 3 && !row; i += 1) {
          await new Promise(resolve => setTimeout(resolve, 450));
          try {
            await BattleService.applyBattleResultForCurrentUser(roomId, latestBattle.id, currentUid);
          } catch {
            // ignore retry error and continue reading latest profile
          }
          profile = await ProfileService.getProfile({ forceRefresh: true });
          row = (profile.battleHistory ?? []).find((item) => item.id === latestBattle.id);
        }
      }
      if (!row) {
        try {
          profile = await applyLocalSettlementFallback(latestBattle, profile);
          row = (profile.battleHistory ?? []).find((item) => item.id === latestBattle.id);
        } catch {
          // fallback failed, keep unresolved message below
        }
      }
      setProfiles(prev => ({ ...prev, [currentUid]: profile }));
      const resultText = !row
        ? '結果仍在同步中，請稍後回到決鬥者面板查看。'
        : row.result === 'WIN'
          ? '你贏了這場對戰！'
          : row.result === 'LOSS'
            ? '可惜這場落敗了，再接再厲！'
            : '這場對戰以和局收場。';
      const deltaText = row ? `戰力變化：${row.delta >= 0 ? '+' : ''}${row.delta}` : '戰力更新中...';
      const cheer = row?.result === 'WIN'
        ? '手感火熱，下一場繼續連勝！'
        : row?.result === 'LOSS'
          ? '失敗是變強的開始，下一場反擊！'
          : '穩紮穩打，下一場搶下勝利！';
      setCompletionMessage(`${resultText}\n${cheer}`);
      setCompletionDeltaText(deltaText);
      setCompletionVisible(true);
      settlementRunningRef.current = false;
    };
    void runSettlement().catch(() => {
      settlementRunningRef.current = false;
    });
  }, [latestBattle, handledBattleId, currentUid]);

  const renderResultIcon = (value: RoundResult | null) => {
    if (value === 'WIN') {
      return '○';
    }
    if (value === 'LOSS') {
      return '✕';
    }
    if (value === 'DRAW') {
      return '△';
    }
    return '—';
  };

  const submitRound = async (value: RoundResult) => {
    if (!activeBattle) {
      setNoticeTitle('提交失敗');
      setNoticeMessage('目前沒有進行中的對戰。');
      setNoticeVisible(true);
      return;
    }
    try {
      const maxRounds = modeToMaxRounds(activeBattle.mode as DuelMode);
      const safeRoundIndex = Math.max(0, Math.min(maxRounds - 1, editingRoundIndex, mySubmissions.length));
      await BattleService.submitRoundResult({
        roomId,
        battleId: activeBattle.id,
        uid: currentUid,
        roundIndex: safeRoundIndex,
        result: value,
      });
      if (safeRoundIndex < maxRounds - 1) {
        setEditingRoundIndex(prev => prev + 1);
      }
    } catch (error) {
      setNoticeTitle('提交失敗');
      setNoticeMessage(error instanceof Error ? error.message : '請稍後再試。');
      setNoticeVisible(true);
    }
  };

  const confirmResult = async () => {
    if (!activeBattle || confirming) {
      return;
    }
    setConfirming(true);
    try {
      await BattleService.confirmBattleResult({ roomId, battleId: activeBattle.id, uid: currentUid });
      setNoticeTitle('已送出確認');
      setNoticeMessage('已提交你的確認，等待對手確認。');
      setNoticeVisible(true);
    } catch (error) {
      setNoticeTitle('無法確認');
      setNoticeMessage(error instanceof Error ? error.message : '請先檢查雙方結果是否一致。');
      setNoticeVisible(true);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.container}>
      <Text style={[styles.title, { color: colors.text }]}>房內對戰中心</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>房間：{room?.roomName ?? roomName}</Text>
      <ScrollView contentContainerStyle={styles.listWrap}>
        {room?.isCompetitive ? (
          <Pressable
            style={({ pressed }) => [
              styles.bracketCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
            onPress={() => navigation.navigate('TournamentBracket', { roomId, roomName: room?.roomName ?? roomName })}
          >
            <Text style={[styles.cardTitle, { color: '#fbbf24' }]}>競技模式</Text>
            <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
              {room.tournamentRules?.trim() ? `規則：${room.tournamentRules}` : '規則：未填寫'}
            </Text>
            <Text style={[styles.viewText, { color: colors.primary }]}>進入競技</Text>
          </Pressable>
        ) : null}
        {room?.participantIds.map((uid) => (
          <Pressable
            key={uid}
            style={({ pressed }) => [
              styles.playerRow,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
            onPress={() => setSelectedUid(uid)}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.playerName, { color: colors.text }]}>
                {room.participantNames[uid] ?? '玩家'}
                {uid === room.hostId ? '（房主）' : ''}
              </Text>
              <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
                戰力 {room?.participantStats?.[uid]?.powerLevel ?? profiles[uid]?.powerLevel ?? 1000}
                ｜戰績 {room?.participantStats?.[uid]?.win ?? profiles[uid]?.win ?? 0}
                -{room?.participantStats?.[uid]?.draw ?? profiles[uid]?.draw ?? 0}
                -{room?.participantStats?.[uid]?.loss ?? profiles[uid]?.loss ?? 0}
              </Text>
            </View>
            {uid !== currentUid ? <Text style={[styles.viewText, { color: colors.primary }]}>查看/邀請</Text> : <Text style={[styles.viewText, { color: colors.textMuted }]}>決鬥者資訊</Text>}
          </Pressable>
        ))}
      </ScrollView>

      <Modal visible={Boolean(selectedUid)} transparent animationType="fade" onRequestClose={() => setSelectedUid(null)}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <ScrollView style={styles.playerModalScroll} contentContainerStyle={styles.playerModalScrollContent}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{selectedName}</Text>
              <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
                戰績：{selectedProfile?.win ?? 0}勝 / {selectedProfile?.draw ?? 0}和 / {selectedProfile?.loss ?? 0}敗
              </Text>
              <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
                自我介紹：{(room?.participantIntros?.[selectedUid ?? ''] ?? selectedProfile?.intro ?? '').trim() || '（尚未填寫）'}
              </Text>
              {selectedUid && selectedUid !== currentUid ? (
                <View style={styles.modeButtons}>
                  {(['BO1', 'BO3', 'BO5'] as DuelMode[]).map((m) => (
                    <Pressable
                      key={m}
                      style={({ pressed }) => [
                        styles.modeBtn,
                        { backgroundColor: colors.primary },
                        inviteSending && styles.resultDisabled,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => void sendInvite(selectedUid, m)}
                      disabled={inviteSending}
                    >
                      <Text style={[styles.modeBtnText, { color: colors.primaryText }]}>邀請 {m}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </ScrollView>
            <Pressable style={({ pressed }) => [styles.closeBtn, { borderColor: colors.border }, pressed && styles.pressed]} onPress={() => setSelectedUid(null)}>
              <Text style={[styles.closeText, { color: colors.text }]}>關閉</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(incomingInvite)} transparent animationType="fade" onRequestClose={() => setIncomingInvite(null)}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>收到對戰邀請</Text>
            <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
              {incomingInvite?.fromUserName} 邀請你進行 {incomingInvite?.mode}
            </Text>
            <View style={[styles.inviteModeBadge, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Text style={[styles.inviteModeText, { color: colors.text }]}>
                {incomingInvite?.mode === 'BO1' ? '先拿 1 勝即結束' : incomingInvite?.mode === 'BO3' ? '先拿 2 勝即結束' : '先拿 3 勝即結束'}
              </Text>
            </View>
            <View style={styles.inviteActions}>
              <Pressable
                style={({ pressed }) => [styles.acceptBtn, { backgroundColor: colors.primary }, pressed && styles.pressed]}
                onPress={() => void respondIncomingInvite(true)}
                disabled={inviteResponding}
              >
                <Text style={[styles.modeBtnText, { color: colors.primaryText }]}>{inviteResponding ? '處理中...' : '接受'}</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.rejectBtn, { borderColor: colors.border }, pressed && styles.pressed]}
                onPress={() => void respondIncomingInvite(false)}
                disabled={inviteResponding}
              >
                <Text style={[styles.closeText, { color: colors.text }]}>{inviteResponding ? '處理中...' : '拒絕'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(activeBattle)} transparent animationType="fade" onRequestClose={() => undefined}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>對戰中 {activeBattle?.mode}</Text>
            <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
              你已提交 {mySubmissions.length} 局。目標 {activeBattle?.targetWins} 勝。
            </Text>
            <Text style={[styles.playerMeta, { color: colors.text }]}>
              比分：{score?.aWins ?? 0} - {score?.bWins ?? 0}（和局 {score?.draws ?? 0}）
            </Text>
            <Text style={[styles.playerMeta, { color: colors.textMuted }]}>
              你的確認：{myConfirmed ? '已確認（等待對手）' : '未確認'}｜對手：{rivalConfirmed ? '已確認' : '未確認'}
            </Text>
            <View style={[styles.timelineCard, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              {roundRows.map((row) => (
                <Pressable
                  key={`round-${row.index}`}
                  style={({ pressed }) => [
                    styles.timelineRow,
                    editingRoundIndex === row.index - 1 && styles.timelineRowActive,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => setEditingRoundIndex(row.index - 1)}
                >
                  <Text style={[styles.timelineRound, { color: colors.textMuted }]}>第{row.index}局</Text>
                  <Text style={[styles.timelineMine, { color: colors.text }]}>{renderResultIcon(row.mine)}</Text>
                  <Text style={[styles.timelineVs, { color: colors.textMuted }]}>vs</Text>
                  <Text style={[styles.timelineRival, { color: colors.text }]}>{renderResultIcon(row.rival)}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.playerMeta, { color: colors.primary }]}>正在編輯：第 {editingRoundIndex + 1} 局</Text>
            <View style={styles.resultRow}>
              <Pressable style={({ pressed }) => [styles.resultBtn, { backgroundColor: '#16a34a' }, pressed && styles.pressed]} onPress={() => void submitRound('WIN')}>
                <Text style={styles.resultText}>○ 勝</Text>
              </Pressable>
              <Pressable style={({ pressed }) => [styles.resultBtn, { backgroundColor: '#dc2626' }, pressed && styles.pressed]} onPress={() => void submitRound('LOSS')}>
                <Text style={styles.resultText}>✕ 敗</Text>
              </Pressable>
              <Pressable style={({ pressed }) => [styles.resultBtn, { backgroundColor: '#7c3aed' }, pressed && styles.pressed]} onPress={() => void submitRound('DRAW')}>
                <Text style={styles.resultText}>△ 和</Text>
              </Pressable>
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.acceptBtn,
                { backgroundColor: colors.primary },
                (confirming || myConfirmed) && styles.resultDisabled,
                pressed && styles.pressed,
              ]}
              onPress={() => void confirmResult()}
              disabled={confirming || myConfirmed}
            >
              <Text style={[styles.modeBtnText, { color: colors.primaryText }]}>
                {myConfirmed ? '等待對手確認...' : confirming ? '確認中...' : '確認對戰結果'}
              </Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.rejectBtn, { borderColor: colors.border }, pressed && styles.pressed]}
              onPress={() => {
                Alert.alert('結果不一致', '是否直接結束戰鬥？', [
                  { text: '取消', style: 'cancel' },
                  { text: '結束', style: 'destructive', onPress: () => void BattleService.forceFinishBattle(roomId, activeBattle.id) },
                ]);
              }}
            >
              <Text style={[styles.closeText, { color: colors.text }]}>結果不一致？直接結束</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={completionVisible} transparent animationType="fade" onRequestClose={() => setCompletionVisible(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>對戰結束</Text>
            <Text style={[styles.playerMeta, { color: colors.text }]}>{completionMessage}</Text>
            <View style={[styles.inviteModeBadge, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Text style={[styles.inviteModeText, { color: colors.primary }]}>{completionDeltaText}</Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.acceptBtn, { backgroundColor: colors.primary }, pressed && styles.pressed]}
              onPress={() => setCompletionVisible(false)}
            >
              <Text style={[styles.modeBtnText, { color: colors.primaryText }]}>知道了</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={noticeVisible} transparent animationType="fade" onRequestClose={() => setNoticeVisible(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>{noticeTitle}</Text>
            <Text style={[styles.playerMeta, { color: colors.textMuted }]}>{noticeMessage}</Text>
            <Pressable
              style={({ pressed }) => [styles.noticeOkButton, { backgroundColor: colors.primary }, pressed && styles.pressed]}
              onPress={() => setNoticeVisible(false)}
            >
              <Text style={[styles.modeBtnText, { color: colors.primaryText }]}>知道了</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: {},
  title: { fontSize: font(22, 20, 28), fontWeight: '800', marginBottom: scale(4) },
  subtitle: { fontSize: font(13, 12, 16), marginBottom: scale(10) },
  listWrap: { gap: scale(8), paddingBottom: scale(24) },
  bracketCard: { borderWidth: 1, borderRadius: 12, padding: scale(10), gap: scale(6) },
  playerRow: { borderWidth: 1, borderRadius: 12, padding: scale(10), flexDirection: 'row', alignItems: 'center', gap: scale(8) },
  playerName: { fontSize: font(15, 13, 18), fontWeight: '700' },
  playerMeta: { fontSize: font(12, 11, 15) },
  viewText: { fontSize: font(12, 11, 14), fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', paddingHorizontal: scale(20) },
  card: { borderWidth: 1, borderRadius: 12, padding: scale(14), gap: scale(8) },
  playerModalScroll: { maxHeight: scale(280) },
  playerModalScrollContent: { gap: scale(8), paddingBottom: scale(2) },
  cardTitle: { fontSize: font(18, 16, 22), fontWeight: '800' },
  modeButtons: { gap: scale(8), marginTop: scale(4) },
  modeBtn: { minHeight: scale(40), borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  modeBtnText: { fontSize: font(13, 12, 16), fontWeight: '800' },
  closeBtn: { minHeight: scale(40), borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontSize: font(13, 12, 16), fontWeight: '700' },
  inviteActions: { flexDirection: 'row', gap: scale(8) },
  inviteModeBadge: { borderWidth: 1, borderRadius: 10, paddingVertical: scale(8), paddingHorizontal: scale(10) },
  inviteModeText: { fontSize: font(12, 11, 15), fontWeight: '700', textAlign: 'center' },
  acceptBtn: { flex: 1, minHeight: scale(40), borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  noticeOkButton: { minHeight: scale(40), borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: scale(2) },
  rejectBtn: { flex: 1, minHeight: scale(40), borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  timelineCard: { borderWidth: 1, borderRadius: 10, padding: scale(8), gap: scale(6) },
  timelineRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timelineRowActive: { borderRadius: 8, backgroundColor: 'rgba(34,211,238,0.16)', paddingHorizontal: scale(4), paddingVertical: scale(3) },
  timelineRound: { width: scale(56), fontSize: font(11, 10, 13), fontWeight: '700' },
  timelineMine: { width: scale(28), textAlign: 'center', fontSize: font(18, 16, 22), fontWeight: '800' },
  timelineVs: { fontSize: font(10, 9, 12), fontWeight: '700' },
  timelineRival: { width: scale(28), textAlign: 'center', fontSize: font(18, 16, 22), fontWeight: '800' },
  resultRow: { flexDirection: 'row', gap: scale(8) },
  resultBtn: { flex: 1, minHeight: scale(40), borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  resultDisabled: { opacity: 0.55 },
  resultText: { color: '#fff', fontWeight: '800', fontSize: font(13, 12, 16) },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
});
