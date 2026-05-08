import { collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { UserProfile } from '../types';
import { auth, db, isFirebaseConfigured } from './firebase';

const todayDate = () => new Date().toISOString().slice(0, 10);
const PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;

const defaultProfile: UserProfile = {
  uid: '',
  displayName: '香港訓練員',
  powerLevel: 1000,
  intro: '',
  win: 0,
  draw: 0,
  loss: 0,
  roomCount: 0,
  lastResetDate: todayDate(),
  battleHistory: [],
};

function calcPower(profile: Pick<UserProfile, 'win' | 'draw' | 'loss'>) {
  return 1000 + profile.win * 20 - profile.loss * 10;
}

function normalizeProfile(profile: UserProfile): UserProfile {
  return {
    ...profile,
    powerLevel: calcPower(profile),
  };
}

export function validateDisplayName(displayName: string): 'ok' | 'empty' | 'too_long' | 'invalid_char' {
  const trimmed = displayName.trim();
  if (!trimmed) {
    return 'empty';
  }
  if (trimmed.length > 16) {
    return 'too_long';
  }
  // 只允許中英文字母與數字，不接受空格與符號。
  if (!/^[A-Za-z0-9\u4e00-\u9fff]+$/.test(trimmed)) {
    return 'invalid_char';
  }
  return 'ok';
}

function normalizeDisplayNameKey(displayName: string) {
  return displayName.trim().toLowerCase();
}

type ProfileCacheEntry = {
  uid: string;
  profile: UserProfile;
  cachedAt: number;
};

let profileCache: ProfileCacheEntry | null = null;

function getCachedProfile(uid: string): UserProfile | null {
  if (!profileCache) {
    return null;
  }
  if (profileCache.uid !== uid) {
    return null;
  }
  if (Date.now() - profileCache.cachedAt > PROFILE_CACHE_TTL_MS) {
    return null;
  }
  return profileCache.profile;
}

function setProfileCache(uid: string, profile: UserProfile) {
  profileCache = {
    uid,
    profile,
    cachedAt: Date.now(),
  };
}

export const ProfileService = {
  async getProfile(options?: { forceRefresh?: boolean }): Promise<UserProfile> {
    const user = auth?.currentUser;
    if (!user || !db || !isFirebaseConfigured) {
      throw new Error('請先登入後再讀取個人資料。');
    }

    if (!options?.forceRefresh) {
      const cached = getCachedProfile(user.uid);
      if (cached) {
        return cached;
      }
    }

    const ref = doc(db, 'Users', user.uid);
    const snapshot = await getDoc(ref);
    if (!snapshot.exists()) {
      const profile = normalizeProfile({
        ...defaultProfile,
        uid: user.uid,
        // Google 名稱可能含空格/符號，會被 Firestore 規則拒絕；首次建檔先用合法預設值。
        displayName: defaultProfile.displayName,
      });
      await setDoc(ref, {
        ...profile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setProfileCache(user.uid, profile);
      return profile;
    }

    const parsed = snapshot.data() as Partial<UserProfile>;
    const profile = normalizeProfile({
      ...defaultProfile,
      ...parsed,
      uid: user.uid,
    });
    setProfileCache(user.uid, profile);
    return profile;
  },

  async saveProfile(nextProfile: UserProfile): Promise<UserProfile> {
    const user = auth?.currentUser;
    if (!user || !db || !isFirebaseConfigured) {
      throw new Error('請先登入後再儲存個人資料。');
    }

    const profile = normalizeProfile(nextProfile);
    const ref = doc(db, 'Users', user.uid);
    await setDoc(
      ref,
      {
        ...profile,
        uid: user.uid,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    setProfileCache(user.uid, profile);
    return profile;
  },

  async setDisplayName(displayName: string): Promise<UserProfile> {
    const user = auth?.currentUser;
    if (!user || !db || !isFirebaseConfigured) {
      throw new Error('請先登入後再設定稱號。');
    }

    const validation = validateDisplayName(displayName);
    if (validation === 'empty') {
      throw new Error('NAME_EMPTY');
    }
    if (validation === 'too_long') {
      throw new Error('NAME_TOO_LONG');
    }
    if (validation === 'invalid_char') {
      throw new Error('NAME_INVALID_CHAR');
    }

    const existing = await this.getProfile();
    const ref = doc(db, 'Users', user.uid);
    const profile = normalizeProfile({
      ...existing,
      displayName: displayName.trim(),
      uid: user.uid,
    });

    const oldNameKey =
      typeof existing.displayName === 'string' && existing.displayName.trim().length > 0
        ? normalizeDisplayNameKey(existing.displayName)
        : null;
    const newNameKey = normalizeDisplayNameKey(profile.displayName);
    const nameRef = doc(collection(db, 'DisplayNames'), newNameKey);
    try {
      const takenSnap = await getDoc(nameRef);
      if (takenSnap.exists()) {
        const takenData = takenSnap.data() as { uid?: string };
        if (takenData.uid && takenData.uid !== user.uid) {
          throw new Error('NAME_TAKEN');
        }
      }
    } catch (error) {
      const code = (error as { code?: string })?.code;
      // 若 DisplayNames 讀權限未同步，不阻塞主流程（避免用戶改名卡住）
      if (code !== 'permission-denied') {
        throw error;
      }
    }

    await setDoc(
      ref,
      {
        uid: user.uid,
        displayName: profile.displayName,
        powerLevel: profile.powerLevel,
        intro: profile.intro,
        win: profile.win,
        draw: profile.draw,
        loss: profile.loss,
        roomCount: profile.roomCount,
        lastResetDate: profile.lastResetDate,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    // 名稱索引是次要資料；若規則或網路暫時失敗，不阻塞主流程（避免用戶卡住）
    try {
      await setDoc(
        nameRef,
        {
          uid: user.uid,
          displayName: profile.displayName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

    } catch {
      // no-op
    }

    setProfileCache(user.uid, profile);
    return profile;
  },

  clearProfileCache() {
    profileCache = null;
  },

  async getProfileByUid(uid: string): Promise<UserProfile | null> {
    if (!db || !isFirebaseConfigured || !uid) {
      return null;
    }
    const ref = doc(db, 'Users', uid);
    let snapshot;
    try {
      snapshot = await getDoc(ref);
    } catch {
      return null;
    }
    if (!snapshot.exists()) {
      return null;
    }
    const parsed = snapshot.data() as Partial<UserProfile>;
    return normalizeProfile({
      ...defaultProfile,
      ...parsed,
      uid,
    });
  },
};
