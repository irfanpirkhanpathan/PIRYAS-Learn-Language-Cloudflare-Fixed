package com.piryas.learn;

import android.app.Activity;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@CapacitorPlugin(name = "PlayBilling")
public class PlayBillingPlugin extends Plugin implements PurchasesUpdatedListener {

    private BillingClient billingClient;
    private final Map<String, ProductDetails> cachedDetails = new HashMap<>();
    @Nullable
    private PluginCall pendingPurchaseCall = null;
    private String pendingProductId = "";
    private String pendingProductType = "inapp";

    @Override
    public void load() {
        super.load();
        ensureBillingClient();
    }

    private void ensureBillingClient() {
        if (billingClient != null) return;
        billingClient = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(
                PendingPurchasesParams.newBuilder()
                    .enableOneTimeProducts()
                    .enablePrepaidPlans()
                    .build()
            )
            .build();
    }

    private void withConnectedClient(Runnable onReady, PluginCall errorCall) {
        ensureBillingClient();
        if (billingClient.isReady()) {
            onReady.run();
            return;
        }
        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult billingResult) {
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    onReady.run();
                } else if (errorCall != null) {
                    errorCall.reject("Google Play Billing setup failed: " + billingResult.getDebugMessage());
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                // Next command reconnects automatically
            }
        });
    }

    @PluginMethod
    public void isBillingAvailable(PluginCall call) {
        ensureBillingClient();
        if (billingClient.isReady()) {
            JSObject ret = new JSObject();
            ret.put("available", true);
            ret.put("packageName", getContext().getPackageName());
            call.resolve(ret);
            return;
        }
        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult billingResult) {
                JSObject ret = new JSObject();
                ret.put("available", billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK);
                ret.put("packageName", getContext().getPackageName());
                call.resolve(ret);
            }

            @Override
            public void onBillingServiceDisconnected() {}
        });
    }

    @PluginMethod
    public void queryProducts(PluginCall call) {
        JSArray inappIds = call.getArray("inappIds", new JSArray());
        JSArray subsIds = call.getArray("subsIds", new JSArray());

        withConnectedClient(() -> {
            List<ProductDetails> aggregated = new ArrayList<>();
            queryTypeList(inappIds, BillingClient.ProductType.INAPP, inappDetails -> {
                aggregated.addAll(inappDetails);
                queryTypeList(subsIds, BillingClient.ProductType.SUBS, subsDetails -> {
                    aggregated.addAll(subsDetails);
                    JSArray out = new JSArray();
                    for (ProductDetails pd : aggregated) {
                        cachedDetails.put(pd.getProductId(), pd);
                        out.put(productDetailsToJson(pd));
                    }
                    JSObject res = new JSObject();
                    res.put("products", out);
                    call.resolve(res);
                });
            });
        }, call);
    }

    private interface DetailsCallback {
        void onComplete(List<ProductDetails> details);
    }

    private void queryTypeList(JSArray idsJson, String productType, DetailsCallback cb) {
        List<QueryProductDetailsParams.Product> products = new ArrayList<>();
        try {
            for (int i = 0; i < idsJson.length(); i++) {
                String id = idsJson.getString(i);
                if (id != null && !id.trim().isEmpty()) {
                    products.add(
                        QueryProductDetailsParams.Product.newBuilder()
                            .setProductId(id.trim())
                            .setProductType(productType)
                            .build()
                    );
                }
            }
        } catch (Exception ignored) {}

        if (products.isEmpty()) {
            cb.onComplete(new ArrayList<>());
            return;
        }

        QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
            .setProductList(products)
            .build();
        billingClient.queryProductDetailsAsync(params, (billingResult, detailsList) -> {
            if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK && detailsList != null) {
                cb.onComplete(detailsList);
            } else {
                cb.onComplete(new ArrayList<>());
            }
        });
    }

    @PluginMethod
    public void purchaseProduct(PluginCall call) {
        String productId = call.getString("productId", "").trim();
        String productType = call.getString("productType", "inapp").trim();
        String basePlanId = call.getString("basePlanId", "");
        String obfuscatedAccountId = call.getString("obfuscatedAccountId", "");

        if (productId.isEmpty()) {
            call.reject("productId is required");
            return;
        }
        if (pendingPurchaseCall != null) {
            call.reject("Another Google Play purchase is already in progress");
            return;
        }

        String billingType = "subs".equalsIgnoreCase(productType)
            ? BillingClient.ProductType.SUBS
            : BillingClient.ProductType.INAPP;

        withConnectedClient(() -> {
            ProductDetails existing = cachedDetails.get(productId);
            if (existing != null) {
                launchBillingFlowForDetails(call, existing, billingType, basePlanId, obfuscatedAccountId);
                return;
            }
            JSArray single = new JSArray();
            single.put(productId);
            queryTypeList(single, billingType, list -> {
                if (list.isEmpty()) {
                    call.reject("Play Console product not found: " + productId);
                    return;
                }
                ProductDetails pd = list.get(0);
                cachedDetails.put(pd.getProductId(), pd);
                launchBillingFlowForDetails(call, pd, billingType, basePlanId, obfuscatedAccountId);
            });
        }, call);
    }

    private void launchBillingFlowForDetails(
        PluginCall call,
        ProductDetails pd,
        String billingType,
        String basePlanId,
        String obfuscatedAccountId
    ) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Host Android activity unavailable");
            return;
        }

        BillingFlowParams.ProductDetailsParams.Builder pdParams =
            BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(pd);

        if (BillingClient.ProductType.SUBS.equals(billingType)) {
            List<ProductDetails.SubscriptionOfferDetails> offers = pd.getSubscriptionOfferDetails();
            if (offers == null || offers.isEmpty()) {
                call.reject("No active subscription offer found for " + pd.getProductId());
                return;
            }
            ProductDetails.SubscriptionOfferDetails selected = offers.get(0);
            if (basePlanId != null && !basePlanId.isEmpty()) {
                for (ProductDetails.SubscriptionOfferDetails offer : offers) {
                    if (basePlanId.equals(offer.getBasePlanId())) {
                        selected = offer;
                        break;
                    }
                }
            }
            pdParams.setOfferToken(selected.getOfferToken());
        }

        List<BillingFlowParams.ProductDetailsParams> paramsList = new ArrayList<>();
        paramsList.add(pdParams.build());

        BillingFlowParams.Builder flowBuilder = BillingFlowParams.newBuilder()
            .setProductDetailsParamsList(paramsList);
        if (obfuscatedAccountId != null && !obfuscatedAccountId.isEmpty()) {
            flowBuilder.setObfuscatedAccountId(obfuscatedAccountId);
        }

        pendingPurchaseCall = call;
        pendingProductId = pd.getProductId();
        pendingProductType = BillingClient.ProductType.SUBS.equals(billingType) ? "subs" : "inapp";

        activity.runOnUiThread(() -> {
            BillingResult res = billingClient.launchBillingFlow(activity, flowBuilder.build());
            if (res.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                PluginCall failed = pendingPurchaseCall;
                pendingPurchaseCall = null;
                if (failed != null) {
                    failed.reject("Unable to launch Google Play Billing: " + res.getDebugMessage());
                }
            }
        });
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult billingResult, @Nullable List<Purchase> purchases) {
        PluginCall call = pendingPurchaseCall;
        String expectedProductId = pendingProductId;
        String expectedType = pendingProductType;
        pendingPurchaseCall = null;

        if (call == null) return;

        int code = billingResult.getResponseCode();
        if (code == BillingClient.BillingResponseCode.OK && purchases != null && !purchases.isEmpty()) {
            Purchase matched = purchases.get(0);
            for (Purchase p : purchases) {
                if (p.getProducts().contains(expectedProductId)) {
                    matched = p;
                    break;
                }
            }
            call.resolve(purchaseToJson(matched, expectedType));
        } else if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
            call.reject("Purchase canceled by user.");
        } else {
            call.reject("Google Play purchase error (" + code + "): " + billingResult.getDebugMessage());
        }
    }

    @PluginMethod
    public void restorePurchases(PluginCall call) {
        withConnectedClient(() -> {
            JSArray out = new JSArray();
            QueryPurchasesParams inappParams = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build();
            billingClient.queryPurchasesAsync(inappParams, (res1, inappList) -> {
                if (res1.getResponseCode() == BillingClient.BillingResponseCode.OK && inappList != null) {
                    for (Purchase p : inappList) {
                        if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                            out.put(purchaseToJson(p, "inapp"));
                        }
                    }
                }
                QueryPurchasesParams subsParams = QueryPurchasesParams.newBuilder()
                    .setProductType(BillingClient.ProductType.SUBS)
                    .build();
                billingClient.queryPurchasesAsync(subsParams, (res2, subsList) -> {
                    if (res2.getResponseCode() == BillingClient.BillingResponseCode.OK && subsList != null) {
                        for (Purchase p : subsList) {
                            if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                                out.put(purchaseToJson(p, "subs"));
                            }
                        }
                    }
                    JSObject res = new JSObject();
                    res.put("purchases", out);
                    call.resolve(res);
                });
            });
        }, call);
    }

    @PluginMethod
    public void acknowledgePurchase(PluginCall call) {
        String token = call.getString("purchaseToken", "").trim();
        if (token.isEmpty()) {
            call.reject("purchaseToken required");
            return;
        }
        withConnectedClient(() -> {
            AcknowledgePurchaseParams ackParams = AcknowledgePurchaseParams.newBuilder()
                .setPurchaseToken(token)
                .build();
            billingClient.acknowledgePurchase(ackParams, billingResult -> {
                JSObject res = new JSObject();
                res.put("acknowledged", billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK);
                call.resolve(res);
            });
        }, call);
    }

    private JSObject productDetailsToJson(ProductDetails pd) {
        JSObject obj = new JSObject();
        String productType = BillingClient.ProductType.SUBS.equals(pd.getProductType()) ? "subs" : "inapp";
        obj.put("productId", pd.getProductId());
        obj.put("productType", productType);
        obj.put("title", pd.getTitle());
        obj.put("description", pd.getDescription());

        if ("subs".equals(productType)) {
            List<ProductDetails.SubscriptionOfferDetails> offers = pd.getSubscriptionOfferDetails();
            if (offers != null && !offers.isEmpty()) {
                ProductDetails.SubscriptionOfferDetails firstOffer = offers.get(0);
                obj.put("basePlanId", firstOffer.getBasePlanId());
                List<ProductDetails.PricingPhase> phases = firstOffer.getPricingPhases().getPricingPhaseList();
                if (!phases.isEmpty()) {
                    ProductDetails.PricingPhase phase = phases.get(0);
                    obj.put("formattedPrice", phase.getFormattedPrice());
                    obj.put("priceCurrencyCode", phase.getPriceCurrencyCode());
                    obj.put("priceAmountMicros", phase.getPriceAmountMicros());
                }
            }
        } else {
            ProductDetails.OneTimePurchaseOfferDetails otp = pd.getOneTimePurchaseOfferDetails();
            if (otp != null) {
                obj.put("formattedPrice", otp.getFormattedPrice());
                obj.put("priceCurrencyCode", otp.getPriceCurrencyCode());
                obj.put("priceAmountMicros", otp.getPriceAmountMicros());
            }
        }
        return obj;
    }

    private JSObject purchaseToJson(Purchase p, String fallbackType) {
        JSObject obj = new JSObject();
        List<String> prods = p.getProducts();
        obj.put("productId", prods.isEmpty() ? "" : prods.get(0));
        obj.put("productType", fallbackType);
        obj.put("packageName", p.getPackageName());
        obj.put("purchaseToken", p.getPurchaseToken());
        obj.put("orderId", p.getOrderId());
        obj.put("purchaseTime", p.getPurchaseTime());
        obj.put("purchaseState", p.getPurchaseState());
        obj.put("acknowledged", p.isAcknowledged());
        return obj;
    }
}
