// src/types/index.ts
import { MatchStatus } from '../constants';
import type { MatchHubRegion } from '../constants/matchRegion';

export interface UserProfile {
  uid: string;
  displayName: string;
  powerLevel: number;
  intro: string;
  win: number;
  draw: number;
  loss: number;
  roomCount: number;
  lastResetDate: string;
  battleHistory?: Array<{
    id: string;
    againstUid: string;
    againstName: string;
    mode: BattleMode;
    result: 'WIN' | 'LOSS' | 'DRAW';
    delta: number;
    createdAt: string;
  }>;
}

export interface MatchRoom {
  id: string;
  /** 約戰地區（Firestore 舊資料缺欄位時由前端視為香港） */
  region: MatchHubRegion;
  hostId: string;
  hostName: string; // 對應使用者暱稱
  roomName: string;
  gameType: 'B' | 'Y' | 'P' | 'D' | 'S' | 'O';
  customGameName?: string;
  maxPlayers: number;
  durationHours: number;
  currentPlayers: number;
  participantIds: string[];
  participantNames: Record<string, string>;
  participantIntros?: Record<string, string>;
  participantStats?: Record<string, {
    powerLevel: number;
    win: number;
    draw: number;
    loss: number;
  }>;
  bannedUserIds: string[];
  locationName: string;
  venueRules: string;
  startTime: string; // ISO string
  endTime: string; // ISO string
  expireAt: string; // ISO string
  status: MatchStatus;
  createdAt: string; // ISO string
  isCompetitive?: boolean;
  tournamentRules?: string;
  hasPassword?: boolean;
}

export type BattleMode = 'BO1' | 'BO3' | 'BO5';
export type RoundResult = 'WIN' | 'LOSS' | 'DRAW';

export interface BattleInvite {
  id: string;
  roomId: string;
  fromUserId: string;
  fromUserName: string;
  toUserId: string;
  toUserName: string;
  mode: BattleMode;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: string;
}

export interface BattleSession {
  id: string;
  roomId: string;
  playerAId: string;
  playerAName: string;
  playerBId: string;
  playerBName: string;
  participantIds: string[];
  mode: BattleMode;
  targetWins: number;
  status: 'active' | 'completed' | 'completed_forced';
  submissionsByUser: Record<string, RoundResult[]>;
  confirmedUserIds?: string[];
  appliedUserIds?: string[];
  appliedToProfile: boolean;
  winnerUserId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  elo: number;
  winRate: string; // 例如 "65%"
}