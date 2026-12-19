import { Capacitor, registerPlugin } from '@capacitor/core';

export interface PlayCatalogProductClient {
  productId: string;
  planId: 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime';
  productType: 'inapp' | 'subs';
  title: string;
  description: string;
  durationDays: number | null;
  referencePriceInr: string;
  referenceAmountCents: number;
  basePlanId?: string;
}

export interface LocalizedPlayProduct {
  productId: string;
  productType: 'inapp' | 'subs';
  title: string;
  description: string;
  formattedPrice: string;
  priceCurrencyCode: string;
  priceAmountMicros: number;
  basePlanId?: string;
}

export interface NativePlayPurchaseResult {
  productId: string;
  productType: 'inapp' | 'subs';
  packageName: string;
  purchaseToken: string;
  orderId?: string;
  purchaseTime?: number;
  purchaseState?: number;
  acknowledged?: boolean;
}

interface PlayBillingNativePlugin {
  isBillingAvailable(): Promise<{ available: boolean; packageName: string }>;
  queryProducts(options: {
    inappIds: string[];
    subsIds: string[];
  }): Promise<{ products: LocalizedPlayProduct[] }>;
  purchaseProduct(options: {
    productId: string;
    productType: 'inapp' | 'subs';
    basePlanId?: string;
    obfuscatedAccountId?: string;
  }): Promise<NativePlayPurchaseResult>;
  restorePurchases(): Promise<{ purchases: NativePlayPurchaseResult[] }>;
  acknowledgePurchase(options: {
    purchaseToken: string;
  }): Promise<{ acknowledged: boolean }>;
}

const PlayBillingPlugin = registerPlugin<PlayBillingNativePlugin>('PlayBilling');

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function isGooglePlayBillingReady(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const res = await PlayBillingPlugin.isBillingAvailable();
    return Boolean(res?.available);
  } catch {
    return false;
  }
}

export async function fetchLocalizedPlayProducts(
  catalog: PlayCatalogProductClient[]
): Promise<Record<string, LocalizedPlayProduct>> {
  const map: Record<string, LocalizedPlayProduct> = {};
  if (!isAndroidNativeApp()) return map;

  try {
    const inappIds = catalog.filter((c) => c.productType === 'inapp').map((c) => c.productId);
    const subsIds = catalog.filter((c) => c.productType === 'subs').map((c) => c.productId);
    const res = await PlayBillingPlugin.queryProducts({ inappIds, subsIds });
    for (const prod of res?.products || []) {
      map[prod.productId] = prod;
    }
  } catch {
    // Graceful fallback if Play Services temporarily unavailable
  }
  return map;
}

export async function launchGooglePlayPurchase(params: {
  productId: string;
  productType: 'inapp' | 'subs';
  basePlanId?: string;
  uid: string;
}): Promise<NativePlayPurchaseResult> {
  if (!isAndroidNativeApp()) {
    throw new Error(
      'Google Play Billing purchases are available inside the PIRYAS Android app distributed via Google Play.'
    );
  }
  return PlayBillingPlugin.purchaseProduct({
    productId: params.productId,
    productType: params.productType,
    basePlanId: params.basePlanId,
    obfuscatedAccountId: params.uid,
  });
}

export async function queryNativePlayPurchasesToRestore(): Promise<NativePlayPurchaseResult[]> {
  if (!isAndroidNativeApp()) return [];
  try {
    const res = await PlayBillingPlugin.restorePurchases();
    return Array.isArray(res?.purchases) ? res.purchases : [];
  } catch {
    return [];
  }
}
