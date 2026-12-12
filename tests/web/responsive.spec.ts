import { expect, test } from "@playwright/test";

const viewports = [
  { name: "desktop-large", width: 1920, height: 1080, stacked: false },
  { name: "desktop", width: 1280, height: 800, stacked: false },
  { name: "tablet-landscape", width: 1024, height: 768, stacked: true },
  { name: "tablet-portrait", width: 768, height: 1024, stacked: true },
  { name: "mobile", width: 390, height: 844, stacked: true },
  { name: "mobile-small", width: 360, height: 640, stacked: true },
];

test.describe("Responsive layout tests", () => {
  for (const vp of viewports) {
    test(`index.html has no horizontal overflow on ${vp.name} (${vp.width}x${vp.height})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/");
      await expect(page.locator("#svgOutput svg")).toBeVisible();

      // Render Options を開いた状態でも横スクロールが発生しないことを確認
      await page.locator("summary").click();
      await expect(page.locator("#fontSizeInput")).toBeVisible();

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const container = document.querySelector(".container");
        const input = document.querySelector(".input-section");
        const output = document.querySelector(".output-section");
        const inputRect = input?.getBoundingClientRect();
        const outputRect = output?.getBoundingClientRect();
        const containerStyle = container ? getComputedStyle(container) : null;
        return {
          scrollWidth: doc.scrollWidth,
          clientWidth: doc.clientWidth,
          flexDirection: containerStyle?.flexDirection,
          inputTop: inputRect?.top ?? 0,
          outputTop: outputRect?.top ?? 0,
          inputWidth: inputRect?.width ?? 0,
          outputWidth: outputRect?.width ?? 0,
          editorWidth:
            document.querySelector("#spdEditorContainer")?.clientWidth ?? 0,
          editorHeight:
            document.querySelector("#spdEditorContainer")?.clientHeight ?? 0,
        };
      });

      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.editorWidth).toBeGreaterThan(200);
      expect(metrics.editorHeight).toBeGreaterThan(150);

      if (vp.stacked) {
        expect(metrics.flexDirection).toBe("column");
        expect(metrics.outputTop).toBeGreaterThan(metrics.inputTop);
      } else {
        expect(metrics.flexDirection).toBe("row");
        expect(Math.abs(metrics.outputTop - metrics.inputTop)).toBeLessThan(5);
      }
    });
  }

  for (const pagePath of ["/commands.html", "/render_options.html"]) {
    for (const vp of [
      { name: "desktop", width: 1280, height: 800 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "mobile", width: 390, height: 844 },
    ]) {
      test(`${pagePath} has no horizontal overflow on ${vp.name} (${vp.width}x${vp.height})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(pagePath);

        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));

        expect(metrics.scrollWidth).toBeLessThanOrEqual(
          metrics.clientWidth + 1,
        );
      });
    }
  }

  test("index.html handles viewport resize without overflow or broken editor", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("#svgOutput svg")).toBeVisible();

    for (const size of [
      { width: 768, height: 1024 },
      { width: 375, height: 812 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        editorWidth:
          document.querySelector("#spdEditorContainer")?.clientWidth ?? 0,
        editorHeight:
          document.querySelector("#spdEditorContainer")?.clientHeight ?? 0,
      }));

      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.editorWidth).toBeGreaterThan(200);
      expect(metrics.editorHeight).toBeGreaterThan(150);
    }
  });
});
