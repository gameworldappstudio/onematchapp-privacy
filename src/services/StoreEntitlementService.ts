import { Platform } from 'react-native';
import { endConnection, getAvailablePurchases, initConnection, type Purchase, type PurchaseAndroid } from 'react-native-iap';
import { MembershipService, type MembershipState } from './MembershipService';

const ENABLE_REAL_IAP = process.env.EXPO_PUBLIC_ENABLE_REAL_IAP === 'true';

const REMOVE_ADS_PRODUCT_ID = process.env.EXPO_PUBLIC_IAP_REMOVE_ADS_PRODUCT_ID ?? '';
const VIP_SUB_PRODUCT_ID = process.env.EXPO_PUBLIC_IAP_VIP_PRODUCT_ID ?? '';

function isConfigured() {
  return (
    ENABLE_REAL_IAP &&
    Platform.OS === 'android' &&
    REMOVE_ADS_PRODUCT_ID.trim().length > 0 &&
    VIP_SUB_PRODUCT_ID.trim().length > 0
  );
}

function isAndroidPurchase(purchase: Purchase): purchase is PurchaseAndroid {
  return purchase.platform === 'android';
}

function addOneMonth(base: Date): Date {
  const next = new Date(base);
  next.setMonth(next.getMonth() + 1);
  return next;
}

function isPurchased(purchase: Purchase) {
  return purchase.purchaseState === 'purchased';
}

function pickLatestPurchase(purchases: Purchase[], productId: string) {
  const filtered = purchases.filter(p => p.productId === productId && isPurchased(p));
  if (filtered.length === 0) {
    return null;
  }
  return filtered.reduce((best, cur) => (cur.transactionDate > best.transactionDate ? cur : best));
}

export type StoreEntitlementSyncResult = {
  changed: boolean;
  membership: MembershipState;
  /** 付款失敗導致訂閱暫停（Android 8.1+，需 includeSuspendedAndroid） */
  subscriptionSuspended: boolean;
  /** 裝置上已查無有效訂閱購買紀錄（相對於上次同步曾持有有效訂閱） */
  subscriptionInactive: boolean;
  /** Google Play 顯示訂閱已關閉自動續訂（仍可能在週期內有效） */
  autoRenewTurnedOff: boolean;
  /** 觀察到訂閱交易時間更新，通常代表續訂成功 */
  subscriptionRenewed: boolean;
  /** 最近一次 VIP 訂閱交易的 transactionDate（毫秒） */
  vipPurchaseTransactionDate: number | null;
};

/**
 * 從 Google Play 讀取目前帳號的有效購買，同步去廣告與訂閱狀態到本機與 Firestore。
 * 僅 Android + 已啟用真實 IAP 時執行。
 */
export async function syncGooglePlayEntitlements(
  uid: string,
  options?: { lastVipPurchaseTransactionDate?: number | null }
): Promise<StoreEntitlementSyncResult> {
  if (!isConfigured()) {
    const membership = await MembershipService.getMembership(uid);
    return {
      changed: false,
      membership,
      subscriptionSuspended: false,
      subscriptionInactive: false,
      autoRenewTurnedOff: false,
      subscriptionRenewed: false,
      vipPurchaseTransactionDate: null,
    };
  }

  const before = await MembershipService.getMembership(uid);

  await initConnection();
  try {
    const purchases = await getAvailablePurchases({
      // Android: include suspended subs so we can surface billing issues and revoke VIP safely.
      includeSuspendedAndroid: true,
    });

    const removeAdsPurchase = pickLatestPurchase(purchases, REMOVE_ADS_PRODUCT_ID);
    const vipPurchase = pickLatestPurchase(purchases, VIP_SUB_PRODUCT_ID);

    const removeAds = Boolean(removeAdsPurchase);

    let vip = false;
    let subscriptionSuspended = false;
    let subscriptionInactive = false;
    let autoRenewTurnedOff = false;
    let subscriptionRenewed = false;
    let vipPurchaseTransactionDate: number | null = null;

    if (!vipPurchase) {
      subscriptionInactive = before.vip;
      vip = false;
    } else {
      vipPurchaseTransactionDate = vipPurchase.transactionDate;

      if (isAndroidPurchase(vipPurchase) && vipPurchase.isSuspendedAndroid === true) {
        subscriptionSuspended = true;
        vip = false;
      } else {
        vip = true;
        if (isAndroidPurchase(vipPurchase) && vipPurchase.isAutoRenewing === false) {
          autoRenewTurnedOff = true;
        }
      }
    }

    const lastSeen = options?.lastVipPurchaseTransactionDate ?? null;
    if (
      vip &&
      vipPurchaseTransactionDate != null &&
      lastSeen != null &&
      vipPurchaseTransactionDate > lastSeen &&
      !subscriptionSuspended
    ) {
      subscriptionRenewed = true;
    }

    const patch: Partial<MembershipState> = {
      removeAds,
      vip,
      vipExpireAt: vip && vipPurchase ? addOneMonth(new Date(vipPurchase.transactionDate)).toISOString() : null,
    };

    const membership = await MembershipService.mergeMembership(uid, patch);

    const changed =
      membership.removeAds !== before.removeAds ||
      membership.vip !== before.vip ||
      membership.vipExpireAt !== before.vipExpireAt;

    return {
      changed,
      membership,
      subscriptionSuspended,
      subscriptionInactive,
      autoRenewTurnedOff,
      subscriptionRenewed,
      vipPurchaseTransactionDate,
    };
  } finally {
    await endConnection();
  }
}
