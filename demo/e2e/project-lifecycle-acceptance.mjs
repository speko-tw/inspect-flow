// #1108：以真後端驗證可逆生命週期、唯讀守門與手機確認流程。
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { demoBaseUrl } from "./base-url.mjs";

const base = demoBaseUrl();
const work = process.env.DEMO_WORK_DIR;
const output = process.env.DEMO_SCREENSHOTS_DIR;
assert(work && output, "必須指定本輪示範與證據目錄");
const seed = JSON.parse(
  await readFile(path.join(work, "seed-result.json"), "utf8"),
);
const projectId = seed.projects.B;
const demoData = JSON.parse(
  await readFile(new URL("../data/seed.json", import.meta.url), "utf8"),
);
const projectSpec = demoData.projects.find((project) => project.key === "B");
const officeName = demoData.accounts.find(
  (account) => account.key === "office",
).name;

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
page.setDefaultTimeout(20000);
const measurements = [];

async function screenshot(label) {
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('p, [role="status"]'))
      .filter((node) => node.getClientRects().length)
      .every(
        (node) =>
          !/^(載入中…|正在載入|正在確認)/.test(node.textContent.trim()),
      ),
  );
  const size = page.viewportSize();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    label,
  );
  const buttons = await page
    .locator(".project-lifecycle button:visible")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          text: node.textContent,
          height: rect.height,
          width: rect.width,
        };
      }),
    );
  assert(
    buttons.every((button) => button.height >= 44 && button.width >= 44),
    JSON.stringify(buttons),
  );
  measurements.push({ label, size, buttons });
  await page.screenshot({
    path: path.join(output, `${label}.png`),
    fullPage: true,
  });
}

async function prepare(label) {
  await page
    .locator(".project-lifecycle")
    .getByRole("button", { name: label })
    .click();
  await page.getByRole("button", { name: "取消", exact: true }).waitFor();
  assert.match(
    await page.locator(".project-lifecycle").innerText(),
    /未完成任務 \d+ 筆/,
  );
}

async function confirm(label) {
  await page
    .locator(".project-lifecycle")
    .getByRole("button", { name: label, exact: true })
    .click();
  await page
    .getByRole("button", { name: "取消", exact: true })
    .waitFor({ state: "detached" });
}

try {
  await page.goto(base);
  await page.getByLabel("帳號名稱或 Email").fill("admin");
  await page.getByLabel("密碼", { exact: true }).fill("DemoAdmin2026");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.getByLabel("帳號名稱或 Email").waitFor({ state: "detached" });
  for (const width of [375, 1280]) {
    for (const colorScheme of ["light", "dark"]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      const prefix = `${width}-${colorScheme}`;
      await page.goto(`${base}/projects/manage`);
      await page
        .getByRole("link", { name: "開啟專案", exact: true })
        .first()
        .waitFor();
      // 先由清單開啟一個專案，確認概況入口可點；再用固定 DEMO-B 走相同狀態。
      await page
        .getByRole("link", { name: "開啟專案", exact: true })
        .first()
        .click();
      await page.goto(`${base}/projects/${projectId}`);
      await page
        .locator(".project-lifecycle")
        .getByRole("button", { name: "結案專案" })
        .waitFor();
      await prepare("結案專案");
      await screenshot(`${prefix}-close-confirm`);
      await page.getByRole("button", { name: "取消", exact: true }).click();
      await prepare("結案專案");
      await confirm("結案專案");
      await page.getByText("已結案", { exact: true }).waitFor();
      assert.equal(
        await page
          .getByRole("link", { name: "修改專案", exact: true })
          .count(),
        0,
      );
      const denied = await page.request.patch(
        `${base}/api/v1/projects/${projectId}`,
        { data: { name: "不可寫入" } },
      );
      assert.equal(denied.status(), 409);
      assert.equal((await denied.json()).error.code, "project.closed");
      await screenshot(`${prefix}-closed`);
      for (const section of ["members", "planning", "inspection-items"]) {
        await page.goto(`${base}/projects/${projectId}/${section}`);
        await page.getByText(/專案已結案，查核資料只能查看/).waitFor();
        await page.getByRole("heading", { level: 2 }).first().waitFor();
        if (section === "members") {
          await page.getByText(officeName, { exact: true }).first().waitFor();
        } else if (section === "planning") {
          await page
            .getByRole("link", {
              name: new RegExp(`${projectSpec.name}查核計畫`),
            })
            .first()
            .waitFor();
        } else {
          await page
            .getByRole("link", { name: /^查看「/ })
            .first()
            .waitFor();
        }

        assert.equal(
          await page
            .getByRole("button", {
              name: /^(加入成員|新增計畫|新增查核計畫|新增查核項目)$/,
            })
            .count(),
          0,
        );
        await screenshot(`${prefix}-closed-${section}`);
      }
      for (const key of ["B_pending_b", "B_in_progress"]) {
        await page.goto(`${base}/tasks/${seed.tasks[key]}`);
        await page.getByText(/專案已結案，查核資料只能查看/).waitFor();
        await page.getByRole("heading", { level: 1 }).waitFor();
        if (key === "B_in_progress") {
          await page
            .getByRole("button", { name: /查看結果/ })
            .first()
            .waitFor();
        }

        assert.equal(
          await page
            .getByRole("button", {
              name: /^(開始查核|檢查並完成)$|^開始作答|^修改作答/,
            })
            .count(),
          0,
        );
        await screenshot(`${prefix}-closed-field-${key}`);
      }
      await page.goto(`${base}/projects/${projectId}`);
      await page
        .locator(".project-lifecycle")
        .getByRole("button", { name: "封存專案" })
        .waitFor();
      await prepare("封存專案");
      await confirm("封存專案");
      await page.getByText("已封存", { exact: true }).waitFor();
      const frozen = await page.request.post(
        `${base}/api/v1/projects/${projectId}/reports`,
        { data: {} },
      );
      assert.equal(frozen.status(), 409);
      assert.equal((await frozen.json()).error.code, "project.archived");
      assert.equal(
        (
          await page.request.get(`${base}/api/v1/projects/${projectId}`)
        ).status(),
        200,
      );
      await screenshot(`${prefix}-archived`);
      await prepare("恢復專案");
      await page
        .locator(".project-lifecycle")
        .getByRole("button", { name: "恢復專案", exact: true })
        .click();
      await page.getByText("請填寫恢復原因。", { exact: true }).waitFor();
      await screenshot(`${prefix}-restore-reason`);
      await page.getByLabel("恢復原因（必填）").fill("DEMO 補辦報告");
      await confirm("恢復專案");
      await page.getByText("已結案", { exact: true }).waitFor();
      await prepare("恢復專案");
      await page.getByLabel("恢復原因（必填）").fill("DEMO 繼續查核");
      await confirm("恢復專案");
      await page.getByText("進行中", { exact: true }).waitFor();
      await screenshot(`${prefix}-active`);
    }
  }
  await writeFile(
    path.join(output, "measurements.json"),
    JSON.stringify(measurements, null, 2),
  );
  console.log(
    `PASS: 4 Chrome 真後端流程、${measurements.length} 張截圖、無橫捲且生命週期按鈕至少 44px`,
  );
} finally {
  await browser.close();
}
