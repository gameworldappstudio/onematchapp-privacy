// src/constants/index.ts

// 支援的對戰項目
export enum GameType {
  BEYBLADE_X = '爆旋陀螺 X',
  POKEMON_TCG = '寶可夢卡牌',
  YUGIOH_OCG = '遊戲王 OCG',
}

// 香港熱門約戰分區 (可對應 LBS 座標)
export enum HKRegion {
  KWUN_TONG = '觀塘區 (卡店熱點)',
  MONG_KOK = '油尖旺區',
  SHAM_SHUI_PO = '深水埗區',
  TAI_PO = '大埔區',
  TSUEN_WAN = '荃灣區',
}

// 約戰房間狀態
export enum MatchStatus {
  OPEN = '等待對手中',
  MATCHED = '已配對',
  COMPLETED = '已完成',
  CANCELLED = '已取消',
}

// 系統預設值
export const SYSTEM_DEFAULTS = {
  STARTING_ELO: 1000,
  STARTING_CREDIT: 100,
  MIN_CREDIT_TO_PLAY: 60, // 低於 60 分禁止約戰
};