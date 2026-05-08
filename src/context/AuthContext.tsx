import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../services/firebase';

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  hasProfile: boolean;
  refreshProfileStatus: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  hasProfile: false,
  refreshProfileStatus: async () => undefined,
});

async function checkProfile(uid: string): Promise<boolean> {
  if (!db) {
    return false;
  }

  const userRef = doc(db, 'Users', uid);
  const snapshot = await getDoc(userRef);

  if (!snapshot.exists()) {
    return false;
  }

  const data = snapshot.data();
  return typeof data.displayName === 'string' && data.displayName.trim().length > 0;
}

async function checkProfileWithTimeout(uid: string, timeoutMs = 5000): Promise<boolean> {
  return Promise.race<boolean>([
    checkProfile(uid),
    new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), timeoutMs);
    }),
  ]);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasProfile, setHasProfile] = useState(false);

  const refreshProfileStatus = async () => {
    if (!auth?.currentUser) {
      setHasProfile(false);
      return;
    }
    try {
      const profileReady = await checkProfileWithTimeout(auth.currentUser.uid);
      setHasProfile(profileReady);
    } catch {
      // 刷新失敗時不要把流程整體打斷，避免前端誤判為儲存失敗
      setHasProfile(false);
    }
  };

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setUser(null);
      setHasProfile(false);
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async nextUser => {
      setLoading(true);
      setUser(nextUser);

      if (!nextUser) {
        setHasProfile(false);
        setLoading(false);
        return;
      }

      try {
        await refreshProfileStatus();
      } catch {
        setHasProfile(false);
      } finally {
        setLoading(false);
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(prev => (prev ? false : prev));
    }, 8000);
    return () => clearTimeout(timer);
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      hasProfile,
      refreshProfileStatus,
    }),
    [user, loading, hasProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
