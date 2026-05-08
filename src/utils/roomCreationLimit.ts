import type { UserProfile } from '../types';
import type { MembershipState } from '../services/MembershipService';

const DAILY_ROOM_LIMIT_NON_VIP = 2;

export function nonVipDailyRoomLimitReached(profile: UserProfile, membership: MembershipState): boolean {
  if (membership.vip) {
    return false;
  }
  const today = new Date().toISOString().slice(0, 10);
  const resetKey =
    typeof profile.lastResetDate === 'string' && profile.lastResetDate.trim().length > 0
      ? profile.lastResetDate.trim()
      : today;
  const count = typeof profile.roomCount === 'number' ? profile.roomCount : 0;
  const normalizedCount = resetKey === today ? count : 0;
  return normalizedCount >= DAILY_ROOM_LIMIT_NON_VIP;
}

export function nonVipDailyRoomLimitNotice(): { title: string; message: string } {
  return {
    title: '已達上限',
    message: `普通用戶每日可創建 ${DAILY_ROOM_LIMIT_NON_VIP} 個房間。提示已達 ${DAILY_ROOM_LIMIT_NON_VIP} 次，會在明天刷新。`,
  };
}
