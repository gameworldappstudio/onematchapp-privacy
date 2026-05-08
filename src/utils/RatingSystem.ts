// src/utils/RatingSystem.ts
import { SYSTEM_DEFAULTS } from '../constants';

export class RatingSystem {
  /**
   * 計算對戰後的 ELO 積分變動
   * @param myElo 我的原積分
   * @param opponentElo 對手原積分
   * @param isWin 是否獲勝
   */
  static calculateNewElo(myElo: number, opponentElo: number, isWin: boolean): number {
    const K_FACTOR = 32;
    const expectedScore = 1 / (1 + Math.pow(10, (opponentElo - myElo) / 400));
    const actualScore = isWin ? 1 : 0;
    
    const newElo = Math.round(myElo + K_FACTOR * (actualScore - expectedScore));
    return Math.max(0, newElo); // 積分不低於 0
  }

  /**
   * 處罰放飛機 (No-show)
   */
  static punishNoShow(currentCredit: number): number {
    const penalty = 15;
    return Math.max(0, currentCredit - penalty);
  }

  /**
   * 檢查是否有資格發起約戰
   */
  static canCreateMatch(credit: number): boolean {
    return credit >= SYSTEM_DEFAULTS.MIN_CREDIT_TO_PLAY;
  }
}