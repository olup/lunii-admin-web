import { createClient } from "@getporcupine/browser";
import { publicExceptions } from "./error-reporting";
import type { UsageEvent } from "./usage-events";

const browserKey: string | undefined = import.meta.env.VITE_PORCUPINE_BROWSER_KEY;
const ingestionOrigin = "https://api.getporcupine.eu";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function browserIdentity() {
  try {
    window.sessionStorage.setItem("lunii_usage_storage_probe", "1");
    window.sessionStorage.removeItem("lunii_usage_storage_probe");
    const storage = window.localStorage;
    // Keep an existing anonymous ID across the SDK migration.
    const previous = storage.getItem("lunii_browser_id") ??
      JSON.parse(storage.getItem("ph_lunii_usage") ?? "null")?.distinct_id;
    const id = typeof previous === "string" && uuid.test(previous) ? previous : crypto.randomUUID();
    storage.setItem("lunii_browser_id", id);
    return id;
  } catch {
    return undefined;
  }
}

function sessionId() {
  try {
    const now = Date.now();
    const storage = window.localStorage;
    const session = JSON.parse(storage.getItem("lunii_session") ?? "null");
    if (typeof session?.id === "string" && uuid.test(session.id) &&
        now - session.last < 30 * 60_000 && now - session.start < 24 * 60 * 60_000) {
      storage.setItem("lunii_session", JSON.stringify({ ...session, last: now }));
      return session.id;
    }
    const id = crypto.randomUUID();
    storage.setItem("lunii_session", JSON.stringify({ id, start: now, last: now }));
    return id;
  } catch {
    return undefined;
  }
}

function startAnalytics(key: string) {
  try {
    const browserId = browserIdentity();
    const analytics = createClient(key, {
      api_host: ingestionOrigin,
      builtInEvents: "all",
      context: true,
      capture_console_errors: true,
      // Pack titles, device names and local filenames can appear throughout the UI.
      dom: { maskText: true, maskAttributes: true },
      build_id: __COMMIT_HASH__.trim(),
      feature_flags: { distinct_id: browserId, flag_keys: ["demo"] },
      beforeSend(event, properties) {
        if (event === "$exception") {
          const exceptions = publicExceptions(properties.$exception_list, window.location.origin);
          return {
            $exception_list: exceptions.length ? exceptions : [{ type: "Error" }],
            $exception_source: properties.$exception_source,
            $exception_handled: properties.$exception_handled,
            $exception_build_id: properties.$exception_build_id,
            $geoip_disable: true,
          };
        }
        return { ...properties, $session_id: browserId ? sessionId() : undefined, $geoip_disable: true };
      },
    });
    return { analytics, browserId };
  } catch {
    // Invalid configuration or an unsupported browser must not prevent startup.
    return undefined;
  }
}

const { analytics, browserId } = (browserKey && startAnalytics(browserKey)) || {};

export function subscribeToFeatureFlags(notify: () => void) {
  return analytics?.onFeatureFlags(notify) ?? (() => {});
}

export function getHomepageFlag() {
  return analytics?.getFeatureFlag("demo", { send_event: false });
}

export function captureHomepageFlagExposure() {
  analytics?.getFeatureFlag("demo");
}

export function homepageColorForFlag(flag: ReturnType<typeof getHomepageFlag>) {
  if (flag === true || flag === "teal") return "teal";
  if (flag === "violet" || flag === "pink") return flag;
  return undefined;
}

export function captureUsage(...[name, properties]: UsageEvent) {
  if (!browserKey || !analytics) return;
  if (browserId) {
    analytics.capture(name, properties);
    return;
  }

  // SDK batches always carry an ID. Keep blocked-storage usage anonymous.
  void fetch(ingestionOrigin + "/ingest/v1/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Porcupine-Key": browserKey },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    body: JSON.stringify({ type: "track", name, properties, context: { geoip_disable: true } }),
  }).catch(() => {
    // A metrics failure must not interrupt the app.
  });
}
