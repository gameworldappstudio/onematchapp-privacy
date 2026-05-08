import {
  arrayUnion,
  addDoc,
  collection,
  doc,
  getDocs,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  Timestamp,
} from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from './firebase';
import { BattleInvite, BattleMode, BattleSession, RoundResult } from '../types';

function assertReady() {
  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    throw new Error('FIREBASE_NOT_READY');
  }
}

function tsToIso(value: unknown) {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date().toISOString();
}

function modeToTargetWins(mode: BattleMode) {
  if (mode === 'BO1') {
    return 1;
  }
  if (mode === 'BO3') {
    return 2;
  }
  return 3;
}

function modeToMaxRounds(mode: BattleMode) {
  if (mode === 'BO1') {
    return 1;
  }
  if (mode === 'BO3') {
    return 3;
  }
  return 5;
}

function toDateKey(value: unknown) {
  if (typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    return value;
  }
  return new Date().toISOString().slice(0, 10);
}

function normalizeIntro(value: unknown) {
  if (typeof value !== 'string') {
    return '';
  }
  let bytes = 0;
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    const charBytes =
      code <= 0x7f
        ? 1
        : code <= 0x7ff
          ? 2
          : code <= 0xffff
            ? 3
            : 4;
    if (bytes + charBytes > 120) {
      break;
    }
    out += ch;
    bytes += charBytes;
  }
  return out;
}

function mapInvite(roomId: string, id: string, raw: Record<string, unknown>): BattleInvite {
  return {
    id,
    roomId,
    fromUserId: String(raw.fromUserId ?? ''),
    fromUserName: String(raw.fromUserName ?? '玩家'),
    toUserId: String(raw.toUserId ?? ''),
    toUserName: String(raw.toUserName ?? '玩家'),
    mode: (raw.mode as BattleMode) ?? 'BO1',
    status: (raw.status as BattleInvite['status']) ?? 'pending',
    createdAt: tsToIso(raw.createdAt),
  };
}

function tsToMs(value: unknown): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  if (typeof value === 'string') {
    const t = Date.parse(value);
    if (!Number.isNaN(t)) {
      return t;
    }
  }
  return 0;
}

function mapBattle(roomId: string, id: string, raw: Record<string, unknown>): BattleSession {
  return {
    id,
    roomId,
    playerAId: String(raw.playerAId ?? ''),
    playerAName: String(raw.playerAName ?? '玩家A'),
    playerBId: String(raw.playerBId ?? ''),
    playerBName: String(raw.playerBName ?? '玩家B'),
    participantIds: Array.isArray(raw.participantIds) ? (raw.participantIds as string[]) : [],
    mode: (raw.mode as BattleMode) ?? 'BO1',
    targetWins: Number(raw.targetWins ?? 1),
    status: (raw.status as BattleSession['status']) ?? 'active',
    submissionsByUser: (raw.submissionsByUser as Record<string, RoundResult[]>) ?? {},
    confirmedUserIds: Array.isArray(raw.confirmedUserIds) ? (raw.confirmedUserIds as string[]) : [],
    appliedUserIds: Array.isArray(raw.appliedUserIds) ? (raw.appliedUserIds as string[]) : [],
    appliedToProfile: Boolean(raw.appliedToProfile),
    winnerUserId: raw.winnerUserId ? String(raw.winnerUserId) : null,
    createdAt: tsToIso(raw.createdAt),
    updatedAt: tsToIso(raw.updatedAt),
  };
}

function computeConsensusRounds(battle: BattleSession): Array<RoundResult | null> {
  const a = battle.submissionsByUser[battle.playerAId] ?? [];
  const b = battle.submissionsByUser[battle.playerBId] ?? [];
  const maxLen = Math.max(a.length, b.length);
  const rounds: Array<RoundResult | null> = [];

  for (let i = 0; i < maxLen; i += 1) {
    const ar = a[i];
    const br = b[i];
    if (!ar || !br) {
      rounds.push(null);
      continue;
    }
    if (ar === 'DRAW' && br === 'DRAW') {
      rounds.push('DRAW');
      continue;
    }
    if (ar === 'WIN' && br === 'LOSS') {
      rounds.push('WIN');
      continue;
    }
    if (ar === 'LOSS' && br === 'WIN') {
      rounds.push('LOSS');
      continue;
    }
    rounds.push(null);
  }
  return rounds;
}

function computeScore(battle: BattleSession) {
  const consensus = computeConsensusRounds(battle);
  let aWins = 0;
  let bWins = 0;
  let draws = 0;
  consensus.forEach((value) => {
    if (value === 'WIN') {
      aWins += 1;
    } else if (value === 'LOSS') {
      bWins += 1;
    } else if (value === 'DRAW') {
      draws += 1;
    }
  });
  return { aWins, bWins, draws, consensus };
}

function computeMatchOutcome(battle: BattleSession): 'A_WIN' | 'B_WIN' | 'DRAW' {
  if (battle.winnerUserId === battle.playerAId) {
    return 'A_WIN';
  }
  if (battle.winnerUserId === battle.playerBId) {
    return 'B_WIN';
  }
  const maxRounds = modeToMaxRounds(battle.mode);
  const targetWins = battle.targetWins;
  const consensus = computeConsensusRounds(battle).slice(0, maxRounds);
  let aWins = 0;
  let bWins = 0;
  for (const round of consensus) {
    if (round === 'WIN') {
      aWins += 1;
    } else if (round === 'LOSS') {
      bWins += 1;
    }
    if (aWins >= targetWins) {
      return 'A_WIN';
    }
    if (bWins >= targetWins) {
      return 'B_WIN';
    }
  }
  return 'DRAW';
}

function isRoundPairValid(left: RoundResult | undefined, right: RoundResult | undefined) {
  if (!left || !right) {
    return false;
  }
  if (left === 'DRAW') {
    return right === 'DRAW';
  }
  if (left === 'WIN') {
    return right === 'LOSS';
  }
  return right === 'WIN';
}

function validateForConfirm(battle: BattleSession): { ok: boolean; reason?: string } {
  const a = battle.submissionsByUser[battle.playerAId] ?? [];
  const b = battle.submissionsByUser[battle.playerBId] ?? [];
  const maxRounds = modeToMaxRounds(battle.mode);
  for (let i = 0; i < maxRounds; i += 1) {
    const av = a[i];
    const bv = b[i];
    if (!av && !bv) {
      break;
    }
    if (!isRoundPairValid(av, bv)) {
      return { ok: false, reason: `第 ${i + 1} 局雙方結果不一致，請修正後再確認。` };
    }
    const partial = {
      ...battle,
      submissionsByUser: {
        ...battle.submissionsByUser,
        [battle.playerAId]: a.slice(0, i + 1),
        [battle.playerBId]: b.slice(0, i + 1),
      },
    };
    const score = computeScore(partial);
    if (score.aWins >= battle.targetWins || score.bWins >= battle.targetWins) {
      return { ok: true };
    }
  }
  const fullA = a.filter(Boolean).length;
  const fullB = b.filter(Boolean).length;
  if (fullA < maxRounds || fullB < maxRounds) {
    return { ok: false, reason: '尚未完成足夠局數，請先完成對戰。' };
  }
  return { ok: true };
}

export const BattleService = {
  async sendInvite(params: {
    roomId: string;
    fromUserId: string;
    fromUserName: string;
    toUserId: string;
    toUserName: string;
    mode: BattleMode;
  }): Promise<{ ok: true } | { ok: false; reason: 'target_busy' | 'cooldown' | 'already_pending'; cooldownMs?: number }> {
    assertReady();
    const now = Date.now();
    const tenSecondsMs = 10_000;
    const invitesRef = collection(db!, 'Matches', params.roomId, 'BattleInvites');
    const battlesRef = collection(db!, 'Matches', params.roomId, 'Battles');

    // If either side is already in an active battle, block new invite.
    const fromBattlesSnap = await getDocs(query(battlesRef, where('participantIds', 'array-contains', params.fromUserId), limit(20)));
    const toBattlesSnap = await getDocs(query(battlesRef, where('participantIds', 'array-contains', params.toUserId), limit(20)));
    const hasActiveBattle = [...fromBattlesSnap.docs, ...toBattlesSnap.docs].some((item) => {
      const raw = item.data() as Record<string, unknown>;
      return raw.status === 'active';
    });
    if (hasActiveBattle) {
      return { ok: false, reason: 'target_busy' };
    }

    // Prevent duplicated pending invites and enforce 10s cooldown after decline.
    const pairInvitesSnap = await getDocs(
      query(
        invitesRef,
        where('fromUserId', '==', params.fromUserId),
        where('toUserId', '==', params.toUserId),
        limit(20)
      )
    );
    for (const item of pairInvitesSnap.docs) {
      const raw = item.data() as Record<string, unknown>;
      const status = String(raw.status ?? '');
      if (status === 'pending') {
        return { ok: false, reason: 'already_pending' };
      }
      if (status === 'declined') {
        const updatedMs = tsToMs(raw.updatedAt);
        const remaining = tenSecondsMs - (now - updatedMs);
        if (updatedMs > 0 && remaining > 0) {
          return { ok: false, reason: 'cooldown', cooldownMs: remaining };
        }
      }
    }

    const ref = collection(db!, 'Matches', params.roomId, 'BattleInvites');
    await addDoc(ref, {
      ...params,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  },

  listenIncomingInvites(roomId: string, uid: string, onData: (items: BattleInvite[]) => void) {
    assertReady();
    const ref = collection(db!, 'Matches', roomId, 'BattleInvites');
    const q = query(
      ref,
      where('toUserId', '==', uid),
      limit(20)
    );
    return onSnapshot(q, (snap) => {
      const items = snap.docs
        .map((item) => mapInvite(roomId, item.id, item.data() as Record<string, unknown>))
        .filter((item) => item.status === 'pending')
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 5);
      onData(items);
    });
  },

  async respondInvite(params: {
    roomId: string;
    inviteId: string;
    accepted: boolean;
    responderId: string;
  }): Promise<BattleSession | null> {
    assertReady();
    const inviteRef = doc(db!, 'Matches', params.roomId, 'BattleInvites', params.inviteId);
    const battleCollectionRef = collection(db!, 'Matches', params.roomId, 'Battles');
    if (params.accepted) {
      const mineBattlesSnap = await getDocs(query(battleCollectionRef, where('participantIds', 'array-contains', params.responderId), limit(20)));
      const hasMineActive = mineBattlesSnap.docs.some((item) => {
        const raw = item.data() as Record<string, unknown>;
        return raw.status === 'active';
      });
      if (hasMineActive) {
        throw new Error('你目前正在對戰中，請先完成當前對戰。');
      }
    }
    return runTransaction(db!, async (tx) => {
      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists()) {
        throw new Error('INVITE_NOT_FOUND');
      }
      const invite = mapInvite(params.roomId, inviteSnap.id, inviteSnap.data() as Record<string, unknown>);
      if (invite.status !== 'pending') {
        throw new Error('INVITE_ALREADY_RESOLVED');
      }
      if (invite.toUserId !== params.responderId) {
        throw new Error('NOT_TARGET_USER');
      }
      tx.update(inviteRef, {
        status: params.accepted ? 'accepted' : 'declined',
        updatedAt: serverTimestamp(),
      });

      if (!params.accepted) {
        return null;
      }

      const battleRef = doc(battleCollectionRef);
      const targetWins = modeToTargetWins(invite.mode);
      tx.set(battleRef, {
        roomId: params.roomId,
        inviteId: invite.id,
        playerAId: invite.fromUserId,
        playerAName: invite.fromUserName,
        playerBId: invite.toUserId,
        playerBName: invite.toUserName,
        participantIds: [invite.fromUserId, invite.toUserId],
        mode: invite.mode,
        targetWins,
        status: 'active',
        submissionsByUser: {
          [invite.fromUserId]: [],
          [invite.toUserId]: [],
        },
        confirmedUserIds: [],
        appliedUserIds: [],
        appliedToProfile: false,
        winnerUserId: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        id: battleRef.id,
        roomId: params.roomId,
        playerAId: invite.fromUserId,
        playerAName: invite.fromUserName,
        playerBId: invite.toUserId,
        playerBName: invite.toUserName,
        participantIds: [invite.fromUserId, invite.toUserId],
        mode: invite.mode,
        targetWins,
        status: 'active',
        submissionsByUser: {
          [invite.fromUserId]: [],
          [invite.toUserId]: [],
        },
        confirmedUserIds: [],
        appliedUserIds: [],
        appliedToProfile: false,
        winnerUserId: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } satisfies BattleSession;
    });
  },

  listenActiveBattle(roomId: string, uid: string, onData: (battle: BattleSession | null) => void) {
    assertReady();
    const ref = collection(db!, 'Matches', roomId, 'Battles');
    const q = query(
      ref,
      where('participantIds', 'array-contains', uid),
      limit(10)
    );
    return onSnapshot(q, (snap) => {
      const items = snap.docs
        .map((item) => mapBattle(roomId, item.id, item.data() as Record<string, unknown>))
        .filter((item) => item.status === 'active')
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      if (!items.length) {
        onData(null);
        return;
      }
      onData(items[0]);
    });
  },

  listenLatestBattle(roomId: string, uid: string, onData: (battle: BattleSession | null) => void) {
    assertReady();
    const ref = collection(db!, 'Matches', roomId, 'Battles');
    const q = query(
      ref,
      where('participantIds', 'array-contains', uid),
      limit(20)
    );
    return onSnapshot(q, (snap) => {
      const items = snap.docs
        .map((item) => mapBattle(roomId, item.id, item.data() as Record<string, unknown>))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      onData(items[0] ?? null);
    });
  },

  async submitRoundResult(params: {
    roomId: string;
    battleId: string;
    uid: string;
    roundIndex: number;
    result: RoundResult;
  }) {
    assertReady();
    const battleRef = doc(db!, 'Matches', params.roomId, 'Battles', params.battleId);
    await runTransaction(db!, async (tx) => {
      const snap = await tx.get(battleRef);
      if (!snap.exists()) {
        throw new Error('BATTLE_NOT_FOUND');
      }
      const battle = mapBattle(params.roomId, snap.id, snap.data() as Record<string, unknown>);
      if (!battle.participantIds.includes(params.uid)) {
        throw new Error('NOT_PARTICIPANT');
      }
      const maxRounds = modeToMaxRounds(battle.mode);
      if (params.roundIndex < 0 || params.roundIndex >= maxRounds) {
        throw new Error('ROUND_OUT_OF_RANGE');
      }
      const arr = [...(battle.submissionsByUser[params.uid] ?? [])];
      if (params.roundIndex > arr.length) {
        throw new Error('請先完成前一局再填寫下一局。');
      }
      if (params.roundIndex === arr.length) {
        arr.push(params.result);
      } else {
        arr[params.roundIndex] = params.result;
      }
      const nextSubmissions = {
        ...battle.submissionsByUser,
        [params.uid]: arr.slice(0, maxRounds),
      };
      tx.update(battleRef, {
        submissionsByUser: nextSubmissions,
        confirmedUserIds: [],
        updatedAt: serverTimestamp(),
      });
    });
  },

  async confirmBattleResult(params: { roomId: string; battleId: string; uid: string }) {
    assertReady();
    const battleRef = doc(db!, 'Matches', params.roomId, 'Battles', params.battleId);
    await runTransaction(db!, async (tx) => {
      const snap = await tx.get(battleRef);
      if (!snap.exists()) {
        throw new Error('BATTLE_NOT_FOUND');
      }
      const battle = mapBattle(params.roomId, snap.id, snap.data() as Record<string, unknown>);
      if (!battle.participantIds.includes(params.uid)) {
        throw new Error('NOT_PARTICIPANT');
      }
      const checked = validateForConfirm(battle);
      if (!checked.ok) {
        throw new Error(checked.reason ?? 'RESULT_NOT_READY');
      }
      const confirmed = Array.from(new Set([...(battle.confirmedUserIds ?? []), params.uid]));
      const allConfirmed = confirmed.length >= 2;
      if (!allConfirmed) {
        tx.update(battleRef, {
          confirmedUserIds: confirmed,
          updatedAt: serverTimestamp(),
        });
        return;
      }
      const outcome = computeMatchOutcome(battle);
      const winnerUserId =
        outcome === 'A_WIN' ? battle.playerAId : outcome === 'B_WIN' ? battle.playerBId : null;
      tx.update(battleRef, {
        confirmedUserIds: confirmed,
        status: 'completed',
        winnerUserId,
        updatedAt: serverTimestamp(),
      });
    });
    // Settlement is handled by screen observer after battle status change.
  },

  async forceFinishBattle(roomId: string, battleId: string) {
    assertReady();
    const ref = doc(db!, 'Matches', roomId, 'Battles', battleId);
    await updateDoc(ref, {
      status: 'completed_forced',
      updatedAt: serverTimestamp(),
    });
  },

  async applyBattleResultForCurrentUser(roomId: string, battleId: string, uid: string) {
    assertReady();
    const battleRef = doc(db!, 'Matches', roomId, 'Battles', battleId);
    const userRef = doc(db!, 'Users', uid);
    const battleSnap = await getDoc(battleRef);
    if (!battleSnap.exists()) {
      return;
    }
    const battle = mapBattle(roomId, battleSnap.id, battleSnap.data() as Record<string, unknown>);
    if (battle.status === 'active' || !battle.participantIds.includes(uid)) {
      return;
    }

    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      return;
    }
    const data = userSnap.data() as Record<string, unknown>;
    const appliedUserIds = Array.isArray(battle.appliedUserIds) ? battle.appliedUserIds : [];
    const isA = uid === battle.playerAId;
    const outcome = computeMatchOutcome(battle);
    const won = (isA && outcome === 'A_WIN') || (!isA && outcome === 'B_WIN');
    const lost = (isA && outcome === 'B_WIN') || (!isA && outcome === 'A_WIN');
    const drawed = outcome === 'DRAW';
    const history = Array.isArray(data.battleHistory) ? [...(data.battleHistory as Array<Record<string, unknown>>)] : [];
    const alreadyHasThisBattle = history.some((item) => String(item.id ?? '') === battle.id);
    if (appliedUserIds.includes(uid) && alreadyHasThisBattle) {
      return;
    }
    if (alreadyHasThisBattle) {
      await updateDoc(battleRef, {
        appliedUserIds: arrayUnion(uid),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const win = (typeof data.win === 'number' ? data.win : 0) + (won ? 1 : 0);
    const draw = (typeof data.draw === 'number' ? data.draw : 0) + (drawed ? 1 : 0);
    const loss = (typeof data.loss === 'number' ? data.loss : 0) + (lost ? 1 : 0);
    const prevPower = typeof data.powerLevel === 'number' ? data.powerLevel : 1000;
    const powerLevel = 1000 + win * 20 - loss * 10;
    const delta = powerLevel - prevPower;
    const result: 'WIN' | 'LOSS' | 'DRAW' = won ? 'WIN' : lost ? 'LOSS' : 'DRAW';
    history.unshift({
      id: battle.id,
      againstUid: isA ? battle.playerBId : battle.playerAId,
      againstName: isA ? battle.playerBName : battle.playerAName,
      mode: battle.mode,
      result,
      delta,
      createdAt: new Date().toISOString(),
    });

    await setDoc(userRef, {
      uid: typeof data.uid === 'string' && data.uid.trim().length > 0 ? data.uid : uid,
      displayName: typeof data.displayName === 'string' && data.displayName.trim().length > 0
        ? data.displayName
        : (isA ? battle.playerAName : battle.playerBName),
      intro: normalizeIntro(data.intro),
      roomCount: typeof data.roomCount === 'number' ? Math.max(0, Math.min(2, data.roomCount)) : 0,
      lastResetDate: toDateKey(data.lastResetDate),
      win,
      draw,
      loss,
      powerLevel,
      battleHistory: history.slice(0, 10),
      updatedAt: serverTimestamp(),
    }, { merge: true });

    await updateDoc(battleRef, {
      appliedUserIds: arrayUnion(uid),
      updatedAt: serverTimestamp(),
    });
    const afterSnap = await getDoc(battleRef);
    if (afterSnap.exists()) {
      const afterData = afterSnap.data() as Record<string, unknown>;
      const afterApplied = Array.isArray(afterData.appliedUserIds) ? (afterData.appliedUserIds as string[]) : [];
      if (afterApplied.length >= 2 && !afterData.appliedToProfile) {
        await updateDoc(battleRef, {
          appliedToProfile: true,
          updatedAt: serverTimestamp(),
        });
      }
    }
  },

  async applyBattleResultIfNeeded(roomId: string, battleId: string) {
    assertReady();
    const battleRef = doc(db!, 'Matches', roomId, 'Battles', battleId);
    await runTransaction(db!, async (tx) => {
      const battleSnap = await tx.get(battleRef);
      if (!battleSnap.exists()) {
        return;
      }
      const battle = mapBattle(roomId, battleSnap.id, battleSnap.data() as Record<string, unknown>);
      if (battle.status === 'active' || battle.appliedToProfile) {
        return;
      }
      const score = computeScore(battle);
      const outcome = computeMatchOutcome(battle);
      const userARef = doc(db!, 'Users', battle.playerAId);
      const userBRef = doc(db!, 'Users', battle.playerBId);
      const userASnap = await tx.get(userARef);
      const userBSnap = await tx.get(userBRef);
      if (!userASnap.exists() || !userBSnap.exists()) {
        return;
      }
      const aData = userASnap.data() as Record<string, unknown>;
      const bData = userBSnap.data() as Record<string, unknown>;
      const aWin = typeof aData.win === 'number' ? aData.win : 0;
      const aDraw = typeof aData.draw === 'number' ? aData.draw : 0;
      const aLoss = typeof aData.loss === 'number' ? aData.loss : 0;
      const bWin = typeof bData.win === 'number' ? bData.win : 0;
      const bDraw = typeof bData.draw === 'number' ? bData.draw : 0;
      const bLoss = typeof bData.loss === 'number' ? bData.loss : 0;

      const aNext = {
        win: aWin + (outcome === 'A_WIN' ? 1 : 0),
        draw: aDraw + (outcome === 'DRAW' ? 1 : 0),
        loss: aLoss + (outcome === 'B_WIN' ? 1 : 0),
      };
      const bNext = {
        win: bWin + (outcome === 'B_WIN' ? 1 : 0),
        draw: bDraw + (outcome === 'DRAW' ? 1 : 0),
        loss: bLoss + (outcome === 'A_WIN' ? 1 : 0),
      };
      const aPower = 1000 + aNext.win * 20 - aNext.loss * 10;
      const bPower = 1000 + bNext.win * 20 - bNext.loss * 10;
      const aDelta = aPower - (typeof aData.powerLevel === 'number' ? aData.powerLevel : 1000);
      const bDelta = bPower - (typeof bData.powerLevel === 'number' ? bData.powerLevel : 1000);
      const aHistory = Array.isArray(aData.battleHistory) ? [...(aData.battleHistory as Array<Record<string, unknown>>)] : [];
      const bHistory = Array.isArray(bData.battleHistory) ? [...(bData.battleHistory as Array<Record<string, unknown>>)] : [];
      const createdAt = new Date().toISOString();
      const aResult: 'WIN' | 'LOSS' | 'DRAW' = outcome === 'A_WIN' ? 'WIN' : outcome === 'B_WIN' ? 'LOSS' : 'DRAW';
      const bResult: 'WIN' | 'LOSS' | 'DRAW' = outcome === 'B_WIN' ? 'WIN' : outcome === 'A_WIN' ? 'LOSS' : 'DRAW';
      aHistory.unshift({
        id: battle.id,
        againstUid: battle.playerBId,
        againstName: battle.playerBName,
        mode: battle.mode,
        result: aResult,
        delta: aDelta,
        createdAt,
      });
      bHistory.unshift({
        id: battle.id,
        againstUid: battle.playerAId,
        againstName: battle.playerAName,
        mode: battle.mode,
        result: bResult,
        delta: bDelta,
        createdAt,
      });
      tx.update(userARef, {
        uid: typeof aData.uid === 'string' && aData.uid.trim().length > 0 ? aData.uid : battle.playerAId,
        displayName: typeof aData.displayName === 'string' && aData.displayName.trim().length > 0 ? aData.displayName : battle.playerAName,
        intro: normalizeIntro(aData.intro),
        roomCount: typeof aData.roomCount === 'number' ? Math.max(0, Math.min(2, aData.roomCount)) : 0,
        lastResetDate: toDateKey(aData.lastResetDate),
        ...aNext,
        powerLevel: aPower,
        battleHistory: aHistory.slice(0, 10),
        updatedAt: serverTimestamp(),
      });
      tx.update(userBRef, {
        uid: typeof bData.uid === 'string' && bData.uid.trim().length > 0 ? bData.uid : battle.playerBId,
        displayName: typeof bData.displayName === 'string' && bData.displayName.trim().length > 0 ? bData.displayName : battle.playerBName,
        intro: normalizeIntro(bData.intro),
        roomCount: typeof bData.roomCount === 'number' ? Math.max(0, Math.min(2, bData.roomCount)) : 0,
        lastResetDate: toDateKey(bData.lastResetDate),
        ...bNext,
        powerLevel: bPower,
        battleHistory: bHistory.slice(0, 10),
        updatedAt: serverTimestamp(),
      });
      tx.update(battleRef, { appliedToProfile: true, updatedAt: serverTimestamp() });
    });
  },
};

export const BattleScore = {
  compute: computeScore,
};
