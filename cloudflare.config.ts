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
      DB: bindings.d1({ id: "4a08e9da-d5a3-4c45-8fa2-a9515d06c8e6" }),
      PRIVATE_FILES: bindings.r2({ name: "tutorfinder-private" }),
      LINE_LIFF_ID: bindings.text("2011204493-x3Zg7Ksl"),
      APP_URL: bindings.text("https://tutorfinder.pilotai.space"),
      PAYMENT_PROVIDER: bindings.text("mock"),
      FINANCIAL_ENVIRONMENT: bindings.text("sandbox"),
      STRIPE_CONNECT_ENABLED: bindings.text("false"),
      STRIPE_CONNECT_LIVE_ENABLED: bindings.text("false"),
      STRIPE_PAYMENTS_LIVE_ENABLED: bindings.text("false"),
      STRIPE_REFUND_WORKER_ENABLED: bindings.text("false"),
      STRIPE_RECOVERY_WORKER_ENABLED: bindings.text("false"),
    },
  }),
});
