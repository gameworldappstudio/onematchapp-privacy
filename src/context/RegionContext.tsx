import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  type MatchHubRegion,
  MATCH_REGION_LABEL,
  MATCH_REGION_ORDER,
} from '../constants/matchRegion';

const STORAGE_KEY = 'one-match:matchHubRegion';

type RegionContextValue = {
  region: MatchHubRegion;
  regionLabel: string;
  /** 設定地區並寫入 AsyncStorage（大廳切換、創建房間選擇共用） */
  setRegion: (next: MatchHubRegion) => void;
  cycleRegion: () => void;
};

const RegionContext = createContext<RegionContextValue | null>(null);

function parseStoredRegion(raw: string | null): MatchHubRegion | null {
  if (raw === 'HK' || raw === 'TW') {
    return raw;
  }
  // 舊版曾含 CN 或其他值，一律視為香港並之後覆寫 storage
  return null;
}

export function RegionProvider({ children }: { children: React.ReactNode }) {
  const [region, setRegionState] = useState<MatchHubRegion>('HK');

  const setRegion = useCallback((next: MatchHubRegion) => {
    void AsyncStorage.setItem(STORAGE_KEY, next);
    setRegionState(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void AsyncStorage.getItem(STORAGE_KEY).then(raw => {
      if (cancelled) {
        return;
      }
      const parsed = parseStoredRegion(raw);
      if (parsed) {
        setRegion(parsed);
        if (raw !== 'HK' && raw !== 'TW') {
          void AsyncStorage.setItem(STORAGE_KEY, parsed);
        }
      } else if (raw != null && raw !== '') {
        void AsyncStorage.setItem(STORAGE_KEY, 'HK');
        setRegion('HK');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const cycleRegion = useCallback(() => {
    setRegionState(prev => {
      const i = MATCH_REGION_ORDER.indexOf(prev);
      const next = MATCH_REGION_ORDER[(i + 1) % MATCH_REGION_ORDER.length];
      void AsyncStorage.setItem(STORAGE_KEY, next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      region,
      regionLabel: MATCH_REGION_LABEL[region],
      setRegion,
      cycleRegion,
    }),
    [region, setRegion, cycleRegion]
  );

  return <RegionContext.Provider value={value}>{children}</RegionContext.Provider>;
}

export function useMatchHubRegion() {
  const ctx = useContext(RegionContext);
  if (!ctx) {
    throw new Error('useMatchHubRegion must be used within RegionProvider');
  }
  return ctx;
}

export type { MatchHubRegion };
