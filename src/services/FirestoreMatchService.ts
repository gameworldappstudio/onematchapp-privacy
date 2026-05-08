import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { MatchStatus } from '../constants';
import { normalizeMatchRegion, type MatchHubRegion } from '../constants/matchRegion';
import { MatchRoom } from '../types';
import { auth, db, isFirebaseConfigured } from './firebase';
import { trimToUtf8Bytes } from '../utils/text';

const HOUR_MS = 60 * 60 * 1000;
const OPEN_MATCHES_CACHE_TTL_MS = 20 * 1000;
const OPEN_STATUS = '等待對手中'.replace(/\s+/g, '');
const MATCHED_STATUS = '已配對'.replace(/\s+/g, '');

type NewMatchInput = {
  hostId: string;
  hostName: string;
  region: MatchHubRegion;
  roomName: string;
  gameType: MatchRoom['gameType'];
  customGameName?: string;
  maxPlayers: number;
  durationHours: number;
  locationName: string;
  venueRules: string;
  startTime: string;
  endTime: string;
  isCompetitive?: boolean;
  tournamentRules?: string;
  roomPassword?: string;
};

type JoinMatchResult = {
  ok: boolean;
  reason?: 'not_found' | 'closed' | 'expired' | 'already_joined' | 'full' | 'occupied_in_other_room' | 'banned' | 'wrong_password';
};

type DeleteMatchResult = {
  ok: boolean;
  reason?: 'not_found' | 'not_host';
};

type LeaveMatchResult = {
  ok: boolean;
  reason?: 'not_found' | 'host_cannot_leave' | 'not_in_room';
};

type KickParticipantResult = {
  ok: boolean;
  reason?: 'not_found' | 'not_host' | 'cannot_kick_host' | 'target_not_in_room';
};

function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

function isValidDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value);
}

function assertFirebaseReady() {
  if (!isFirebaseConfigured || !db || !auth?.currentUser) {
    throw new Error('Firebase 尚未完成連線或未登入。');
  }
}

function tsToIso(value: unknown, fallbackIso: string) {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return fallbackIso;
}

function mapDocToMatchRoom(id: string, data: Record<string, unknown>): MatchRoom {
  const createdAtIso = tsToIso(data.createdAt, new Date().toISOString());
  const startTimeIso = tsToIso(data.startTime, createdAtIso);
  const endTimeIso = tsToIso(data.endTime, new Date(new Date(startTimeIso).getTime() + HOUR_MS).toISOString());
  const expireAtIso = tsToIso(data.expireAt, endTimeIso);

  const participantIds = Array.isArray(data.participantIds)
    ? data.participantIds.filter((item): item is string => typeof item === 'string')
    : [];
  const hostId = typeof data.hostId === 'string' ? data.hostId : '';
  const hostName = typeof data.hostName === 'string' ? data.hostName : '房主';
  const normalizedParticipantIds = participantIds.length ? participantIds : [hostId];

  const rawNames =
    typeof data.participantNames === 'object' && data.participantNames !== null
      ? (data.participantNames as Record<string, string>)
      : {};
  const participantNames: Record<string, string> = {};
  normalizedParticipantIds.forEach((uid) => {
    participantNames[uid] =
      typeof rawNames[uid] === 'string' && rawNames[uid].trim().length > 0
        ? rawNames[uid]
        : uid === hostId
          ? hostName
          : '未命名玩家';
  });
  const rawIntros =
    typeof data.participantIntros === 'object' && data.participantIntros !== null
      ? (data.participantIntros as Record<string, string>)
      : {};
  const participantIntros: Record<string, string> = {};
  normalizedParticipantIds.forEach((uid) => {
    participantIntros[uid] = typeof rawIntros[uid] === 'string' ? rawIntros[uid] : '';
  });
  const rawStats =
    typeof data.participantStats === 'object' && data.participantStats !== null
      ? (data.participantStats as Record<string, Record<string, unknown>>)
      : {};
  const participantStats: Record<string, { powerLevel: number; win: number; draw: number; loss: number }> = {};
  normalizedParticipantIds.forEach((uid) => {
    const stat = rawStats[uid] ?? {};
    participantStats[uid] = {
      powerLevel: typeof stat.powerLevel === 'number' ? stat.powerLevel : 1000,
      win: typeof stat.win === 'number' ? stat.win : 0,
      draw: typeof stat.draw === 'number' ? stat.draw : 0,
      loss: typeof stat.loss === 'number' ? stat.loss : 0,
    };
  });

  return {
    id,
    region: normalizeMatchRegion(data.region),
    hostId,
    hostName,
    roomName: typeof data.roomName === 'string' ? data.roomName : '未命名房間',
    gameType: (typeof data.gameType === 'string' ? data.gameType : 'O') as MatchRoom['gameType'],
    customGameName: typeof data.customGameName === 'string' ? data.customGameName : '',
    maxPlayers: Math.max(2, Math.min(64, Number(data.maxPlayers) || 2)),
    durationHours: Math.max(1, Math.min(24, Number(data.durationHours) || 1)),
    currentPlayers: Math.max(1, Number(data.currentPlayers) || normalizedParticipantIds.length),
    participantIds: normalizedParticipantIds,
    participantNames,
    participantIntros,
    participantStats,
    bannedUserIds: Array.isArray(data.bannedUserIds)
      ? data.bannedUserIds.filter((item): item is string => typeof item === 'string')
      : [],
    locationName: typeof data.locationName === 'string' ? data.locationName : '',
    venueRules: typeof data.venueRules === 'string' ? data.venueRules : '',
    isCompetitive: Boolean(data.isCompetitive),
    tournamentRules: typeof data.tournamentRules === 'string' ? data.tournamentRules : '',
    hasPassword: Boolean(data.hasPassword),
    startTime: startTimeIso,
    endTime: endTimeIso,
    expireAt: expireAtIso,
    status: (typeof data.status === 'string' ? data.status : MatchStatus.OPEN) as MatchStatus,
    createdAt: createdAtIso,
  };
}

type OpenMatchesCacheEntry = {
  uid: string;
  region: MatchHubRegion;
  items: MatchRoom[];
  cachedAt: number;
};

let openMatchesCache: OpenMatchesCacheEntry | null = null;

function invalidateOpenMatchesCache() {
  openMatchesCache = null;
}

export const FirestoreMatchService = {
  async isCurrentUserAdmin(): Promise<boolean> {
    assertFirebaseReady();
    const uid = auth!.currentUser!.uid;
    const adminRef = doc(db!, 'Admins', uid);
    const adminSnap = await getDoc(adminRef);
    return adminSnap.exists();
  },

  async getOpenMatches(options?: { forceRefresh?: boolean; region?: MatchHubRegion }): Promise<MatchRoom[]> {
    assertFirebaseReady();
    const uid = auth!.currentUser!.uid;
    const region = options?.region ?? 'HK';
    if (!options?.forceRefresh && openMatchesCache && openMatchesCache.uid === uid && openMatchesCache.region === region) {
      if (Date.now() - openMatchesCache.cachedAt <= OPEN_MATCHES_CACHE_TTL_MS) {
        return openMatchesCache.items;
      }
    }

    const q = query(
      collection(db!, 'Matches'),
      where('expireAt', '>', Timestamp.fromDate(new Date())),
      orderBy('expireAt', 'asc'),
      limit(80)
    );
    const snapshot = await getDocs(q);
    const matches = snapshot.docs.map((item) => mapDocToMatchRoom(item.id, item.data() as Record<string, unknown>));
    const openMatches = matches
      .filter((item) => Date.now() < new Date(item.expireAt).getTime())
      .filter((item) => item.region === region)
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
    openMatchesCache = {
      uid,
      region,
      items: openMatches,
      cachedAt: Date.now(),
    };
    return openMatches;
  },

  async getUserActiveRoom(userId: string): Promise<MatchRoom | null> {
    assertFirebaseReady();
    const q = query(
      collection(db!, 'Matches'),
      where('participantIds', 'array-contains', userId),
      where('expireAt', '>', Timestamp.fromDate(new Date())),
      orderBy('expireAt', 'asc'),
      limit(1)
    );
    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      return null;
    }
    const item = snapshot.docs[0];
    return mapDocToMatchRoom(item.id, item.data() as Record<string, unknown>);
  },

  async createMatch(input: NewMatchInput): Promise<MatchRoom> {
    assertFirebaseReady();

    const createdAt = new Date();
    const parsedStart = new Date(input.startTime);
    const startAtMs = Number.isNaN(parsedStart.getTime()) ? createdAt.getTime() : parsedStart.getTime();
    const durationHours = Math.max(1, Math.min(24, input.durationHours));
    const computedEndAtMs = startAtMs + durationHours * HOUR_MS;
    const endAtMs = Math.max(startAtMs + HOUR_MS, computedEndAtMs);
    const today = getTodayDateKey();

    const matchRef = doc(collection(db!, 'Matches'));
    const userRef = doc(db!, 'Users', auth!.currentUser!.uid);
    const membershipRef = doc(db!, 'Memberships', auth!.currentUser!.uid);

    // Pre-normalize legacy/incomplete user docs so Matches.create rule
    // `roomCountOk()` can safely read a valid int roomCount.
    const preUserSnap = await getDoc(userRef);
    if (!preUserSnap.exists()) {
      throw new Error('PROFILE_NOT_FOUND');
    }
    const preUserData = preUserSnap.data() as Record<string, unknown>;
    await setDoc(
      userRef,
      {
        uid:
          typeof preUserData.uid === 'string' && preUserData.uid.trim().length > 0
            ? preUserData.uid
            : auth!.currentUser!.uid,
        displayName:
          typeof preUserData.displayName === 'string' && preUserData.displayName.trim().length > 0
            ? preUserData.displayName.trim()
            : input.hostName.trim() || '香港訓練員',
        powerLevel: typeof preUserData.powerLevel === 'number' ? preUserData.powerLevel : 1000,
        win: typeof preUserData.win === 'number' ? preUserData.win : 0,
        draw: typeof preUserData.draw === 'number' ? preUserData.draw : 0,
        loss: typeof preUserData.loss === 'number' ? preUserData.loss : 0,
        intro: typeof preUserData.intro === 'string' ? preUserData.intro : '',
        roomCount:
          typeof preUserData.roomCount === 'number'
            ? Math.max(0, Math.min(2, preUserData.roomCount))
            : 0,
        lastResetDate: isValidDateKey(preUserData.lastResetDate) ? preUserData.lastResetDate : today,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    await runTransaction(db!, async (transaction) => {
      const userSnap = await transaction.get(userRef);
      const membershipSnap = await transaction.get(membershipRef);
      if (!userSnap.exists()) {
        throw new Error('PROFILE_NOT_FOUND');
      }
      const userData = userSnap.data() as Record<string, unknown>;
      const membershipData = membershipSnap.exists() ? (membershipSnap.data() as Record<string, unknown>) : null;
      const vipExpireAt =
        membershipData && typeof membershipData.vipExpireAt === 'string'
          ? membershipData.vipExpireAt
          : '';
      const isVipActive = vipExpireAt ? new Date(vipExpireAt).getTime() > Date.now() : false;
      const currentResetDate =
        typeof userData.lastResetDate === 'string' && userData.lastResetDate.trim().length > 0
          ? userData.lastResetDate
          : today;
      const currentCount = typeof userData.roomCount === 'number' ? userData.roomCount : 0;
      const normalizedCount = currentResetDate === today ? currentCount : 0;
      if (!isVipActive && normalizedCount >= 2) {
        throw new Error('ROOM_LIMIT_REACHED');
      }

      transaction.set(matchRef, {
        hostId: input.hostId,
        hostName: input.hostName.trim() || '房主',
        region: input.region,
        roomName: input.roomName.trim(),
        gameType: input.gameType,
        customGameName: (input.customGameName ?? '').trim(),
        maxPlayers: Math.max(2, Math.min(64, input.maxPlayers)),
        durationHours,
        currentPlayers: 1,
        participantIds: [input.hostId],
        participantNames: {
          [input.hostId]: input.hostName.trim() || '房主',
        },
        participantIntros: {
          [input.hostId]:
            typeof userData.intro === 'string' ? trimToUtf8Bytes(userData.intro, 60) : '',
        },
        participantStats: {
          [input.hostId]: {
            powerLevel: typeof userData.powerLevel === 'number' ? userData.powerLevel : 1000,
            win: typeof userData.win === 'number' ? userData.win : 0,
            draw: typeof userData.draw === 'number' ? userData.draw : 0,
            loss: typeof userData.loss === 'number' ? userData.loss : 0,
          },
        },
        bannedUserIds: [],
        locationName: input.locationName.trim(),
        venueRules: input.venueRules.trim(),
        isCompetitive: Boolean(input.isCompetitive),
        tournamentRules: (input.tournamentRules ?? '').trim(),
        hasPassword: (input.roomPassword ?? '').trim().length > 0,
        roomPassword: (input.roomPassword ?? '').trim(),
        startTime: Timestamp.fromMillis(startAtMs),
        endTime: Timestamp.fromMillis(endAtMs),
        expireAt: Timestamp.fromMillis(endAtMs),
        status: OPEN_STATUS,
        createdAt: serverTimestamp(),
      });

      transaction.update(userRef, {
        uid: typeof userData.uid === 'string' && userData.uid.trim().length > 0 ? userData.uid : auth!.currentUser!.uid,
        displayName:
          typeof userData.displayName === 'string' && userData.displayName.trim().length > 0
            ? userData.displayName.trim()
            : input.hostName.trim() || '香港訓練員',
        powerLevel: typeof userData.powerLevel === 'number' ? userData.powerLevel : 1000,
        win: typeof userData.win === 'number' ? userData.win : 0,
        draw: typeof userData.draw === 'number' ? userData.draw : 0,
        loss: typeof userData.loss === 'number' ? userData.loss : 0,
        intro: typeof userData.intro === 'string' ? userData.intro : '',
        roomCount: isVipActive ? normalizedCount : normalizedCount + 1,
        lastResetDate: today,
        updatedAt: serverTimestamp(),
      });
    });

    const created = await getDoc(matchRef);
    const createdRoom = mapDocToMatchRoom(created.id, created.data() as Record<string, unknown>);
    invalidateOpenMatchesCache();
    return createdRoom;
  },

  async joinMatch(matchId: string, userId: string, userName: string, userIntro: string, roomPassword?: string): Promise<JoinMatchResult> {
    assertFirebaseReady();
    const occupiedRoom = await this.getUserActiveRoom(userId);
    if (occupiedRoom && occupiedRoom.id !== matchId) {
      return { ok: false, reason: 'occupied_in_other_room' };
    }

    const roomRef = doc(db!, 'Matches', matchId);

    try {
      await runTransaction(db!, async (transaction) => {
        const roomSnap = await transaction.get(roomRef);
        if (!roomSnap.exists()) {
          throw new Error('not_found');
        }
        const room = mapDocToMatchRoom(roomSnap.id, roomSnap.data() as Record<string, unknown>);

        if (room.status !== MatchStatus.OPEN) {
          throw new Error('closed');
        }
        if (Date.now() >= new Date(room.expireAt).getTime()) {
          throw new Error('expired');
        }
        if (room.participantIds.includes(userId)) {
          throw new Error('already_joined');
        }
        if (room.bannedUserIds.includes(userId)) {
          throw new Error('banned');
        }
        if (room.currentPlayers >= room.maxPlayers) {
          throw new Error('full');
        }
        const rawRoomPassword = typeof (roomSnap.data() as Record<string, unknown>).roomPassword === 'string'
          ? ((roomSnap.data() as Record<string, unknown>).roomPassword as string)
          : '';
        const normalizedRoomPassword = rawRoomPassword.trim();
        const normalizedInputPassword = (roomPassword ?? '').trim();
        if (normalizedRoomPassword.length > 0 && normalizedInputPassword !== normalizedRoomPassword) {
          throw new Error('wrong_password');
        }

        const nextCurrentPlayers = room.currentPlayers + 1;
        const nextStatus = nextCurrentPlayers >= room.maxPlayers ? MATCHED_STATUS : OPEN_STATUS;
        const userRef = doc(db!, 'Users', userId);
        const userSnap = await transaction.get(userRef);
        const userData = userSnap.exists() ? (userSnap.data() as Record<string, unknown>) : {};
        transaction.update(roomRef, {
          participantIds: [...room.participantIds, userId],
          participantNames: {
            ...room.participantNames,
            [userId]: userName.trim() || '玩家',
          },
          participantIntros: {
            ...(room.participantIntros ?? {}),
            [userId]: trimToUtf8Bytes(userIntro.trim(), 60),
          },
          participantStats: {
            ...(room.participantStats ?? {}),
            [userId]: {
              powerLevel: typeof userData.powerLevel === 'number' ? userData.powerLevel : 1000,
              win: typeof userData.win === 'number' ? userData.win : 0,
              draw: typeof userData.draw === 'number' ? userData.draw : 0,
              loss: typeof userData.loss === 'number' ? userData.loss : 0,
            },
          },
          currentPlayers: nextCurrentPlayers,
          status: nextStatus,
        });
      });
      invalidateOpenMatchesCache();
      return { ok: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'not_found';
      return { ok: false, reason: reason as JoinMatchResult['reason'] };
    }
  },

  async deleteMatch(matchId: string, requesterId: string): Promise<DeleteMatchResult> {
    assertFirebaseReady();
    const roomRef = doc(db!, 'Matches', matchId);
    const adminRef = doc(db!, 'Admins', requesterId);
    try {
      await runTransaction(db!, async (transaction) => {
        const roomSnap = await transaction.get(roomRef);
        if (!roomSnap.exists()) {
          throw new Error('not_found');
        }
        const room = roomSnap.data() as Record<string, unknown>;
        const adminSnap = await transaction.get(adminRef);
        const isAdmin = adminSnap.exists();
        if (room.hostId !== requesterId && !isAdmin) {
          throw new Error('not_host');
        }
        transaction.delete(roomRef);
      });
      invalidateOpenMatchesCache();
      return { ok: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'not_found';
      return { ok: false, reason: reason as DeleteMatchResult['reason'] };
    }
  },

  async leaveMatch(matchId: string, userId: string): Promise<LeaveMatchResult> {
    assertFirebaseReady();
    const roomRef = doc(db!, 'Matches', matchId);
    try {
      await runTransaction(db!, async (transaction) => {
        const roomSnap = await transaction.get(roomRef);
        if (!roomSnap.exists()) {
          throw new Error('not_found');
        }
        const room = mapDocToMatchRoom(roomSnap.id, roomSnap.data() as Record<string, unknown>);
        if (room.hostId === userId) {
          throw new Error('host_cannot_leave');
        }
        if (!room.participantIds.includes(userId)) {
          throw new Error('not_in_room');
        }
        const nextParticipantIds = room.participantIds.filter((id) => id !== userId);
        const nextParticipantNames = { ...room.participantNames };
        const nextParticipantIntros = { ...(room.participantIntros ?? {}) };
        const nextParticipantStats = { ...(room.participantStats ?? {}) };
        delete nextParticipantNames[userId];
        delete nextParticipantIntros[userId];
        delete nextParticipantStats[userId];
        transaction.update(roomRef, {
          participantIds: nextParticipantIds,
          participantNames: nextParticipantNames,
          participantIntros: nextParticipantIntros,
          participantStats: nextParticipantStats,
          currentPlayers: Math.max(1, nextParticipantIds.length),
          status: OPEN_STATUS,
        });
      });
      invalidateOpenMatchesCache();
      return { ok: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'not_found';
      return { ok: false, reason: reason as LeaveMatchResult['reason'] };
    }
  },

  async kickParticipant(matchId: string, requesterId: string, targetUserId: string): Promise<KickParticipantResult> {
    assertFirebaseReady();
    const roomRef = doc(db!, 'Matches', matchId);
    try {
      await runTransaction(db!, async (transaction) => {
        const roomSnap = await transaction.get(roomRef);
        if (!roomSnap.exists()) {
          throw new Error('not_found');
        }
        const room = mapDocToMatchRoom(roomSnap.id, roomSnap.data() as Record<string, unknown>);
        if (room.hostId !== requesterId) {
          throw new Error('not_host');
        }
        if (targetUserId === room.hostId) {
          throw new Error('cannot_kick_host');
        }
        if (!room.participantIds.includes(targetUserId)) {
          throw new Error('target_not_in_room');
        }

        const nextParticipantIds = room.participantIds.filter((id) => id !== targetUserId);
        const nextParticipantNames = { ...room.participantNames };
        const nextParticipantIntros = { ...(room.participantIntros ?? {}) };
        const nextParticipantStats = { ...(room.participantStats ?? {}) };
        delete nextParticipantNames[targetUserId];
        delete nextParticipantIntros[targetUserId];
        delete nextParticipantStats[targetUserId];
        const nextBannedUserIds = room.bannedUserIds.includes(targetUserId)
          ? room.bannedUserIds
          : [...room.bannedUserIds, targetUserId];

        transaction.update(roomRef, {
          participantIds: nextParticipantIds,
          participantNames: nextParticipantNames,
          participantIntros: nextParticipantIntros,
          participantStats: nextParticipantStats,
          bannedUserIds: nextBannedUserIds,
          currentPlayers: Math.max(1, nextParticipantIds.length),
          status: OPEN_STATUS,
        });
      });
      invalidateOpenMatchesCache();
      return { ok: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'not_found';
      return { ok: false, reason: reason as KickParticipantResult['reason'] };
    }
  },

  invalidateCache() {
    invalidateOpenMatchesCache();
  },
};
