import { Platform } from 'react-native';
import {
  endConnection,
  fetchProducts,
  finishTransaction,
  initConnection,
  requestPurchase,
  type ProductSubscription,
} from 'react-native-iap';
import { MembershipService, MembershipState } from './MembershipService';

type ProductKey = 'removeAds' | 'vip';
type StoreProductKind = 'in-app' | 'subs';

type PurchaseResult = {
  membership: MembershipState;
  mode: 'mock' | 'real';
};

const ENABLE_REAL_IAP = process.env.EXPO_PUBLIC_ENABLE_REAL_IAP === 'true';

const PRODUCT_IDS: Record<ProductKey, string> = {
  removeAds: process.env.EXPO_PUBLIC_IAP_REMOVE_ADS_PRODUCT_ID ?? '',
  vip: process.env.EXPO_PUBLIC_IAP_VIP_PRODUCT_ID ?? '',
};

function assertRealIapReady(product: ProductKey) {
  if (!ENABLE_REAL_IAP) {
    throw new Error('IAP_DISABLED');
  }
  if (Platform.OS === 'web') {
    throw new Error('IAP_NOT_SUPPORTED_ON_WEB');
  }
  if (!PRODUCT_IDS[product]) {
    throw new Error('IAP_PRODUCT_NOT_CONFIGURED');
  }
}

function storeTypeForProduct(product: ProductKey): StoreProductKind {
  return product === 'vip' ? 'subs' : 'in-app';
}

function pickAndroidSubscriptionOffers(productId: string, catalog: ProductSubscription[]) {
  const item = catalog.find(entry => entry.id === productId && entry.platform === 'android');
  if (!item || item.platform !== 'android' || item.type !== 'subs') {
    throw new Error('IAP_SUB_PRODUCT_NOT_FOUND');
  }

  const fromStandard = item.subscriptionOffers ?? [];
  for (const offer of fromStandard) {
    const token = offer.offerTokenAndroid ?? null;
    if (token && token.trim().length > 0) {
      return [{ sku: productId, offerToken: token }];
    }
  }

  const legacy = item.subscriptionOfferDetailsAndroid ?? [];
  for (const detail of legacy) {
    if (detail.offerToken.trim().length > 0) {
      return [{ sku: productId, offerToken: detail.offerToken }];
    }
  }

  throw new Error('IAP_SUB_OFFER_TOKEN_MISSING');
}

async function runRealPurchase(productKey: ProductKey) {
  await initConnection();
  try {
    const productId = PRODUCT_IDS[productKey];
    const type = storeTypeForProduct(productKey);
    const catalog = await fetchProducts({ skus: [productId], type });

    const purchaseResult =
      Platform.OS === 'android' && type === 'subs'
        ? await requestPurchase({
            request: {
              ios: { sku: productId },
              android: {
                skus: [productId],
                subscriptionOffers: pickAndroidSubscriptionOffers(productId, catalog as ProductSubscription[]),
              },
            },
            type,
          })
        : await requestPurchase({
            request: {
              ios: { sku: productId },
              android: { skus: [productId] },
            },
            type,
          });
    const purchase = Array.isArray(purchaseResult) ? purchaseResult[0] : purchaseResult;
    if (!purchase) {
      throw new Error('IAP_EMPTY_PURCHASE_RESULT');
    }
    await finishTransaction({ purchase, isConsumable: false });
  } finally {
    await endConnection();
  }
}

export const BillingService = {
  async purchaseMembership(uid: string, product: ProductKey): Promise<PurchaseResult> {
    // 開發期預設仍走模擬購買，確保目前流程不被中斷。
    if (!ENABLE_REAL_IAP) {
      const membership = await MembershipService.purchase(uid, product);
      return { membership, mode: 'mock' };
    }

    // 真實內購骨架（下一步接 Google Play Billing / App Store receipt 驗證）。
    assertRealIapReady(product);
    await runRealPurchase(product);
    const membership = await MembershipService.purchase(uid, product);
    return { membership, mode: 'real' };
  },
};

