import { test, expect } from "@playwright/test";
import { modes } from "../app/types";
import { mkdirSync } from "node:fs";
for (const [width, height] of [
  [1920, 1080],
  [1366, 768],
  [2560, 1440],
])
  test("Console at " + width, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator(".r0 strong")).toHaveText("-64.40");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator("canvas")).toHaveCount(2);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight,
      ),
    ).toBeTruthy();
    mkdirSync("docs", { recursive: true });
    await page.screenshot({ path: "docs/workspace-" + width + ".png" });
    if (width === 1920) {
      const btn = (n: string) =>
        page.getByRole("button", { name: n, exact: true });
      await btn("Next").click();
      await expect(page.locator(".signal strong")).toContainText(
        "Insufficient",
      );
      await btn("Previous").click();
      await expect(page.locator(".r0 strong")).toHaveText("-64.40");
      await btn("Play").click();
      await expect(page.locator(".tag")).toHaveText("REPLAY");
      await expect(page.locator(".r0 strong")).toHaveText("-61.74");
      await btn("Pause").click();
      await btn("Restart").click();
      await btn("Pause").click();
      await btn("Zoom in").click();
      await btn("Zoom out").click();
      await btn("Reset zoom").click();
      await btn("MENU").click();
      await btn("Analysis").click();
      await page.getByLabel("Comparison reference").selectOption({ index: 1 });
      await btn("Close menu").click();
      for (const m of modes) {
        await page.getByLabel("Display 1", { exact: true }).selectOption(m);
        if (m === "Spectral statistics")
          await expect(page.locator(".stats")).toBeVisible();
        else await expect(page.locator("canvas").first()).toBeVisible();
      }
      await btn("Layout").click();
      await page.getByLabel("Workspace layout").selectOption("Quad");
      await btn("Close menu").click();
      await expect(page.locator(".plot")).toHaveCount(4);
      await btn("Expand display").first().click();
      await expect(page.locator(".plot")).toHaveCount(1);
      await btn("Expand display").first().click();
      const dl = page.waitForEvent("download");
      await btn("Export").click();
      expect((await dl).suggestedFilename()).toBe("FieldFox-analysis.json");
      await btn("Connect").click();
      await expect(page.getByRole("dialog")).toContainText("DISCONNECTED");
      await btn("Close menu").click();
      await expect(btn("Record")).toBeDisabled();
    }
    expect(errors).toEqual([]);
  });

test("Instrument configuration, file import and isolated live recording", async ({
  page,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto("/");
  await expect(page.locator(".r0 strong")).toHaveText("-64.40");
  await btn("Source").click();
  await page.getByLabel("Capture", { exact: true }).selectOption({ index: 2 });
  await btn("Close menu").click();
  await expect(page.locator(".signal strong")).toContainText("Candidate");
  await page.getByLabel("Playback speed").selectOption("4");
  await btn("Layout").click();
  for (const [name, count] of [
    ["Single", 1],
    ["Horizontal split", 2],
    ["Large + two", 3],
    ["Vertical split", 2],
  ] as const) {
    await page.getByLabel("Workspace layout").selectOption(name);
    await expect(page.locator(".plot")).toHaveCount(count);
  }
  await page.getByLabel("Split position").press("ArrowRight");
  await dialog.getByRole("button", { name: "Readouts", exact: true }).click();
  await page.getByLabel("Compact readings").check();
  await page.getByLabel("Baseline", { exact: true }).uncheck();
  await expect(page.locator(".r2")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Display", exact: true }).click();
  await page.getByLabel("intensity", { exact: true }).check();
  await page.getByLabel("inset", { exact: true }).check();
  await page.getByLabel("angle", { exact: true }).fill("280");
  await page.getByLabel("angle", { exact: true }).press("Tab");
  await btn("Close menu").click();
  await expect(page.locator(".plotmeta").first()).toContainText("280");
  await page.reload();
  await expect(page.locator(".plotmeta").first()).toContainText("280");
  await expect(page.locator(".r2")).toHaveCount(0);
  await btn("Fullscreen").click();
  await expect
    .poll(() => page.evaluate(() => !!document.fullscreenElement))
    .toBeTruthy();
  await btn("Fullscreen").click();
  await btn("Source").click();
  const chooser = page.waitForEvent("filechooser");
  await btn("Import CSV").click();
  await (
    await chooser
  ).setFiles({
    name: "partial.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("frequency_Hz,trace_value\n1,2"),
  });
  await expect(page.getByRole("status")).toContainText("Incomplete sweep");
  await btn("Close menu").click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(
      new File(
        [
          "frequency_Hz,trace_value\n1825000000,-80\n1832000000,-65\n1836000000,-80",
        ],
        "bench.csv",
      ),
    );
    document
      .querySelector("main")!
      .dispatchEvent(
        new DragEvent("drop", { bubbles: true, dataTransfer: dt }),
      );
  });
  await expect(page.locator(".r0 strong")).toHaveText("-65.00");
  await btn("MENU").click();
  await dialog.getByRole("button", { name: "Analysis", exact: true }).click();
  await page.getByLabel("Interpret direct traces as dBm").check();
  await btn("Close menu").click();
  await expect(page.locator(".signal strong")).toContainText("Candidate");
  await btn("Connect").click();
  await expect(page.getByLabel("Interface")).toHaveValue("Ethernet");
  await page.getByLabel("Interface").selectOption("USB");
  await page.getByLabel("Native file export").check();
  await page.getByLabel("Interface").selectOption("Ethernet");
  await page.getByLabel("FieldFox LAN address").fill("127.0.0.1");
  await btn("Start acquisition").click();
  await btn("Close menu").click();
  await expect(page.locator(".tag")).toHaveText("LIVE");
  await btn("Record").click();
  await expect(page.locator(".rec")).toContainText("ON");
  await expect
    .poll(async () => {
      const r = await page.request.post("/api/analysis", { data: {} });
      return (await r.json()).sweeps.length;
    })
    .toBe(5);
  await btn("Stop recording").click();
  await btn("Pause").click();
  await expect(page.locator(".tag")).toHaveText("PAUSED");
  await btn("Play").click();
  await expect(page.locator(".tag")).toHaveText("LIVE");
  await btn("Connect").click();
  await btn("Disconnect").click();
  await expect(dialog).toContainText("DISCONNECTED");
  const runs = await (await page.request.get("/api/runs")).json();
  expect(runs).toHaveLength(1);
  await dialog.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByLabel("Saved run").selectOption(runs[0].filename);
  await expect(page.locator(".sectionhead small")).toHaveText(`${runs[0].total} CAPTURES`);
});

test("Live stream presents each sweep in order", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".sectionhead small")).toHaveText(/^[1-9]\d* CAPTURES$/);
  await page.evaluate(() => {
    const target = document.querySelector(".sectionhead small")!;
    const counts: number[] = [];
    new MutationObserver(() => {
      const count = Number(target.textContent?.split(" ")[0]);
      if (Number.isFinite(count) && counts.at(-1) !== count) counts.push(count);
    }).observe(target, { childList: true, characterData: true, subtree: true });
    (window as unknown as { fieldfoxCounts: number[] }).fieldfoxCounts = counts;
  });
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByLabel("FieldFox LAN address").fill("127.0.0.2");
  await page.getByRole("button", { name: "Start acquisition" }).click();
  await page.getByRole("button", { name: "Close menu" }).click();
  await expect(page.locator(".tag")).toHaveText("LIVE", { timeout: 10000 });
  await expect(page.locator(".topmiddle")).toContainText("FieldFox_", {
    timeout: 10000,
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { fieldfoxCounts: number[] }).fieldfoxCounts.filter(
            (count) => count > 0,
          ).length,
      ),
    )
    .toBeGreaterThanOrEqual(6);
  const counts = await page.evaluate(
    () => (window as unknown as { fieldfoxCounts: number[] }).fieldfoxCounts,
  );
  expect(counts.filter((count) => count > 0).slice(0, 6)).toEqual([1, 2, 3, 4, 5, 6]);
  await expect
    .poll(async () => {
      const text = await page.locator(".plotmeta").first().textContent();
      return Number(text?.match(/(\d+) FPS/)?.[1] || 0);
    })
    .toBeGreaterThanOrEqual(30);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect" }).click();
});
