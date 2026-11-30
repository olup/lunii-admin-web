import posthog from "posthog-js/no-external";
import type { CaptureResult } from "posthog-js/no-external";
import "posthog-js/dist/exception-autocapture.js";
import { publicExceptions } from "./error-reporting";
import type { UsageEvent } from "./usage-events";

const browserKey: string | undefined = import.meta.env.VITE_PORCUPINE_BROWSER_KEY;
const ingestionOrigin = "https://api.getporcupine.eu";

function send(path: string, headers: Record<string, string>, body: Record<string, unknown>) {
  void fetch(`${ingestionOrigin}${path}`, {
    method: "POST",
    headers,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    body: JSON.stringify(body),
  }).catch(() => {
    // A metrics failure must not interrupt the app.
  });
}

function sendUsage(name: string, properties?: Record<string, unknown>, actorId?: string, sessionId?: string) {
  if (!browserKey) return;

  send("/ingest/v1/events", { "Content-Type": "application/json", "X-Porcupine-Key": browserKey }, {
    type: "track",
    name,
    actor_id: actorId,
    properties,
    context: { geoip_disable: true, session_id: sessionId },
  });
}

function sendPostHogEvent(
  { event, uuid, timestamp }: CaptureResult,
  distinctId: string,
  properties: Record<string, unknown>,
) {
  if (!browserKey) return;
  send("/batch/", { "Content-Type": "text/plain" }, {
    api_key: browserKey,
    sent_at: new Date().toISOString(),
    batch: [{
      event,
      distinct_id: distinctId,
      timestamp,
      uuid,
      properties: { ...properties, $geoip_disable: true },
    }],
  });
}

function sendException(event: CaptureResult) {
  const exceptions = publicExceptions(event.properties.$exception_list, window.location.origin);
  if (exceptions.length === 0) return;
  sendPostHogEvent(event, "$posthog_cookieless", {
    $exception_list: exceptions,
    $exception_build_id: __COMMIT_HASH__.trim(),
  });
}

function hasBrowserStorage() {
  // The SDK can fall back to cookies when web storage is unavailable.
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      storage.setItem("lunii_usage_storage_probe", "1");
      storage.removeItem("lunii_usage_storage_probe");
    }
    return true;
  } catch {
    return false;
  }
}

const storageAvailable = Boolean(browserKey && hasBrowserStorage());
const sdkFetchOptions = {
  cache: "no-store",
  credentials: "omit",
  referrerPolicy: "no-referrer",
} satisfies RequestInit;
const analytics = browserKey ? posthog.init(browserKey, {
  api_host: ingestionOrigin,
  fetch_options: sdkFetchOptions,
  persistence: storageAvailable ? "localStorage" : "memory",
  persistence_name: "lunii_usage",
  opt_out_capturing_persistence_type: "localStorage",
  cross_subdomain_cookie: false,
  person_profiles: "never",
  autocapture: false,
  capture_exceptions: true,
  capture_pageview: false,
  capture_pageleave: false,
  capture_dead_clicks: false,
  capture_performance: false,
  capture_heatmaps: false,
  disable_session_recording: true,
  disable_surveys: true,
  disable_compression: true,
  flag_keys: ["demo"],
  remote_config_refresh_interval_ms: 0,
  save_referrer: false,
  save_campaign_params: false,
  ip: false,
  before_send: (event) => {
    if (event?.event === "$exception") {
      sendException(event);
      return null;
    }
    if (event?.event === "$feature_flag_called") {
      const { distinct_id } = event.properties;
      if (typeof distinct_id === "string") sendPostHogEvent(event, distinct_id, event.properties);
      return null;
    }
    if (!event?.event.startsWith("lunii_")) return null;

    const { distinct_id, $session_id, ...properties } = event.properties;

    // Use the native transport so every request omits credentials and referrers.
    sendUsage(
      event.event,
      properties,
      typeof distinct_id === "string" ? distinct_id : undefined,
      typeof $session_id === "string" ? $session_id : undefined,
    );
    return null;
  },
}) : undefined;

export function subscribeToFeatureFlags(notify: () => void) {
  return analytics?.onFeatureFlags(notify) ?? (() => {});
}

export function getHomepageFlag() {
  return analytics?.getFeatureFlag("demo", { fresh: true, send_event: false });
}

export function captureHomepageFlagExposure() {
  analytics?.getFeatureFlag("demo", { fresh: true });
}

export function homepageColorForFlag(flag: ReturnType<typeof getHomepageFlag>) {
  if (flag === true || flag === "teal") return "teal";
  if (flag === "violet" || flag === "pink") return flag;
  return undefined;
}

export function captureUsage(...[name, properties]: UsageEvent) {
  if (storageAvailable && analytics) {
    analytics.capture(name, properties);
  } else {
    sendUsage(name, properties);
  }
}
