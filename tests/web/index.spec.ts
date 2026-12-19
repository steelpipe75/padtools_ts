import * as fs from "node:fs";
import * as path from "node:path";
import { expect, type Page, test } from "@playwright/test";

const tempDir = path.join(process.cwd(), "tests", "web", "temp");

/** Monaco エディタの現在の値を取得する */
async function getMonacoValue(page: Page): Promise<string> {
  return page.evaluate(() => {
    return (window as any).__spdEditor?.getValue() ?? "";
  });
}

/** Monaco エディタにテキストを入力する（既存の内容を置き換える） */
async function setMonacoValue(page: Page, text: string): Promise<void> {
  await page.evaluate((value: string) => {
    (window as any).__spdEditor?.setValue(value);
  }, text);
  // SVG の再レンダリングを待つ
  await page.waitForTimeout(300);
}

test.describe("E2E tests for web", () => {
  test.beforeAll(() => {
    // Ensure the temp directory for test outputs exists.
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }
  });

  test.beforeEach(async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/");
  });

  test("should have the correct title", async ({ page }) => {
    await expect(page).toHaveTitle("SPD to SVG Converter");
  });

  test("should load default sample and render SVG", async ({ page }) => {
    // 入力にデフォルトのテキストがあるか確認
    const inputValue = await getMonacoValue(page);
    expect(inputValue).toContain(":terminal");

    // SVGがレンダリングされているか確認
    await expect(page.locator("#svgOutput svg")).toBeVisible();
  });

  test("should convert valid SPD input to SVG", async ({ page }) => {
    // 入力をクリアし、シンプルなSPDを入力
    await setMonacoValue(page, ":terminal start\n:terminal end");

    // SVGが更新されているか確認
    await expect(page.locator("#svgOutput svg")).toBeVisible();
    // SVGに出力テキストが存在するか検証
    await expect(page.locator("#svgOutput")).toContainText("start");
  });

  test("should show error message for invalid SPD input", async ({ page }) => {
    // 無効なSPDを入力（不明なコマンド）
    await setMonacoValue(page, ":unknown");

    // エラーメッセージを確認
    // アプリは .error-message クラスを持つ要素でエラーを表示する
    await expect(page.locator("#errorOutput .error-message")).toBeVisible();
    await expect(page.locator("#errorOutput")).toContainText("Error");
  });

  test("should highlight error line in editor and clear it when fixed", async ({
    page,
  }) => {
    // 2行目に構文エラーがある SPD を入力
    await setMonacoValue(page, ":terminal start\n:unknown\n:terminal end");

    await expect(page.locator("#errorOutput .error-message")).toBeVisible();
    await expect(page.locator("#errorOutput")).toContainText("Line: 2");

    // エディタ上で2行目にエラーハイライトのデコレーションが付与されていることを確認
    const highlightedLines = await page.evaluate(() => {
      const editor = (window as any).__spdEditor;
      const model = editor?.getModel();
      if (!model) return [];
      return model
        .getAllDecorations()
        .filter((d: any) => d.options?.className === "error-line-highlight")
        .map((d: any) => d.range.startLineNumber);
    });
    expect(highlightedLines).toEqual([2]);

    await expect(page.locator(".error-line-highlight")).toHaveCount(1);
    await expect(page.locator(".error-line-gutter")).toHaveCount(1);

    // 正常な SPD に修正するとハイライトが解除されることを確認
    await setMonacoValue(page, ":terminal start\n:terminal end");
    await expect(page.locator("#svgOutput svg")).toBeVisible();
    await expect(page.locator(".error-line-highlight")).toHaveCount(0);
    await expect(page.locator(".error-line-gutter")).toHaveCount(0);
  });

  test("should highlight error line for invalid JSON in AST input mode", async ({
    page,
  }) => {
    await page.check("#inputModeAst");
    await setMonacoValue(page, '{\n  "type": "nodeList",\n  invalid\n}');

    await expect(page.locator("#errorOutput .error-message")).toBeVisible();
    await expect(page.locator("#errorOutput")).toContainText("Line: 3");

    const highlightedLines = await page.evaluate(() => {
      const editor = (window as any).__spdEditor;
      const model = editor?.getModel();
      if (!model) return [];
      return model
        .getAllDecorations()
        .filter((d: any) => d.options?.className === "error-line-highlight")
        .map((d: any) => d.range.startLineNumber);
    });
    expect(highlightedLines).toEqual([3]);

    // 正常な JSON に修正するとハイライトが解除される
    await setMonacoValue(
      page,
      JSON.stringify({
        type: "nodeList",
        children: [{ type: "terminal", text: "AST OK" }],
      }),
    );
    await expect(page.locator("#svgOutput svg")).toBeVisible();
    await expect(page.locator(".error-line-highlight")).toHaveCount(0);
  });

  test("should download SPD file", async ({ page }) => {
    // プロンプトのダイアログハンドラを設定
    page.on("dialog", (dialog) => dialog.accept("test_download.spd"));

    // ダウンロードを開始
    const downloadPromise = page.waitForEvent("download");
    await page.click("#downloadButton");
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe("test_download.spd");
  });

  test("should download SVG file", async ({ page }) => {
    // 入力欄を ':terminal 開始\ntest\n:terminal 終了' に書き換えた後
    await setMonacoValue(page, ":terminal 開始\ntest\n:terminal 終了");

    // SVGがレンダリングされるのを待つ
    await expect(page.locator("#svgOutput svg")).toBeVisible();

    // #downloadButtonでダウンロードできたsvgファイルがGoldenFileと一致するか確かめる
    // 実際にはSVGダウンロードボタンは #downloadSvgButton
    const expectedFileName = "test_output.svg";
    page.on("dialog", (dialog) => dialog.accept(expectedFileName));

    // ダウンロードイベントの待機とクリックを並列実行
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#downloadSvgButton"),
    ]);

    expect(download.suggestedFilename()).toBe(expectedFileName);

    // Read the downloaded file content from the stream
    const stream = await download.createReadStream();
    if (!stream) {
      throw new Error("Could not create read stream for download");
    }
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const downloadedSvg = Buffer.concat(chunks)
      .toString("utf-8")
      .replace(/\r\n/g, "\n");

    const goldenFilePath = path.join(
      process.cwd(),
      "tests",
      "web",
      "output",
      "simple_test.svg.txt",
    );

    // Save the downloaded SVG to a temp file for inspection
    const goldenFileName = path.basename(goldenFilePath, ".txt"); // e.g., "simple_test.svg"
    const tempOutputPath = path.join(tempDir, goldenFileName);
    fs.writeFileSync(tempOutputPath, downloadedSvg, "utf-8");

    if (fs.existsSync(goldenFilePath)) {
      const goldenSvg = fs
        .readFileSync(goldenFilePath, "utf-8")
        .replace(/\r\n/g, "\n");

      expect(downloadedSvg).toBe(goldenSvg);
    } else {
      console.warn(
        `Golden file not found: ${goldenFilePath}. Skipping assertion.`,
      );
    }
  });

  test("should apply render options and download correct SVG", async ({
    page,
  }) => {
    // Render Optionsを開く
    await page.locator("summary").click();

    // Render Options が表示されるのを待つ
    await expect(page.locator("#fontSizeInput")).toBeVisible();

    // フォントサイズ、背景色、ノード色を変更
    await page.locator("#fontSizeInput").fill("20");
    await page.locator("#baseBackgroundColorInput").fill("#cccccc");
    // checkboxをOFFにしないと色が反映されない
    await page.locator("#transparentBackgroundCheckbox").uncheck();
    await page.locator("#backgroundColorInput").fill("#eeeeee");

    // 変更を適用
    await page.locator("#applyOptionsButton").click();

    // 変更がSVGに反映されるのを待つ
    await page.waitForTimeout(500); // debounce

    // SVGがレンダリングされていることを確認
    await expect(page.locator("#svgOutput svg")).toBeVisible();

    // ダウンロードするSVGがGoldenFileと一致するか確かめる
    const expectedFileName = "render_options_test.svg";
    page.on("dialog", (dialog) => dialog.accept(expectedFileName));

    // ダウンロードイベントの待機とクリックを並列実行
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#downloadSvgButton"),
    ]);

    expect(download.suggestedFilename()).toBe(expectedFileName);

    // ダウンロードしたファイルの内容を読み込む
    const stream = await download.createReadStream();
    if (!stream) {
      throw new Error("Could not create read stream for download");
    }
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const downloadedSvg = Buffer.concat(chunks)
      .toString("utf-8")
      .replace(/\r\n/g, "\n");

    const goldenFilePath = path.join(
      process.cwd(),
      "tests",
      "web",
      "output",
      "render_options_test.svg.txt",
    );

    // Save the downloaded SVG to a temp file for inspection
    const goldenFileName = path.basename(goldenFilePath, ".txt");
    const tempOutputPath = path.join(tempDir, goldenFileName);
    fs.writeFileSync(tempOutputPath, downloadedSvg, "utf-8");

    if (fs.existsSync(goldenFilePath)) {
      const goldenSvg = fs
        .readFileSync(goldenFilePath, "utf-8")
        .replace(/\r\n/g, "\n");
      expect(downloadedSvg).toBe(goldenSvg);
    } else {
      console.warn(
        `Golden file not found: ${goldenFilePath}. Skipping assertion.`,
      );
    }
  });

  test("should download AST file", async ({ page }) => {
    await setMonacoValue(page, ":terminal start\n:terminal end");

    // AST表示モードに切り替える
    await page.check("#displayModeAst");
    // ボタンが安定するのを待つ
    await expect(page.locator("#downloadAstButton")).toBeVisible();
    await expect(page.locator("#downloadAstButtonLabel")).toHaveText(
      "Download AST",
    );

    const expectedFileName = "test_ast.json";
    let capturedDefaultName = "";
    page.on("dialog", (dialog) => {
      capturedDefaultName = dialog.defaultValue();
      dialog.accept(expectedFileName);
    });

    // ダウンロードイベントの待機とクリックを並列実行
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#downloadAstButton").click(),
    ]);

    expect(capturedDefaultName).toBe("ast.json");
    expect(download.suggestedFilename()).toBe(expectedFileName);

    const stream = await download.createReadStream();
    if (!stream) {
      throw new Error("Could not create read stream for AST download");
    }
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const downloadedAst = JSON.parse(Buffer.concat(chunks).toString("utf-8"));

    expect(downloadedAst.type).toBe("nodeList");
    expect(downloadedAst.children[0].text).toBe("start");
  });

  test("should update AST download button label and default filename for pretty mode", async ({
    page,
  }) => {
    await setMonacoValue(page, ":terminal start\n:terminal end");

    await page.check("#displayModeAstPretty");
    await expect(page.locator("#downloadAstButton")).toBeVisible();
    await expect(page.locator("#downloadAstButtonLabel")).toHaveText(
      "Download AST (pretty)",
    );

    let capturedDefaultName = "";
    page.on("dialog", (dialog) => {
      capturedDefaultName = dialog.defaultValue();
      dialog.accept(dialog.defaultValue());
    });

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#downloadAstButton").click(),
    ]);

    expect(capturedDefaultName).toBe("ast_pretty.json");
    expect(download.suggestedFilename()).toBe("ast_pretty.json");

    const stream = await download.createReadStream();
    if (!stream) {
      throw new Error("Could not create read stream for pretty AST download");
    }
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const downloadedText = Buffer.concat(chunks).toString("utf-8");
    expect(downloadedText).toContain('\n  "type": "nodeList"');
  });

  test("should render from AST input when checkbox is checked", async ({
    page,
  }) => {
    const astJson = JSON.stringify({
      type: "nodeList",
      children: [
        { type: "terminal", text: "AST Start" },
        { type: "terminal", text: "AST End" },
      ],
    });

    // 入力モードをASTに切り替える
    await page.check("#inputModeAst");

    // ASTを入力
    await setMonacoValue(page, astJson);

    // SVGがレンダリングされているか確認
    await expect(page.locator("#svgOutput svg")).toBeVisible();
    await expect(page.locator("#svgOutput")).toContainText("AST Start");
  });

  test("should include AST flag in share link and restore it", async ({
    page,
  }) => {
    const spdText = JSON.stringify({
      type: "nodeList",
      children: [{ type: "terminal", text: "Shared AST" }],
    });
    await setMonacoValue(page, spdText);
    // 入力モードをASTに切り替える
    await page.check("#inputModeAst");

    // クリップボードのモックはPlaywrightでは難しい場合があるが、URLを取得して検証する
    await page.click("#shareButton");

    // クリップボードにコピーされた内容を直接検証する代わりに、URLパラメータでの復元を検証する
    const bytes = new TextEncoder().encode(spdText);
    const binString = Array.from(bytes, (byte) =>
      String.fromCodePoint(byte),
    ).join("");
    const base64 = btoa(binString);

    await page.goto(`/?spd=${base64}&ast=1`);

    // Monaco エディタが初期化されるのを待つ
    await page.waitForFunction(() => !!(window as any).__spdEditor);

    // 復元を確認
    expect(await getMonacoValue(page)).toBe(spdText);
    expect(await page.isChecked("#inputModeAst")).toBe(true);
    await expect(page.locator("#svgOutput svg")).toBeVisible();
    await expect(page.locator("#svgOutput")).toContainText("Shared AST");
  });

  test("should enable JSON syntax highlighting when AST input mode is selected", async ({
    page,
  }) => {
    const astJson = JSON.stringify(
      {
        type: "nodeList",
        children: [{ type: "terminal", text: "AST Start" }],
      },
      null,
      2,
    );

    // 入力モードをASTに切り替える
    await page.check("#inputModeAst");
    await setMonacoValue(page, astJson);

    // モデルの言語が json であることを検証
    const languageId = await page.evaluate(() => {
      const editor = (window as any).__spdEditor;
      return editor?.getModel()?.getLanguageId();
    });
    expect(languageId).toBe("json");

    // Monaco のトークナイザーで JSON トークン（キー、文字列など）が生成されることを検証
    const tokenTypes = await page.evaluate(() => {
      const monaco = (window as any).__monaco;
      const editor = (window as any).__spdEditor;
      const text = editor?.getModel()?.getValue() ?? "";
      const tokens = monaco?.editor?.tokenize(text, "json");
      // 平坦化してトークンタイプの一覧を取得
      return (tokens ?? []).flatMap((lineTokens: any[]) =>
        lineTokens.map((t: any) => t.type),
      );
    });

    // string.key.json や string.value.json などのトークンが存在することを検証
    expect(tokenTypes).toContain("string.key.json");
    expect(tokenTypes).toContain("string.value.json");
  });

  test("should support fit width and fit height zoom modes", async ({
    page,
  }) => {
    const fitWidthButton = page.locator("#fitWidthButton");
    const fitHeightButton = page.locator("#fitHeightButton");
    const zoomLevelInput = page.locator("#zoomLevelInput");

    await expect(fitWidthButton).toBeVisible();
    await expect(fitHeightButton).toBeVisible();
    await expect(fitWidthButton).toHaveAttribute("aria-pressed", "false");
    await expect(fitHeightButton).toHaveAttribute("aria-pressed", "false");

    // 縦長のシンプルな図を入力して Fit Width を試す
    await setMonacoValue(page, ":terminal start\na\nb\nc\nd\ne\n:terminal end");
    await expect(page.locator("#svgOutput svg")).toBeVisible();

    await fitWidthButton.click();
    await expect(fitWidthButton).toHaveAttribute("aria-pressed", "true");
    await expect(fitHeightButton).toHaveAttribute("aria-pressed", "false");

    const widthFitMetrics = await page.evaluate(() => {
      const svgOutput = document.getElementById("svgOutput");
      const svg = svgOutput?.querySelector("svg");
      if (!svgOutput || !svg) {
        return { availableWidth: 0, renderedWidth: -1 };
      }
      const style = getComputedStyle(svgOutput);
      const availableWidth =
        svgOutput.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      const renderedWidth = svg.getBoundingClientRect().width;
      return { availableWidth, renderedWidth };
    });
    expect(
      Math.abs(widthFitMetrics.renderedWidth - widthFitMetrics.availableWidth),
    ).toBeLessThan(3);

    // Fit Height に切り替える
    await fitHeightButton.click();
    await expect(fitWidthButton).toHaveAttribute("aria-pressed", "false");
    await expect(fitHeightButton).toHaveAttribute("aria-pressed", "true");

    const heightFitMetrics = await page.evaluate(() => {
      const svgOutput = document.getElementById("svgOutput");
      const svg = svgOutput?.querySelector("svg");
      if (!svgOutput || !svg) {
        return { availableHeight: 0, renderedHeight: -1 };
      }
      const style = getComputedStyle(svgOutput);
      const availableHeight =
        svgOutput.clientHeight -
        Number.parseFloat(style.paddingTop) -
        Number.parseFloat(style.paddingBottom);
      const renderedHeight = svg.getBoundingClientRect().height;
      return { availableHeight, renderedHeight };
    });
    expect(
      Math.abs(
        heightFitMetrics.renderedHeight - heightFitMetrics.availableHeight,
      ),
    ).toBeLessThan(3);

    const zoomBeforeEdit = await zoomLevelInput.inputValue();

    // SPD を編集して図のサイズが変わっても Fit Height が維持され倍率が再計算されること
    await setMonacoValue(
      page,
      ":terminal start\na\nb\nc\nd\ne\nf\ng\nh\ni\nj\n:terminal end",
    );
    await expect(fitHeightButton).toHaveAttribute("aria-pressed", "true");
    const zoomAfterEdit = await zoomLevelInput.inputValue();
    expect(Number(zoomAfterEdit)).toBeLessThan(Number(zoomBeforeEdit));

    // Reset Zoom で Fit モードが解除され 100% に戻ること
    await page.click("#resetZoomButton");
    await expect(fitHeightButton).toHaveAttribute("aria-pressed", "false");
    await expect(zoomLevelInput).toHaveValue("100");
  });

  test("should allow choosing preview background color only when grid is off", async ({
    page,
  }) => {
    const checkerboardButton = page.locator("#checkerboardButton");
    const previewBgInput = page.locator("#previewBackgroundColorInput");
    const svgOutput = page.locator("#svgOutput");

    // 初期状態はグリッドONのためカラーピッカーは無効
    await expect(checkerboardButton).toHaveAttribute("aria-pressed", "true");
    await expect(previewBgInput).toBeDisabled();
    await expect(svgOutput).toHaveClass(/show-checkerboard/);

    // グリッドOFFにすると有効になり、選択した背景色が反映される
    await checkerboardButton.click();
    await expect(checkerboardButton).toHaveAttribute("aria-pressed", "false");
    await expect(previewBgInput).toBeEnabled();
    await expect(svgOutput).not.toHaveClass(/show-checkerboard/);

    await previewBgInput.fill("#123456");
    await expect(svgOutput).toHaveCSS("background-color", "rgb(18, 52, 86)");

    // 再度グリッドONにすると無効に戻り、市松模様になる
    await checkerboardButton.click();
    await expect(checkerboardButton).toHaveAttribute("aria-pressed", "true");
    await expect(previewBgInput).toBeDisabled();
    await expect(svgOutput).toHaveClass(/show-checkerboard/);
    await expect(svgOutput).toHaveCSS("background-color", "rgb(238, 238, 238)");
  });
});
