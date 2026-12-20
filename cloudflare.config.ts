import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "tutorfinder",
    entrypoint: "./src/worker-entry.ts",
    compatibilityDate: "2026-12-02",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: false,
    previewUrls: false,
    domains: [{ hostname: "tutorfinder.pilotai.space", production: true, previews: false }],
    triggers: [
      triggers.scheduled({ schedule: "* * * * *" }),
    ],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    observability: {
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        invocationLogs: false,
        persist: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
        persist: true,
      },
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ id: "648e9b22-8ecd-49fb-9b84-92d1ff34dd48" }),
      PRIVATE_FILES: bindings.r2({ name: "tutorfinder-private" }),
      LINE_LIFF_ID: bindings.text("2011204493-x3Zg7Ksl"),
      APP_URL: bindings.text("https://tutorfinder.pilotai.space"),
      PAYMENT_PROVIDER: bindings.text("stripe"),
      FINANCIAL_ENVIRONMENT: bindings.text("live"),
      STRIPE_CONNECT_ENABLED: bindings.text("false"),
      STRIPE_CONNECT_LIVE_ENABLED: bindings.text("false"),
      STRIPE_PAYMENTS_LIVE_ENABLED: bindings.text("true"),
      STRIPE_REFUND_WORKER_ENABLED: bindings.text("false"),
      STRIPE_RECOVERY_WORKER_ENABLED: bindings.text("false"),
    },
  }),
});
