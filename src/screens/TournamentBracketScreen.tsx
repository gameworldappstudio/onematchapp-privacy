import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { collection, doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import Svg, { Path } from 'react-native-svg';
import ScreenContainer from '../components/ScreenContainer';
import { RootStackParamList } from '../types/navigation';
import { auth, db } from '../services/firebase';
import { font, scale } from '../utils/responsive';
import { useThemeMode } from '../context/ThemeContext';

type Props = NativeStackScreenProps<RootStackParamList, 'TournamentBracket'>;

type TournamentData = {
  rows: string[][];
  includeHost?: boolean;
  winnerPicks?: number[][];
  competitionStarted?: boolean;
  thirdPlacePick?: number;
  appliedBattleIds?: string[];
};

function normalizeBracketSize(maxPlayers: number) {
  const capped = Math.min(64, Math.max(2, maxPlayers));
  return 2 ** Math.ceil(Math.log2(capped));
}

function generateSeedRows(leafSlots: number, competitors: string[]) {
  const rows: string[][] = [];
  let rowSize = 1;
  while (rowSize <= leafSlots) {
    rows.push(Array.from({ length: rowSize }, () => ''));
    rowSize *= 2;
  }
  const leaves = rows[rows.length - 1] ?? [];
  for (let i = 0; i < leaves.length; i += 1) {
    leaves[i] = competitors[i] ?? '輪空';
  }
  return rows;
}

function shuffleNames(values: string[]) {
  const next = [...values];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = next[i];
    next[i] = next[j];
    next[j] = temp;
  }
  return next;
}

function createDefaultWinnerPicks(rows: string[][]) {
  return rows.slice(0, -1).map((row) => row.map(() => -1));
}

function isBye(value: string) {
  const v = value.trim();
  return v === '輪空';
}

function isEmptyNode(value: string) {
  return value.trim().length === 0;
}

function computeRowsWithWinners(baseRows: string[][], picks: number[][]) {
  const next = baseRows.map((row) => [...row]);
  for (let r = next.length - 2; r >= 0; r -= 1) {
    for (let c = 0; c < next[r].length; c += 1) {
      const left = next[r + 1]?.[c * 2] ?? '';
      const right = next[r + 1]?.[c * 2 + 1] ?? '';
      const leftBye = isBye(left);
      const rightBye = isBye(right);
      const leftEmpty = isEmptyNode(left);
      const rightEmpty = isEmptyNode(right);

      if ((leftEmpty && rightEmpty) || (leftBye && rightBye)) {
        next[r][c] = '';
        continue;
      }

      // 僅在「明確輪空 vs 有效選手」時自動晉級。
      if (leftBye && !rightBye && !rightEmpty) {
        next[r][c] = right;
        continue;
      }
      if (!leftBye && !leftEmpty && rightBye) {
        next[r][c] = left;
        continue;
      }

      // 任一側仍是空白節點（尚未決出）時，不可自動把另一側推到上層。
      if (leftEmpty || rightEmpty) {
        next[r][c] = '';
        continue;
      }

      const pick = picks[r]?.[c];
      if (pick === 0) {
        next[r][c] = left;
      } else if (pick === 1) {
        next[r][c] = right;
      } else {
        next[r][c] = '';
      }
    }
  }
  return next;
}

function distanceOfTouches(touches: Array<{ pageX: number; pageY: number }>) {
  if (touches.length < 2) {
    return 0;
  }
  const [a, b] = touches;
  const dx = a.pageX - b.pageX;
  const dy = a.pageY - b.pageY;
  return Math.sqrt(dx * dx + dy * dy);
}

export default function TournamentBracketScreen({ route }: Props) {
  const { roomId, roomName } = route.params;
  const { colors } = useThemeMode();
  const [hostId, setHostId] = useState('');
  const [rows, setRows] = useState<string[][]>([]);
  const [editVisible, setEditVisible] = useState(false);
  const [editRowIndex, setEditRowIndex] = useState(0);
  const [editCellIndex, setEditCellIndex] = useState(0);
  const [editValue, setEditValue] = useState('');
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewValue, setPreviewValue] = useState('');
  const [zoom, setZoom] = useState(1);
  const [includeHost, setIncludeHost] = useState(true);
  const [winnerPicks, setWinnerPicks] = useState<number[][]>([]);
  const [competitionStarted, setCompetitionStarted] = useState(false);
  const [thirdPlacePick, setThirdPlacePick] = useState(-1);
  const [winnerModalVisible, setWinnerModalVisible] = useState(false);
  const [winnerPickRow, setWinnerPickRow] = useState(0);
  const [winnerPickCell, setWinnerPickCell] = useState(0);
  const [participantPool, setParticipantPool] = useState<Array<{ id: string; name: string }>>([]);
  const [guideVisible, setGuideVisible] = useState(false);
  const [appliedBattleIds, setAppliedBattleIds] = useState<string[]>([]);
  const currentUid = auth?.currentUser?.uid ?? '';
  const canEdit = hostId === currentUid;
  const pinchStartDistanceRef = useRef(0);
  const pinchStartZoomRef = useRef(1);
  const rowsRef = useRef<string[][]>([]);
  const winnerPicksRef = useRef<number[][]>([]);
  const includeHostRef = useRef(true);
  const competitionStartedRef = useRef(false);
  const thirdPlacePickRef = useRef(-1);
  const appliedBattleIdsRef = useRef<string[]>([]);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    winnerPicksRef.current = winnerPicks;
  }, [winnerPicks]);

  useEffect(() => {
    includeHostRef.current = includeHost;
  }, [includeHost]);

  useEffect(() => {
    competitionStartedRef.current = competitionStarted;
  }, [competitionStarted]);

  useEffect(() => {
    thirdPlacePickRef.current = thirdPlacePick;
  }, [thirdPlacePick]);

  useEffect(() => {
    appliedBattleIdsRef.current = appliedBattleIds;
  }, [appliedBattleIds]);

  useEffect(() => {
    if (!db) {
      return;
    }

    let latestIncludeHost = includeHost;
    const unsubRoom = onSnapshot(doc(db, 'Matches', roomId), (snap) => {
      if (!snap.exists()) {
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const nextHostId = String(data.hostId ?? '');
      setHostId(nextHostId);
      const ids = Array.isArray(data.participantIds) ? (data.participantIds as string[]) : [];
      const names = (data.participantNames as Record<string, string>) ?? {};
      const pool = ids.map((id) => ({ id, name: names[id] ?? '玩家' }));
      setParticipantPool(pool);
      const competitors = pool
        .filter((item) => latestIncludeHost || item.id !== nextHostId)
        .map((item) => item.name);
      const maxPlayers = typeof data.maxPlayers === 'number' ? data.maxPlayers : 2;
      const bracketSize = normalizeBracketSize(maxPlayers);
      if (bracketSize >= 2) {
        const leafSlots = Math.min(64, Math.max(2, 2 ** Math.ceil(Math.log2(Math.max(2, competitors.length)))));
        const defaultRows = generateSeedRows(Math.min(bracketSize, leafSlots), competitors);
        setRows(prev => (prev.length ? prev : defaultRows));
        setWinnerPicks((prev) => (prev.length ? prev : createDefaultWinnerPicks(defaultRows)));
      }
    });

    const unsubBracket = onSnapshot(doc(db, 'Matches', roomId, 'Tournament', 'bracket'), (snap) => {
      if (!snap.exists()) {
        return;
      }
      const data = snap.data() as TournamentData;
      if (Array.isArray(data.rows)) {
        setRows(data.rows);
        const picks = Array.isArray(data.winnerPicks) ? data.winnerPicks : createDefaultWinnerPicks(data.rows);
        setWinnerPicks(picks);
      }
      if (typeof data.includeHost === 'boolean') {
        latestIncludeHost = data.includeHost;
        setIncludeHost(data.includeHost);
      }
      setCompetitionStarted(data.competitionStarted === true);
      if (typeof data.thirdPlacePick === 'number') {
        setThirdPlacePick(data.thirdPlacePick);
      }
      if (Array.isArray(data.appliedBattleIds)) {
        setAppliedBattleIds(data.appliedBattleIds.filter((item): item is string => typeof item === 'string'));
      }
    });

    return () => {
      unsubRoom();
      unsubBracket();
    };
  }, [roomId]);

  const computedRows = useMemo(() => computeRowsWithWinners(rows, winnerPicks), [rows, winnerPicks]);
  const rowsView = useMemo(() => computedRows.map((row, rowIdx) => ({ row, rowIdx })), [computedRows]);
  const nodeW = scale(110);
  const nodeH = scale(42);
  const rowGap = scale(28);
  const colGap = scale(10);
  const maxCols = rowsView.reduce((m, item) => Math.max(m, item.row.length), 0);
  const treeWidth = Math.max(scale(320), maxCols * nodeW + (maxCols - 1) * colGap + scale(20));
  const treeHeight = rowsView.length * nodeH + Math.max(0, rowsView.length - 1) * rowGap + scale(20);

  const layout = useMemo(() => {
    return rowsView.map(({ row, rowIdx }) => {
      const rowWidth = row.length * nodeW + Math.max(0, row.length - 1) * colGap;
      const startX = (treeWidth - rowWidth) / 2;
      return row.map((value, idx) => ({
        value,
        rowIdx,
        idx,
        x: startX + idx * (nodeW + colGap),
        y: scale(10) + rowIdx * (nodeH + rowGap),
      }));
    });
  }, [rowsView, nodeW, nodeH, colGap, rowGap, treeWidth]);

  const connectors = useMemo(() => {
    const paths: string[] = [];
    for (let r = 0; r < layout.length - 1; r += 1) {
      const parents = layout[r];
      const children = layout[r + 1];
      for (let p = 0; p < parents.length; p += 1) {
        const parent = parents[p];
        const childA = children[p * 2];
        const childB = children[p * 2 + 1];
        [childA, childB].forEach((child) => {
          if (!child) {
            return;
          }
          const px = parent.x + nodeW / 2;
          const py = parent.y + nodeH;
          const cx = child.x + nodeW / 2;
          const cy = child.y;
          const midY = py + (cy - py) * 0.55;
          paths.push(`M ${px} ${py} L ${px} ${midY} L ${cx} ${midY} L ${cx} ${cy}`);
        });
      }
    }
    return paths;
  }, [layout, nodeW, nodeH]);

  const saveRows = async (
    nextRows: string[][],
    nextIncludeHost = includeHost,
    nextWinnerPicks = winnerPicks,
    nextCompetitionStarted = competitionStarted,
    nextThirdPlacePick = thirdPlacePick,
    nextAppliedBattleIds = appliedBattleIds
  ) => {
    if (!db) {
      return;
    }
    await setDoc(
      doc(db, 'Matches', roomId, 'Tournament', 'bracket'),
      {
        rows: nextRows,
        includeHost: nextIncludeHost,
        winnerPicks: nextWinnerPicks,
        competitionStarted: nextCompetitionStarted,
        thirdPlacePick: nextThirdPlacePick,
        appliedBattleIds: nextAppliedBattleIds,
        updatedAt: serverTimestamp(),
        updatedBy: currentUid,
      },
      { merge: true }
    );
  };

  const formatNodePreview = (rowIdx: number, cellIdx: number, value: string) => {
    const totalRounds = rows.length;
    const roundNumber = Math.max(1, totalRounds - rowIdx);
    const matchNumber = cellIdx + 1;
    const trimmed = value.trim();
    const isLeaf = rowIdx === rows.length - 1;
    const stageLabel = rowIdx === 0 ? '冠軍' : `第 ${roundNumber} 輪`;

    if (trimmed.length === 0) {
      return `${stageLabel}（第 ${matchNumber} 組）\n尚未產生對戰組合，請先等待下層分出勝負。`;
    }
    if (isLeaf) {
      return `參賽者（第 ${matchNumber} 位）\n${trimmed}`;
    }
    return `${stageLabel}（第 ${matchNumber} 組）\n目前內容：${trimmed}`;
  };

  const openEdit = (rowIdx: number, cellIdx: number) => {
    const current = computedRows[rowIdx]?.[cellIdx] ?? '';
    const isLeaf = rowIdx === rows.length - 1;
    if (!canEdit) {
      setPreviewValue(formatNodePreview(rowIdx, cellIdx, current));
      setPreviewVisible(true);
      return;
    }
    if (!isLeaf) {
      if (!competitionStarted) {
        Alert.alert('尚未開始', '請先按「競技開始」，再回報對戰結果晉級。');
        return;
      }
      setWinnerPickRow(rowIdx);
      setWinnerPickCell(cellIdx);
      setWinnerModalVisible(true);
      return;
    }
    setEditRowIndex(rowIdx);
    setEditCellIndex(cellIdx);
    setEditValue(current);
    setEditVisible(true);
  };

  const applyEdit = async () => {
    const trimmed = editValue.trim();
    if (!trimmed) {
      Alert.alert('不可為空', '請輸入對陣內容，例如 A vs B');
      return;
    }
    const next = rows.map((r) => [...r]);
    next[editRowIndex][editCellIndex] = trimmed;
    setRows(next);
    setEditVisible(false);
    await saveRows(next, includeHost, winnerPicks);
  };

  const regenerateByCurrentPlayers = async (nextIncludeHost: boolean) => {
    const prevRows = rows;
    const prevPicks = winnerPicks;
    const prevIncludeHost = includeHost;
    const prevCompetitionStarted = competitionStarted;
    const prevThirdPlacePick = thirdPlacePick;
    const competitors = participantPool
      .filter((item) => nextIncludeHost || item.id !== hostId)
      .map((item) => item.name);
    const leafSlots = Math.min(64, Math.max(2, 2 ** Math.ceil(Math.log2(Math.max(2, competitors.length)))));
    const nextRows = generateSeedRows(leafSlots, competitors);
    const nextPicks = createDefaultWinnerPicks(nextRows);
    setRows(nextRows);
    setWinnerPicks(nextPicks);
    setIncludeHost(nextIncludeHost);
    setCompetitionStarted(false);
    setThirdPlacePick(-1);
    try {
      await saveRows(nextRows, nextIncludeHost, nextPicks, false, -1);
    } catch {
      setRows(prevRows);
      setWinnerPicks(prevPicks);
      setIncludeHost(prevIncludeHost);
      setCompetitionStarted(prevCompetitionStarted);
      setThirdPlacePick(prevThirdPlacePick);
      Alert.alert('更新失敗', '切換房主參賽失敗，請稍後再試。');
    }
  };

  const shuffleParticipants = async () => {
    const prevRows = rows;
    const prevPicks = winnerPicks;
    const prevCompetitionStarted = competitionStarted;
    const prevThirdPlacePick = thirdPlacePick;
    const competitors = participantPool
      .filter((item) => includeHost || item.id !== hostId)
      .map((item) => item.name);
    const shuffled = shuffleNames(competitors);
    const leafSlots = Math.min(64, Math.max(2, 2 ** Math.ceil(Math.log2(Math.max(2, shuffled.length)))));
    const nextRows = generateSeedRows(leafSlots, shuffled);
    const nextPicks = createDefaultWinnerPicks(nextRows);
    setRows(nextRows);
    setWinnerPicks(nextPicks);
    setCompetitionStarted(false);
    setThirdPlacePick(-1);
    try {
      await saveRows(nextRows, includeHost, nextPicks, false, -1);
    } catch {
      setRows(prevRows);
      setWinnerPicks(prevPicks);
      setCompetitionStarted(prevCompetitionStarted);
      setThirdPlacePick(prevThirdPlacePick);
      Alert.alert('抽籤失敗', '抽籤打亂參賽者位置失敗，請稍後再試。');
    }
  };

  const startCompetition = async () => {
    if (!canEdit) {
      return;
    }
    if (rows.length === 0) {
      Alert.alert('無法開始', '請先生成對陣表。');
      return;
    }
    const prevCompetitionStarted = competitionStarted;
    setCompetitionStarted(true);
    try {
      await saveRows(rows, includeHost, winnerPicks, true, thirdPlacePick, appliedBattleIds);
    } catch {
      setCompetitionStarted(prevCompetitionStarted);
      Alert.alert('開始失敗', '競技開始儲存失敗，請稍後再試。');
    }
  };

  const confirmShuffleParticipants = () => {
    Alert.alert(
      '確認抽籤打亂',
      '將重新隨機安排參賽者位置，且會重設目前晉級進度。是否繼續？',
      [
        { text: '取消', style: 'cancel' },
        { text: '確認', style: 'destructive', onPress: () => void shuffleParticipants() },
      ]
    );
  };

  const confirmStartCompetition = () => {
    Alert.alert(
      '確認開始競技',
      '開始後將依對戰結果推進樹狀圖。是否現在開始？',
      [
        { text: '取消', style: 'cancel' },
        { text: '開始', onPress: () => void startCompetition() },
      ]
    );
  };

  const resetBracket = async () => {
    if (!db || !canEdit) {
      return;
    }
    const firestore = db;
    try {
      await updateDoc(doc(firestore, 'Matches', roomId, 'Tournament', 'bracket'), {
        rows: [],
        includeHost,
        winnerPicks: [],
        competitionStarted: false,
        thirdPlacePick: -1,
        appliedBattleIds: [],
        updatedAt: serverTimestamp(),
        updatedBy: currentUid,
      }).catch(async () => {
        await setDoc(doc(firestore, 'Matches', roomId, 'Tournament', 'bracket'), {
          rows: [],
          includeHost,
          winnerPicks: [],
          competitionStarted: false,
          thirdPlacePick: -1,
          appliedBattleIds: [],
          updatedAt: serverTimestamp(),
          updatedBy: currentUid,
        });
      });
    } catch {
      Alert.alert('重置失敗', '重置對陣失敗，請稍後再試。');
      return;
    }
    setRows([]);
    setWinnerPicks([]);
    setCompetitionStarted(false);
    setThirdPlacePick(-1);
    setAppliedBattleIds([]);
  };

  const confirmResetBracket = () => {
    Alert.alert(
      '確認重置對陣',
      '重置後會清空目前對陣、晉級結果與競技狀態。是否繼續？',
      [
        { text: '取消', style: 'cancel' },
        { text: '重置', style: 'destructive', onPress: () => void resetBracket() },
      ]
    );
  };

  const applyWinnerPick = async (pick: number) => {
    if (!competitionStarted) {
      Alert.alert('尚未開始', '請先按「競技開始」，再回報勝負。');
      return;
    }
    const next = winnerPicks.map((row) => [...row]);
    if (!next[winnerPickRow]) {
      return;
    }
    next[winnerPickRow][winnerPickCell] = pick;
    const nextApplied = pick === -1 ? [] : appliedBattleIds;
    setWinnerPicks(next);
    if (pick === -1) {
      setAppliedBattleIds([]);
    }
    setWinnerModalVisible(false);
    await saveRows(rows, includeHost, next, competitionStarted, thirdPlacePick, nextApplied);
  };

  const championName = computedRows[0]?.[0]?.trim() ?? '';
  const finalLeft = (computedRows[1]?.[0] ?? '').trim();
  const finalRight = (computedRows[1]?.[1] ?? '').trim();
  const runnerUpName =
    championName && championName === finalLeft
      ? finalRight
      : championName && championName === finalRight
        ? finalLeft
        : '';
  const semifinalRow = computedRows[1] ?? [];
  const semifinalChildren = computedRows[2] ?? [];
  const semifinalLosers = useMemo(() => {
    if (computedRows.length < 3) {
      return ['', ''];
    }
    const loserOf = (semiIdx: number) => {
      const left = semifinalChildren[semiIdx * 2] ?? '';
      const right = semifinalChildren[semiIdx * 2 + 1] ?? '';
      const pick = winnerPicks[1]?.[semiIdx] ?? -1;
      if (pick === 0) {
        return right;
      }
      if (pick === 1) {
        return left;
      }
      return '';
    };
    return [loserOf(0), loserOf(1)];
  }, [computedRows.length, semifinalChildren, winnerPicks]);
  const thirdPlaceName =
    thirdPlacePick === 0 ? semifinalLosers[0] :
      thirdPlacePick === 1 ? semifinalLosers[1] : '';
  const fourthPlaceName =
    thirdPlacePick === 0 ? semifinalLosers[1] :
      thirdPlacePick === 1 ? semifinalLosers[0] : '';

  const applyThirdPlacePick = async (pick: number) => {
    if (!competitionStarted) {
      Alert.alert('尚未開始', '請先按「競技開始」，再決定第三名。');
      return;
    }
    setThirdPlacePick(pick);
    await saveRows(rows, includeHost, winnerPicks, competitionStarted, pick, appliedBattleIds);
  };

  useEffect(() => {
    if (!db) {
      return;
    }
    const unsubBattles = onSnapshot(collection(db, 'Matches', roomId, 'Battles'), (snap) => {
      if (!competitionStartedRef.current || rowsRef.current.length < 2) {
        return;
      }
      const docs = snap.docs
        .map((item) => ({ id: item.id, data: item.data() as Record<string, unknown> }))
        .filter((item) => {
          const status = String(item.data.status ?? '');
          const winnerUserId = typeof item.data.winnerUserId === 'string' ? item.data.winnerUserId : '';
          return (status === 'completed' || status === 'completed_forced') && winnerUserId.trim().length > 0;
        });

      void (async () => {
        let changed = false;
        let nextPicks = winnerPicksRef.current.map((row) => [...row]);
        let nextApplied = [...appliedBattleIdsRef.current];
        const currentRows = computeRowsWithWinners(rowsRef.current, nextPicks);

        const applyBattleToBracket = (playerAName: string, playerBName: string, winnerName: string) => {
          for (let r = currentRows.length - 2; r >= 0; r -= 1) {
            for (let c = 0; c < currentRows[r].length; c += 1) {
              const left = (currentRows[r + 1]?.[c * 2] ?? '').trim();
              const right = (currentRows[r + 1]?.[c * 2 + 1] ?? '').trim();
              if (!left || !right) {
                continue;
              }
              const pairMatch =
                (left === playerAName && right === playerBName) ||
                (left === playerBName && right === playerAName);
              if (!pairMatch) {
                continue;
              }
              if (nextPicks[r]?.[c] !== -1) {
                return false;
              }
              if (winnerName === left) {
                nextPicks[r][c] = 0;
                return true;
              }
              if (winnerName === right) {
                nextPicks[r][c] = 1;
                return true;
              }
              return false;
            }
          }
          return false;
        };

        for (const item of docs) {
          if (nextApplied.includes(item.id)) {
            continue;
          }
          const playerAName = String(item.data.playerAName ?? '').trim();
          const playerBName = String(item.data.playerBName ?? '').trim();
          const winnerUserId = String(item.data.winnerUserId ?? '').trim();
          const playerAId = String(item.data.playerAId ?? '').trim();
          const playerBId = String(item.data.playerBId ?? '').trim();
          const winnerName =
            winnerUserId === playerAId
              ? playerAName
              : winnerUserId === playerBId
                ? playerBName
                : '';
          if (!playerAName || !playerBName || !winnerName) {
            nextApplied.push(item.id);
            changed = true;
            continue;
          }
          const applied = applyBattleToBracket(playerAName, playerBName, winnerName);
          nextApplied.push(item.id);
          if (applied) {
            changed = true;
          }
        }

        if (!changed && nextApplied.length === appliedBattleIdsRef.current.length) {
          return;
        }
        setWinnerPicks(nextPicks);
        setAppliedBattleIds(nextApplied);
        await saveRows(
          rowsRef.current,
          includeHostRef.current,
          nextPicks,
          competitionStartedRef.current,
          thirdPlacePickRef.current,
          nextApplied
        );
      })();
    });
    return () => unsubBattles();
  }, [roomId]);

  const confirmToggleIncludeHost = () => {
    const nextIncludeHost = !includeHost;
    Alert.alert(
      '確認切換房主參賽',
      nextIncludeHost
        ? '將把房主加入對陣，並重設目前晉級進度。是否繼續？'
        : '將把房主移出對陣，並重設目前晉級進度。是否繼續？',
      [
        { text: '取消', style: 'cancel' },
        { text: '確認', style: 'destructive', onPress: () => void regenerateByCurrentPlayers(nextIncludeHost) },
      ]
    );
  };

  return (
    <ScreenContainer contentStyle={styles.container}>
      <Text style={[styles.title, { color: colors.text }]}>淘汰賽樹狀圖</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>房間：{roomName}</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>
        {canEdit ? '你是房主，可點擊任一對陣修改。' : '目前僅房主可修改對陣。'}
      </Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>
        勝者可由下往上晉級；需先按「競技開始」才會套用晉級結果。
      </Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>
        {championName ? `目前冠軍：${championName}` : '尚未決出冠軍'}
      </Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>
        競技狀態：{competitionStarted ? '進行中' : '未開始（僅抽籤/調整）'}
      </Text>
      {canEdit ? (
        <Pressable
          style={({ pressed }) => [styles.guideBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }, pressed && styles.pressed]}
          onPress={() => setGuideVisible(true)}
        >
          <Text style={[styles.guideBtnText, { color: colors.text }]}>操作說明</Text>
        </Pressable>
      ) : null}
      {canEdit ? (
        <Pressable
          style={({ pressed }) => [styles.resetBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }, pressed && styles.pressed]}
          onPress={() => {
            if (competitionStarted) {
              Alert.alert('競技進行中', '競技開始後不可切換房主參賽。若要重排，請先重置對陣。');
              return;
            }
            confirmToggleIncludeHost();
          }}
        >
          <Text style={[styles.resetText, { color: colors.text }]}>
            房主參賽：{includeHost ? '是' : '否'}（點擊切換）
          </Text>
        </Pressable>
      ) : null}
      {canEdit ? (
        <Pressable
          style={({ pressed }) => [styles.resetBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }, pressed && styles.pressed]}
          onPress={() => {
            if (competitionStarted) {
              Alert.alert('競技進行中', '競技開始後不可再抽籤打亂。若要重抽，請先重置對陣。');
              return;
            }
            confirmShuffleParticipants();
          }}
        >
          <Text style={[styles.resetText, { color: colors.text }]}>抽籤打亂參賽者位置</Text>
        </Pressable>
      ) : null}
      {canEdit ? (
        <Pressable
          style={({ pressed }) => [
            styles.resetBtn,
            { borderColor: colors.primary, backgroundColor: competitionStarted ? colors.surfaceAlt : colors.primary },
            pressed && styles.pressed,
          ]}
          onPress={confirmStartCompetition}
          disabled={competitionStarted}
        >
          <Text style={[styles.resetText, { color: competitionStarted ? colors.textMuted : colors.primaryText }]}>
            {competitionStarted ? '競技已開始' : '競技開始'}
          </Text>
        </Pressable>
      ) : null}
      {canEdit ? (
        <Pressable
          style={({ pressed }) => [styles.resetBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }, pressed && styles.pressed]}
          onPress={confirmResetBracket}
        >
          <Text style={[styles.resetText, { color: colors.text }]}>重置對陣（重新生成）</Text>
        </Pressable>
      ) : null}
      {computedRows.length >= 3 ? (
        <View style={[styles.thirdPlaceCard, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
          <Text style={[styles.thirdTitle, { color: colors.text }]}>第三名決定戰（半決賽敗者）</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            左側：{semifinalLosers[0] || '待決出'} ｜ 右側：{semifinalLosers[1] || '待決出'}
          </Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            {thirdPlaceName ? `目前第三名：${thirdPlaceName}` : '尚未決出第三名'}
          </Text>
          {canEdit ? (
            <View style={styles.thirdActions}>
              <Pressable
                style={({ pressed }) => [styles.thirdBtn, { borderColor: colors.border }, pressed && styles.pressed]}
                onPress={() => void applyThirdPlacePick(0)}
              >
                <Text style={[styles.actionText, { color: colors.text }]}>左側勝出</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.thirdBtn, { borderColor: colors.border }, pressed && styles.pressed]}
                onPress={() => void applyThirdPlacePick(1)}
              >
                <Text style={[styles.actionText, { color: colors.text }]}>右側勝出</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.thirdBtn, { borderColor: colors.border }, pressed && styles.pressed]}
                onPress={() => void applyThirdPlacePick(-1)}
              >
                <Text style={[styles.actionText, { color: colors.text }]}>清除</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.rankingsWrap}>
            <View style={styles.rankRow}>
              <Text style={[styles.rankTag, { color: colors.textMuted }]}>1st</Text>
              <Text style={[styles.rankName, { color: colors.text }]}>{championName || '待決出'}</Text>
            </View>
            <View style={styles.rankRow}>
              <Text style={[styles.rankTag, { color: colors.textMuted }]}>2nd</Text>
              <Text style={[styles.rankName, { color: colors.text }]}>{runnerUpName || '待決出'}</Text>
            </View>
            <View style={styles.rankRow}>
              <Text style={[styles.rankTag, { color: colors.textMuted }]}>3rd</Text>
              <Text style={[styles.rankName, { color: colors.text }]}>{thirdPlaceName || '待決出'}</Text>
            </View>
            <View style={styles.rankRow}>
              <Text style={[styles.rankTag, { color: colors.textMuted }]}>4th</Text>
              <Text style={[styles.rankName, { color: colors.text }]}>{fourthPlaceName || '待決出'}</Text>
            </View>
          </View>
        </View>
      ) : null}
      <View style={styles.zoomRow}>
        <Pressable
          style={({ pressed }) => [styles.zoomBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }, pressed && styles.pressed]}
          onPress={() => setZoom(prev => Math.max(0.7, Number((prev - 0.1).toFixed(2))))}
        >
          <Text style={[styles.zoomText, { color: colors.text }]}>-</Text>
        </Pressable>
        <Text style={[styles.subtitle, { color: colors.textMuted }]}>縮放 {Math.round(zoom * 100)}%</Text>
        <Pressable
          style={({ pressed }) => [styles.zoomBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }, pressed && styles.pressed]}
          onPress={() => setZoom(prev => Math.min(2, Number((prev + 0.1).toFixed(2))))}
        >
          <Text style={[styles.zoomText, { color: colors.text }]}>+</Text>
        </Pressable>
      </View>
      <ScrollView style={styles.treeScroll} contentContainerStyle={styles.treeContent} horizontal>
        <View
          style={styles.pinchLayer}
          onMoveShouldSetResponder={(evt) => evt.nativeEvent.touches.length === 2}
          onResponderGrant={(evt) => {
            if (evt.nativeEvent.touches.length >= 2) {
              pinchStartDistanceRef.current = distanceOfTouches(evt.nativeEvent.touches as Array<{ pageX: number; pageY: number }>);
              pinchStartZoomRef.current = zoom;
            }
          }}
          onResponderMove={(evt) => {
            if (evt.nativeEvent.touches.length < 2) {
              return;
            }
            const nowDist = distanceOfTouches(evt.nativeEvent.touches as Array<{ pageX: number; pageY: number }>);
            if (!pinchStartDistanceRef.current) {
              return;
            }
            const factor = nowDist / pinchStartDistanceRef.current;
            const next = Math.max(0.7, Math.min(2, Number((pinchStartZoomRef.current * factor).toFixed(2))));
            setZoom(next);
          }}
        >
          <View style={[styles.treeCanvas, { width: treeWidth * zoom, height: treeHeight * zoom, backgroundColor: colors.surface }]}>
            <View style={{ transform: [{ scale: zoom }], width: treeWidth, height: treeHeight }}>
              <Svg width={treeWidth} height={treeHeight} style={StyleSheet.absoluteFill}>
                {connectors.map((d, idx) => (
                  <Path key={`p-${idx}`} d={d} stroke={colors.border} strokeWidth={1.5} fill="none" />
                ))}
              </Svg>
              {layout.flatMap((row) =>
                row.map((node) => (
                  <Pressable
                    key={`node-${node.rowIdx}-${node.idx}`}
                    style={({ pressed }) => [
                      styles.seedNode,
                      {
                        left: node.x,
                        top: node.y,
                        width: nodeW,
                        height: nodeH,
                        borderColor: colors.border,
                        backgroundColor: colors.surfaceAlt,
                      },
                      pressed && styles.pressed,
                    ]}
                    onPress={() => openEdit(node.rowIdx, node.idx)}
                  >
                    <Text style={[styles.seedText, { color: colors.text }]}>
                      {node.value.trim() || ' '}
                    </Text>
                  </Pressable>
                ))
              )}
            </View>
          </View>
        </View>
      </ScrollView>

      <Modal visible={editVisible} transparent animationType="fade" onRequestClose={() => setEditVisible(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>編輯對陣</Text>
            <TextInput
              style={[styles.input, { borderColor: colors.border, color: colors.text, backgroundColor: colors.surfaceAlt }]}
              value={editValue}
              onChangeText={setEditValue}
              placeholder="例如：A玩家 vs B玩家"
              placeholderTextColor={colors.textMuted}
            />
            <View style={styles.modalActions}>
              <Pressable style={({ pressed }) => [styles.actionBtn, { borderColor: colors.border }, pressed && styles.pressed]} onPress={() => setEditVisible(false)}>
                <Text style={[styles.actionText, { color: colors.text }]}>取消</Text>
              </Pressable>
              <Pressable style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.primary, borderColor: colors.primary }, pressed && styles.pressed]} onPress={() => void applyEdit()}>
                <Text style={[styles.actionText, { color: colors.primaryText }]}>儲存</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={previewVisible} transparent animationType="fade" onRequestClose={() => setPreviewVisible(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>對戰資訊</Text>
            <Text style={[styles.previewText, { color: colors.text }]}>{previewValue}</Text>
            <Pressable
              style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.primary, borderColor: colors.primary }, pressed && styles.pressed]}
              onPress={() => setPreviewVisible(false)}
            >
              <Text style={[styles.actionText, { color: colors.primaryText }]}>關閉</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={guideVisible} transparent animationType="fade" onRequestClose={() => setGuideVisible(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>房主操作說明</Text>
            <Text style={[styles.previewText, { color: colors.text }]}>
              1. 先按「抽籤打亂參賽者位置」，把參賽者隨機分到最下層。
            </Text>
            <Text style={[styles.previewText, { color: colors.text }]}>
              2. 確認對戰表後按「競技開始」。開始前，勝負不會推進樹圖。
            </Text>
            <Text style={[styles.previewText, { color: colors.text }]}>
              3. 競技開始後，玩家在房內對戰中心完成對戰，樹狀圖會自動晉級。
            </Text>
            <Text style={[styles.previewText, { color: colors.text }]}>
              4. 如需更正，你可手動點節點選擇左右勝者，作為備援覆蓋。
            </Text>
            <Text style={[styles.previewText, { color: colors.text }]}>
              5. 第三名請在「第三名決定戰」區塊選擇勝者，不會擠在主樹圖中。
            </Text>
            <Pressable
              style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.primary, borderColor: colors.primary }, pressed && styles.pressed]}
              onPress={() => setGuideVisible(false)}
            >
              <Text style={[styles.actionText, { color: colors.primaryText }]}>我知道了</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={winnerModalVisible} transparent animationType="fade" onRequestClose={() => setWinnerModalVisible(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>選擇晉級者</Text>
            <Text style={[styles.previewText, { color: colors.textMuted }]}>
              從下層兩位中選出勝者，會自動晉級到此節點。
            </Text>
            <Pressable
              style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.primary, borderColor: colors.primary }, pressed && styles.pressed]}
              onPress={() => void applyWinnerPick(0)}
            >
              <Text style={[styles.actionText, { color: colors.primaryText }]}>
                左側勝出：{computedRows[winnerPickRow + 1]?.[winnerPickCell * 2] ?? '（空）'}
              </Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.primary, borderColor: colors.primary }, pressed && styles.pressed]}
              onPress={() => void applyWinnerPick(1)}
            >
              <Text style={[styles.actionText, { color: colors.primaryText }]}>
                右側勝出：{computedRows[winnerPickRow + 1]?.[winnerPickCell * 2 + 1] ?? '（空）'}
              </Text>
            </Pressable>
            <View style={styles.modalActions}>
              <Pressable
                style={({ pressed }) => [styles.actionBtn, { borderColor: colors.border }, pressed && styles.pressed]}
                onPress={() => void applyWinnerPick(-1)}
              >
                <Text style={[styles.actionText, { color: colors.text }]}>清除此節點</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.actionBtn, { borderColor: colors.border }, pressed && styles.pressed]}
                onPress={() => setWinnerModalVisible(false)}
              >
                <Text style={[styles.actionText, { color: colors.text }]}>取消</Text>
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
  title: { fontSize: font(22, 20, 28), fontWeight: '800', marginBottom: scale(6) },
  subtitle: { fontSize: font(12, 11, 15), marginBottom: scale(4) },
  guideBtn: { borderWidth: 1, borderRadius: 10, minHeight: scale(36), alignItems: 'center', justifyContent: 'center', marginBottom: scale(10) },
  guideBtnText: { fontSize: font(12, 11, 15), fontWeight: '700' },
  resetBtn: { borderWidth: 1, borderRadius: 10, minHeight: scale(38), alignItems: 'center', justifyContent: 'center', marginBottom: scale(10) },
  resetText: { fontSize: font(12, 11, 15), fontWeight: '700' },
  zoomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: scale(10), marginBottom: scale(8) },
  zoomBtn: { width: scale(30), height: scale(30), borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  zoomText: { fontSize: font(16, 14, 20), fontWeight: '800' },
  thirdPlaceCard: { borderWidth: 1, borderRadius: 10, padding: scale(10), marginBottom: scale(10), gap: scale(4) },
  thirdTitle: { fontSize: font(14, 13, 17), fontWeight: '800' },
  thirdActions: { flexDirection: 'row', gap: scale(8), marginTop: scale(6) },
  thirdBtn: { flex: 1, borderWidth: 1, borderRadius: 10, minHeight: scale(36), alignItems: 'center', justifyContent: 'center' },
  rankingsWrap: { marginTop: scale(8), gap: scale(6) },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: scale(8) },
  rankTag: { fontSize: font(10, 9, 12), fontWeight: '800', minWidth: scale(26) },
  rankName: { fontSize: font(12, 11, 15), fontWeight: '700' },
  treeScroll: { flex: 1 },
  treeContent: { paddingBottom: scale(24), paddingHorizontal: scale(8) },
  pinchLayer: { alignItems: 'center', justifyContent: 'center' },
  treeCanvas: { borderRadius: 12, borderWidth: 1, borderColor: '#3f4d63', overflow: 'hidden' },
  seedNode: {
    position: 'absolute',
    borderWidth: 1,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: scale(6),
    paddingVertical: scale(3),
  },
  seedText: { fontSize: font(10, 9, 12), fontWeight: '700', textAlign: 'center', lineHeight: font(12, 11, 14) },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', paddingHorizontal: scale(20) },
  modalCard: { borderWidth: 1, borderRadius: 12, padding: scale(12), gap: scale(10) },
  modalTitle: { fontSize: font(17, 15, 21), fontWeight: '800' },
  input: { borderWidth: 1, borderRadius: 10, minHeight: scale(42), paddingHorizontal: scale(10), fontSize: font(13, 12, 16) },
  modalActions: { flexDirection: 'row', gap: scale(8) },
  actionBtn: { flex: 1, borderWidth: 1, borderRadius: 10, minHeight: scale(40), alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: font(13, 12, 16), fontWeight: '800' },
  previewText: { fontSize: font(14, 12, 18), lineHeight: font(20, 18, 24), marginBottom: scale(2) },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
});
