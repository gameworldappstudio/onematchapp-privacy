import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

type ThemeMode = 'dark' | 'day';

export type ThemeColors = {
  background: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textMuted: string;
  border: string;
  primary: string;
  primaryText: string;
};

type ThemeContextValue = {
  mode: ThemeMode;
  colors: ThemeColors;
  setMode: (mode: ThemeMode) => Promise<void>;
  toggleMode: () => Promise<void>;
};

const THEME_KEY = 'one-match:theme-mode';

const darkColors: ThemeColors = {
  background: '#151a22',
  surface: '#1b2330',
  surfaceAlt: '#273244',
  text: '#f9fafb',
  textMuted: '#a8b3c4',
  border: '#3f4d63',
  primary: '#22d3ee',
  primaryText: '#001219',
};

const dayColors: ThemeColors = {
  background: '#ffffff',
  surface: '#f3f4f6',
  surfaceAlt: '#e5e7eb',
  text: '#111111',
  textMuted: '#4b5563',
  border: '#9ca3af',
  primary: '#dc2626',
  primaryText: '#ffffff',
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  colors: darkColors,
  setMode: async () => undefined,
  toggleMode: async () => undefined,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('dark');

  useEffect(() => {
    AsyncStorage.getItem(THEME_KEY)
      .then(raw => {
        if (raw === 'day' || raw === 'dark') {
          setModeState(raw);
        }
      })
      .catch(() => undefined);
  }, []);

  const setMode = async (nextMode: ThemeMode) => {
    setModeState(nextMode);
    await AsyncStorage.setItem(THEME_KEY, nextMode);
  };

  const toggleMode = async () => {
    const nextMode: ThemeMode = mode === 'day' ? 'dark' : 'day';
    await setMode(nextMode);
  };

  const value = useMemo(
    () => ({
      mode,
      colors: mode === 'day' ? dayColors : darkColors,
      setMode,
      toggleMode,
    }),
    [mode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeMode() {
  return useContext(ThemeContext);
}
