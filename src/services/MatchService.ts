import AsyncStorage from '@react-native-async-storage/async-storage';
import { MatchStatus } from '../constants';
import { normalizeMatchRegion, type MatchHubRegion } from '../constants/matchRegion';
import { MatchRoom } from '../types';

const MATCHES_KEY = 'one-match:matches';
const HOUR_MS = 60 * 60 * 1000;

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
};

type JoinMatchResult = {
  ok: boolean;
  reason?: 'not_found' | 'closed' | 'expired' | 'already_joined' | 'full' | 'occupied_in_other_room' | 'banned';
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

async function readMatches(): Promise<MatchRoom[]> {
  const raw = await AsyncStorage.getItem(MATCHES_KEY);
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw) as MatchRoom[];
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.map(room => {
      const participantIds = Array.isArray(room.participantIds) ? room.participantIds : [room.hostId];
      const participantNamesRaw = room.participantNames ?? {};
      const bannedUserIds = Array.isArray(room.bannedUserIds)
        ? room.bannedUserIds.filter(id => typeof id === 'string' && id.trim().length > 0)
        : [];
      const participantNames: Record<string, string> = {};
      participantIds.forEach(id => {
        if (typeof participantNamesRaw[id] === 'string' && participantNamesRaw[id].trim().length > 0) {
          participantNames[id] = participantNamesRaw[id].trim();
        } else if (id === room.hostId && typeof room.hostName === 'string' && room.hostName.trim().length > 0) {
          participantNames[id] = room.hostName.trim();
        } else {
          participantNames[id] = '未命名玩家';
        }
      });
      const currentPlayers =
        typeof room.currentPlayers === 'number' && room.currentPlayers > 0
          ? room.currentPlayers
          : participantIds.length;
      const derivedDuration =
        Math.round((new Date(room.expireAt).getTime() - new Date(room.createdAt).getTime()) / HOUR_MS) || 12;
      const safeEndAtMs = getSafeRoomEndAtMs(room);

      return {
        ...room,
        region: normalizeMatchRegion(room.region),
        maxPlayers: Math.max(2, Math.min(32, room.maxPlayers ?? 2)),
        durationHours: Math.max(1, Math.min(24, room.durationHours ?? derivedDuration)),
        participantIds,
        participantNames,
        bannedUserIds,
        currentPlayers,
        venueRules: typeof room.venueRules === 'string' ? room.venueRules : '',
        customGameName: typeof room.customGameName === 'string' ? room.customGameName : '',
        endTime: new Date(safeEndAtMs).toISOString(),
        expireAt: new Date(safeEndAtMs).toISOString(),
      };
    });
  } catch {
    return [];
  }
}

async function writeMatches(matches: MatchRoom[]) {
  await AsyncStorage.setItem(MATCHES_KEY, JSON.stringify(matches));
}

function getSafeRoomEndAtMs(room: MatchRoom) {
  const startAtMs = new Date(room.startTime).getTime();
  const parsedEndMs = new Date(room.endTime).getTime();
  const parsedExpireMs = new Date(room.expireAt).getTime();
  const fallbackDurationMs = Math.max(1, Math.min(24, Number(room.durationHours) || 1)) * HOUR_MS;

  let endAtMs = Number.isFinite(parsedEndMs)
    ? parsedEndMs
    : Number.isFinite(parsedExpireMs)
      ? parsedExpireMs
      : Number.isFinite(startAtMs)
        ? startAtMs + fallbackDurationMs
        : Date.now();

  if (Number.isFinite(startAtMs)) {
    // 房間上限 24 小時，避免異常資料造成房間永久存在
    const maxAllowedEndAtMs = startAtMs + 24 * HOUR_MS;
    endAtMs = Math.min(endAtMs, maxAllowedEndAtMs);
    endAtMs = Math.max(endAtMs, startAtMs + HOUR_MS);
  }
  return endAtMs;
}

function isNotExpired(room: MatchRoom) {
  return Date.now() < getSafeRoomEndAtMs(room);
}

export const MatchService = {
  async getUserActiveRoom(userId: string): Promise<MatchRoom | null> {
    const matches = await readMatches();
    const room = matches.find(item => isNotExpired(item) && item.participantIds.includes(userId));
    return room ?? null;
  },

  async createMatch(input: NewMatchInput): Promise<MatchRoom> {
    const createdAt = new Date();
    const durationHours = Math.max(1, Math.min(24, input.durationHours));
    const parsedStart = new Date(input.startTime);
    const parsedEnd = new Date(input.endTime);
    const startAtMs = Number.isNaN(parsedStart.getTime()) ? createdAt.getTime() : parsedStart.getTime();
    const rawEndAtMs = Number.isNaN(parsedEnd.getTime())
      ? startAtMs + durationHours * HOUR_MS
      : parsedEnd.getTime();
    const endAtMs = Math.max(startAtMs + HOUR_MS, Math.min(rawEndAtMs, startAtMs + 24 * HOUR_MS));
    const expireAt = new Date(endAtMs);

    const newMatch: MatchRoom = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      region: input.region,
      hostId: input.hostId,
      hostName: input.hostName,
      roomName: input.roomName.trim(),
      gameType: input.gameType,
      customGameName: (input.customGameName ?? '').trim(),
      maxPlayers: Math.max(2, Math.min(32, input.maxPlayers)),
      durationHours,
      currentPlayers: 1,
      participantIds: [input.hostId],
      participantNames: { [input.hostId]: input.hostName.trim() || '房主' },
      bannedUserIds: [],
      locationName: input.locationName.trim(),
      venueRules: input.venueRules.trim(),
      startTime: input.startTime,
      endTime: new Date(endAtMs).toISOString(),
      expireAt: expireAt.toISOString(),
      status: MatchStatus.OPEN,
      createdAt: createdAt.toISOString(),
    };

    const matches = await readMatches();
    const nextMatches = [newMatch, ...matches];
    await writeMatches(nextMatches);
    return newMatch;
  },

  async getOpenMatches(): Promise<MatchRoom[]> {
    const matches = await readMatches();
    const validMatches = matches.filter(isNotExpired);

    // 順手清掉本地過期資料，避免越積越多
    if (validMatches.length !== matches.length) {
      await writeMatches(validMatches);
    }

    return validMatches.sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
    );
  },

  async joinMatch(matchId: string, userId: string, userName: string): Promise<JoinMatchResult> {
    const matches = await readMatches();
    const occupiedRoom = matches.find(room => isNotExpired(room) && room.participantIds.includes(userId));
    if (occupiedRoom && occupiedRoom.id !== matchId) {
      return { ok: false, reason: 'occupied_in_other_room' };
    }

    const index = matches.findIndex(room => room.id === matchId);
    if (index < 0) {
      return { ok: false, reason: 'not_found' };
    }

    const room = matches[index];
    if (room.status !== MatchStatus.OPEN) {
      return { ok: false, reason: 'closed' };
    }

    if (Date.now() >= new Date(room.expireAt).getTime()) {
      return { ok: false, reason: 'expired' };
    }

    if (room.participantIds.includes(userId)) {
      return { ok: false, reason: 'already_joined' };
    }
    if (room.bannedUserIds.includes(userId)) {
      return { ok: false, reason: 'banned' };
    }

    if (room.currentPlayers >= room.maxPlayers) {
      return { ok: false, reason: 'full' };
    }

    const nextCurrentPlayers = room.currentPlayers + 1;
    matches[index] = {
      ...room,
      participantIds: [...room.participantIds, userId],
      participantNames: {
        ...room.participantNames,
        [userId]: userName.trim() || '玩家',
      },
      currentPlayers: nextCurrentPlayers,
      status: nextCurrentPlayers >= room.maxPlayers ? MatchStatus.MATCHED : MatchStatus.OPEN,
    };
    await writeMatches(matches);
    return { ok: true };
  },

  async deleteMatch(matchId: string, requesterId: string): Promise<DeleteMatchResult> {
    const matches = await readMatches();
    const index = matches.findIndex(room => room.id === matchId);
    if (index < 0) {
      return { ok: false, reason: 'not_found' };
    }

    if (matches[index].hostId !== requesterId) {
      return { ok: false, reason: 'not_host' };
    }

    matches.splice(index, 1);
    await writeMatches(matches);
    return { ok: true };
  },

  async leaveMatch(matchId: string, userId: string): Promise<LeaveMatchResult> {
    const matches = await readMatches();
    const index = matches.findIndex(room => room.id === matchId);
    if (index < 0) {
      return { ok: false, reason: 'not_found' };
    }

    const room = matches[index];
    if (room.hostId === userId) {
      return { ok: false, reason: 'host_cannot_leave' };
    }

    if (!room.participantIds.includes(userId)) {
      return { ok: false, reason: 'not_in_room' };
    }

    const nextParticipantIds = room.participantIds.filter(id => id !== userId);
    const nextParticipantNames = { ...room.participantNames };
    delete nextParticipantNames[userId];
    const nextCurrentPlayers = Math.max(1, nextParticipantIds.length);
    matches[index] = {
      ...room,
      participantIds: nextParticipantIds,
      participantNames: nextParticipantNames,
      currentPlayers: nextCurrentPlayers,
      status: MatchStatus.OPEN,
    };

    await writeMatches(matches);
    return { ok: true };
  },

  async kickParticipant(matchId: string, requesterId: string, targetUserId: string): Promise<KickParticipantResult> {
    const matches = await readMatches();
    const index = matches.findIndex(room => room.id === matchId);
    if (index < 0) {
      return { ok: false, reason: 'not_found' };
    }

    const room = matches[index];
    if (room.hostId !== requesterId) {
      return { ok: false, reason: 'not_host' };
    }
    if (targetUserId === room.hostId) {
      return { ok: false, reason: 'cannot_kick_host' };
    }
    if (!room.participantIds.includes(targetUserId)) {
      return { ok: false, reason: 'target_not_in_room' };
    }

    const nextParticipantIds = room.participantIds.filter(id => id !== targetUserId);
    const nextParticipantNames = { ...room.participantNames };
    delete nextParticipantNames[targetUserId];
    const nextBannedUserIds = room.bannedUserIds.includes(targetUserId)
      ? room.bannedUserIds
      : [...room.bannedUserIds, targetUserId];
    const nextCurrentPlayers = Math.max(1, nextParticipantIds.length);
    matches[index] = {
      ...room,
      participantIds: nextParticipantIds,
      participantNames: nextParticipantNames,
      bannedUserIds: nextBannedUserIds,
      currentPlayers: nextCurrentPlayers,
      status: MatchStatus.OPEN,
    };

    await writeMatches(matches);
    return { ok: true };
  },
};