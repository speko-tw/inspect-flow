// #1267：同一個內業帳號從「新增查核項目」走到「派出、去現場查核、完成」，
// 只靠畫面上的下一步，並記錄換頁與點按次數。
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { demoBaseUrl } from "./base-url.mjs";

const base = demoBaseUrl();
const work = process.env.DEMO_WORK_DIR;
const screenshots = process.env.DEMO_SCREENSHOTS_DIR;
assert.ok(work && screenshots, "請設定 DEMO_WORK_DIR 與 DEMO_SCREENSHOTS_DIR");
const seed = JSON.parse(
  await readFile(path.join(work, "seed-result.json"), "utf8"),
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const report = [];
let currentPage;

try {
  await mkdir(screenshots, { recursive: true });
  for (const [width, colorScheme] of [
    [1280, "light"],
    [375, "dark"],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme,
    });
    const page = await context.newPage();
    currentPage = page;
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const prefix = `${width}-${colorScheme}`;
    const shot = async (name) => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${prefix} ${name} 橫向捲動`,
      );
      await page.screenshot({
        path: path.join(screenshots, `${prefix}-${name}.png`),
        fullPage: true,
      });
    };
    // 計數：點按次數與路徑變化（換頁）。
    let clicks = 0;
    let pages = 0;
    let lastPath = "";
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      const next = new URL(frame.url()).pathname;
      if (next !== lastPath) pages += 1;
      lastPath = next;
    });
    const click = async (locator) => {
      clicks += 1;
      await locator.click();
    };

    await page.goto(base);
    await page.getByLabel("帳號名稱或 Email").fill("demo-office");
    await page.getByLabel("密碼", { exact: true }).fill("DemoOffice2026");
    await page.getByRole("button", { name: "登入", exact: true }).click();
    await page.getByLabel("帳號名稱或 Email").waitFor({ state: "detached" });

    // 起點：新增查核項目表單已填好，按下送出之前。
    const stamp = `${prefix} ${Date.now()}`;
    const itemTitle = `DEMO 下一步 ${stamp}`;
    await page.goto(`${base}/projects/${seed.projects.B}/inspection-items/new`);
    await page.getByLabel("查核項目名稱", { exact: true }).fill(itemTitle);
    const grid = page.getByRole("region", { name: "查核項次表格" });
    await grid.getByRole("button", { name: "貼上表格資料" }).click();
    const dialog = page.getByRole("dialog", { name: "預覽貼上的表格資料" });
    await dialog.getByRole("textbox").fill("下一步項次一\t無\t\t\t1\t");
    await dialog.getByRole("button", { name: /加入(表格|項次)/ }).click();
    clicks = 0;
    pages = 0;
    await click(page.getByRole("button", { name: /^新增查核項目/ }));
    const next = page.getByRole("link", { name: "用這個項目建立任務" });
    await next.waitFor();
    await shot("item-created");

    // 1. 用這個項目建立任務
    await click(next);
    const checkbox = page.getByRole("checkbox", {
      name: new RegExp(itemTitle),
    });
    await checkbox.waitFor();
    assert.equal(await checkbox.isChecked(), true, "項目已預先勾選");
    await shot("task-form");
    const zone = page.locator('[data-field="task-zone"]');
    if (await zone.count()) {
      const first = page.getByRole("radio").first();
      if (await first.count()) await click(first);
      else await zone.selectOption({ index: 1 });
    }
    // 派出前要有建議指派人；選目前登入的內業本人，之後才能在現場頁開始。
    const assignee = page.locator('select[data-field="task-assignee"]');
    if (await assignee.count()) {
      clicks += 1;
      await assignee.selectOption({ label: "林承安" });
    } else {
      await click(
        page
          .locator('fieldset[data-field="task-assignee"]')
          .getByRole("radio", { name: "林承安" }),
      );
    }
    await click(page.getByRole("button", { name: "新增草稿查核任務" }));
    // 2. 任務頁：派出
    const dispatch = page.getByRole("button", { name: "派出任務" });
    await dispatch.waitFor();
    await click(dispatch);
    await click(page.getByRole("button", { name: "確認派出" }));
    const field = page.getByRole("link", { name: "去現場查核" });
    await field.waitFor();
    const toDispatch = { clicks, pages };
    await shot("task-dispatched");

    // 3. 去現場查核並完成
    await click(field);
    await page.waitForURL(/\/tasks\//);
    const toFieldPage = { clicks, pages };
    await click(page.getByRole("button", { name: "開始查核" }));
    await click(page.getByRole("button", { name: "確認開始查核" }));
    await page.getByText("查核進行中").first().waitFor();
    await shot("field-started");
    await click(page.getByRole("button", { name: /^開始作答，項次 1：/ }));
    await click(page.getByRole("button", { name: "不適用", exact: true }));
    await page.getByLabel(/不適用原因/).fill("DEMO 本項不適用");
    await click(page.getByRole("button", { name: /儲存並檢查完成/ }));
    await click(page.getByRole("button", { name: "檢查並完成" }));
    await click(page.getByRole("button", { name: "確認完成任務" }));
    await page.getByText("任務已完成。").first().waitFor();
    await shot("field-completed");
    report.push({
      prefix,
      toDispatch,
      toFieldPage,
      toCompleted: { clicks, pages },
      errors,
    });
    assert.deepEqual(errors, [], `${prefix} 頁面錯誤`);
    await context.close();
  }
  await writeFile(
    path.join(screenshots, "next-step-report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  if (currentPage)
    await currentPage.screenshot({
      path: path.join(screenshots, "failure.png"),
      fullPage: true,
    });
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
