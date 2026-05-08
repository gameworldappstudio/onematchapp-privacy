import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, documentId, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from './firebase';

export type MembershipState = {
  removeAds: boolean;
  vipExpireAt: string | null;
  vip: boolean;
};

const defaultMembership: MembershipState = {
  removeAds: false,
  vipExpireAt: null,
  vip: false,
};

function keyFor(uid: string) {
  return `one-match:membership:${uid}`;
}

function addOneMonth(base: Date): Date {
  const next = new Date(base);
  next.setMonth(next.getMonth() + 1);
  return next;
}

function normalizeMembership(raw: Partial<MembershipState> & { vip?: boolean }): MembershipState {
  let vipExpireAt = typeof raw.vipExpireAt === 'string' && raw.vipExpireAt.trim().length > 0 ? raw.vipExpireAt : null;

  // Migration: old schema used boolean vip only.
  if (!vipExpireAt && raw.vip === true) {
    vipExpireAt = addOneMonth(new Date()).toISOString();
  }

  const isVipActive = vipExpireAt ? new Date(vipExpireAt).getTime() > Date.now() : false;
  return {
    removeAds: Boolean(raw.removeAds),
    vipExpireAt,
    vip: isVipActive,
  };
}

function isVipExpireActive(vipExpireAt: string | null) {
  return vipExpireAt ? new Date(vipExpireAt).getTime() > Date.now() : false;
}

function normalizeFromFirestore(raw: Record<string, unknown>): MembershipState {
  const vipExpireAt = typeof raw.vipExpireAt === 'string' && raw.vipExpireAt.trim().length > 0
    ? raw.vipExpireAt
    : null;
  return {
    removeAds: Boolean(raw.removeAds),
    vipExpireAt,
    vip: isVipExpireActive(vipExpireAt),
  };
}

function chunk<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export const MembershipService = {
  async getMembership(uid: string): Promise<MembershipState> {
    if (isFirebaseConfigured && db && auth?.currentUser?.uid === uid) {
      try {
        const remote = await getDoc(doc(db, 'Memberships', uid));
        if (remote.exists()) {
          return normalizeFromFirestore(remote.data() as Record<string, unknown>);
        }
      } catch {
        // fallback to local cache
      }
    }

    const raw = await AsyncStorage.getItem(keyFor(uid));
    if (!raw) {
      return defaultMembership;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<MembershipState> & { vip?: boolean };
      return normalizeMembership(parsed);
    } catch {
      return defaultMembership;
    }
  },

  /**
   * Merge a partial update into membership and persist locally (+ Firestore when available).
   * Intended for store-driven sync (e.g. Google Play) where only some fields change.
   */
  async mergeMembership(uid: string, patch: Partial<MembershipState>): Promise<MembershipState> {
    const current = await this.getMembership(uid);
    const nextExpireAt =
      patch.vipExpireAt === undefined
        ? current.vipExpireAt
        : patch.vipExpireAt === null
          ? null
          : patch.vipExpireAt;
    const next: MembershipState = {
      removeAds: typeof patch.removeAds === 'boolean' ? patch.removeAds : current.removeAds,
      vipExpireAt: nextExpireAt,
      vip:
        typeof patch.vip === 'boolean'
          ? patch.vip
          : isVipExpireActive(nextExpireAt),
    };

    await AsyncStorage.setItem(keyFor(uid), JSON.stringify(next));

    if (isFirebaseConfigured && db && auth?.currentUser?.uid === uid) {
      try {
        await setDoc(
          doc(db, 'Memberships', uid),
          {
            uid,
            removeAds: next.removeAds,
            vipExpireAt: next.vipExpireAt,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch {
        // keep local state usable even if remote sync fails
      }
    }

    return next;
  },

  async purchase(uid: string, product: 'removeAds' | 'vip'): Promise<MembershipState> {
    const current = await this.getMembership(uid);
    const next: MembershipState = {
      ...current,
      removeAds: product === 'removeAds' ? true : current.removeAds,
      vipExpireAt: product === 'vip' ? addOneMonth(new Date()).toISOString() : current.vipExpireAt,
      vip: product === 'vip' ? true : current.vip,
    };
    await AsyncStorage.setItem(keyFor(uid), JSON.stringify(next));

    if (isFirebaseConfigured && db && auth?.currentUser?.uid === uid) {
      try {
        await setDoc(
          doc(db, 'Memberships', uid),
          {
            uid,
            removeAds: next.removeAds,
            vipExpireAt: next.vipExpireAt,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch {
        // keep local purchase usable even if remote sync fails
      }
    }

    return next;
  },

  async getVipHostMap(hostIds: string[]): Promise<Record<string, boolean>> {
    if (hostIds.length === 0) {
      return {};
    }

    const uniqueIds = Array.from(new Set(hostIds));
    const map: Record<string, boolean> = {};
    uniqueIds.forEach((uid) => {
      map[uid] = false;
    });

    if (isFirebaseConfigured && db && auth?.currentUser) {
      try {
        const groups = chunk(uniqueIds, 10);
        for (const ids of groups) {
          const snap = await getDocs(
            query(collection(db, 'Memberships'), where(documentId(), 'in', ids))
          );
          snap.docs.forEach((item) => {
            const data = item.data() as Record<string, unknown>;
            const vipExpireAt = typeof data.vipExpireAt === 'string' ? data.vipExpireAt : null;
            map[item.id] = isVipExpireActive(vipExpireAt);
          });
        }
        return map;
      } catch {
        // fallback to local storage for resilience
      }
    }

    const pairs = await AsyncStorage.multiGet(uniqueIds.map(uid => keyFor(uid)));
    pairs.forEach(([key, raw]) => {
      const uid = key.replace('one-match:membership:', '');
      if (!raw) {
        return;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<MembershipState> & { vip?: boolean };
        map[uid] = normalizeMembership(parsed).vip;
      } catch {
        map[uid] = false;
      }
    });

    return map;
  },
};
