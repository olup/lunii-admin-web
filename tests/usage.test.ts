import { afterEach, expect, it, vi } from "vitest";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

async function start(localStorage: ReturnType<typeof storage> | undefined) {
  vi.stubEnv("VITE_PORCUPINE_BROWSER_KEY", "pc_ci_test");
  vi.stubGlobal("__COMMIT_HASH__", "abc123\n");
  const browser = Object.assign(new EventTarget(), {
    location: new URL("https://lunii.example/"), localStorage, sessionStorage: storage(),
    history: {}, navigator: { language: "fr" }, console: { error: vi.fn() },
  });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { title: "Lunii", referrer: "" }));
  const requests = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith("/flags/?v=2")) return Response.json({
      flags: { demo: { key: "demo", enabled: true, variant: "teal" } },
      requestId: "test-request", errorsWhileComputingFlags: false,
    });
    const body = JSON.parse(String(options.body));
    return Response.json({ status: 1, durability: "durable", received: body.batch?.length });
  });
  vi.stubGlobal("fetch", requests);
  const usage = await import("../src/usage");
  await vi.waitFor(() => expect(usage.getHomepageFlag()).toBe("teal"));
  const flush = () => browser.dispatchEvent(new Event("pagehide"));
  const bodies = () => requests.mock.calls.map(([, options]) => JSON.parse(String(options.body)));
  const events = (name: string) => bodies().flatMap(body => body.batch ?? [])
    .filter(({ event }: { event: string }) => event === name);
  return { usage, browser, requests, bodies, flush, events };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("keeps the existing browser ID, reads silently, and exposes demo once when displayed", async () => {
  const local = storage();
  const id = crypto.randomUUID();
  local.setItem("ph_lunii_usage", JSON.stringify({ distinct_id: id }));
  const { usage, requests, bodies, flush, events } = await start(local);
  usage.captureUsage("lunii_app_opened");
  flush();
  expect(bodies()[0]).toMatchObject({ flag_keys: ["demo"], distinct_id: id });
  expect(events("lunii_app_opened")[0]).toMatchObject({
    event: "lunii_app_opened", distinct_id: id, properties: expect.objectContaining({
      "$feature/demo": "teal", $active_feature_flags: ["demo"], $geoip_disable: true,
      $session_id: expect.any(String),
    }),
  });
  usage.captureHomepageFlagExposure();
  usage.captureHomepageFlagExposure();
  await vi.waitFor(() => {
    flush();
    expect(events("$feature_flag_called")).toHaveLength(1);
  });
  expect(events("$feature_flag_called")[0]).toMatchObject({
    event: "$feature_flag_called", distinct_id: id,
    properties: { $feature_flag: "demo", $geoip_disable: true, $session_id: events("lunii_app_opened")[0].properties.$session_id },
  });
  for (const [, options] of requests.mock.calls) {
    expect(options).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  }
});

it("renews an idle session without losing browser identity", async () => {
  const local = storage();
  const previous = crypto.randomUUID();
  local.setItem("lunii_session", JSON.stringify({
    id: previous, start: Date.now() - 3_600_000, last: Date.now() - 1_800_000,
  }));
  const { usage, events, flush } = await start(local);
  usage.captureUsage("lunii_app_opened");
  flush();
  const [event] = events("lunii_app_opened");
  expect(event.distinct_id).toBe(local.getItem("lunii_browser_id"));
  expect(event.properties.$session_id).toEqual(expect.any(String));
  expect(event.properties.$session_id).not.toBe(previous);
});

it("keeps blocked-storage usage anonymous and strips private error details", async () => {
  const { usage, browser, bodies, flush, events } = await start(undefined);
  usage.captureUsage("lunii_app_opened");
  const error = new TypeError("private message");
  error.stack = "TypeError: private message\n    at secret (https://lunii.example/assets/app.js?private:2:5)";
  browser.dispatchEvent(Object.assign(new Event("error"), { error }));
  flush();
  expect(bodies()[1]).toEqual({ type: "track", name: "lunii_app_opened", context: { geoip_disable: true } });
  expect(events("$exception")[0]).toMatchObject({
    event: "$exception",
    properties: expect.objectContaining({
      $geoip_disable: true, $exception_build_id: "abc123",
      $exception_list: [{ type: "TypeError", stacktrace: {
        type: "raw", frames: [{ filename: "https://lunii.example/assets/app.js", lineno: 2, colno: 5 }],
      } }],
    }),
  });
  expect(JSON.stringify(bodies())).not.toMatch(/private|secret/);
});

it("captures navigation, masked interactions and sanitized console errors", async () => {
  const { browser, bodies, flush, events } = await start(storage());
  const button = {
    tagName: "BUTTON", matches: () => false,
    childNodes: [{ nodeType: 3, nodeValue: "Private pack" }],
    getAttribute: (key: string) => key === "title" ? "Private device" : null,
  };
  document.dispatchEvent(Object.assign(new Event("click"), { composedPath: () => [button] }));
  browser.console.error(new Error("Private filename.zip"));
  flush();

  expect(events("$pageview")[0].properties).toMatchObject({ $browser_language: "fr", $pathname: "/" });
  expect(events("$pageleave")).toHaveLength(1);
  expect(events("$autocapture")[0].properties).toMatchObject({
    $event_type: "click", $elements: [{ tag_name: "button" }],
  });
  expect(events("$exception")[0].properties).toMatchObject({
    $exception_source: "console.error", $exception_list: [{ type: "Error" }],
  });
  for (const body of bodies()) {
    for (const event of body.batch ?? []) expect(event.properties.$geoip_disable).toBe(true);
  }
  expect(JSON.stringify(bodies())).not.toContain("Private");
});

it.each(["", "invalid"])("does nothing with missing or invalid key %s", async key => {
  vi.stubEnv("VITE_PORCUPINE_BROWSER_KEY", key);
  vi.stubGlobal("__COMMIT_HASH__", "abc123");
  vi.stubGlobal("fetch", vi.fn());
  const usage = await import("../src/usage");
  usage.captureUsage("lunii_app_opened");
  expect(usage.getHomepageFlag()).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});
