const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { test, expect, _electron: electron } = require("@playwright/test");

test("account proxy authenticates, persists and can be cleared without replacing the profile", async () => {
  const projectRoot = path.resolve(__dirname, "..");
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "artway-proxy-"));
  const target = "http://artway-proxy-test.invalid/";
  const proxy = http.createServer((request, response) => {
    if (request.url !== target) {
      response.writeHead(404).end();
    } else if (request.headers["proxy-authorization"] === "Basic " + Buffer.from("test-user:test-pass").toString("base64")) {
      response.writeHead(200, { "Content-Type": "text/plain" }).end("proxied");
    } else {
      response.writeHead(407, { "Proxy-Authenticate": 'Basic realm="local test"' }).end();
    }
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const port = proxy.address().port;
  const packagedExecutable = process.env.ARTWAY_TEST_EXECUTABLE;
  const launch = () => electron.launch({
    executablePath: packagedExecutable || require("electron"),
    args: packagedExecutable ? [] : [projectRoot],
    cwd: projectRoot,
    env: { ...process.env, ARTWAY_MOCK_BROWSER: "1", ARTWAY_SKIP_CDP: "1", ARTWAY_USER_DATA_DIR: userDataDir },
  });
  let app;
  try {
    app = await launch();
    let page = await app.firstWindow();
    const id = await page.evaluate(async () => {
      const account = await window.artway.createAccount({ name: "Proxy Test", region: "local" });
      return account.id;
    });
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.getByRole("button", { name: "档案", exact: true }).click();
    const address = page.getByLabel(/动态代理地址/);
    await address.fill(`http://test-user:test-pass@127.0.0.1:${port}`);
    await page.getByRole("button", { name: "保存代理并重连" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => app.evaluate(async ({ session }, { id, target }) =>
      session.fromPartition("persist:artway-account-" + id).resolveProxy(target), { id, target }))
      .toBe(`PROXY 127.0.0.1:${port}`);
    await expect.poll(() => app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().some((contents) => contents.getURL().includes("mock-account") && !contents.isLoading())))
      .toBe(true);
    const response = await app.evaluate(async ({ webContents }, target) => {
      const accountView = webContents.getAllWebContents().find((contents) => contents.getURL().includes("mock-account"));
      await accountView.loadURL(target);
      return accountView.executeJavaScript("document.body.innerText");
    }, target);
    expect(response).toBe("proxied");
    const headerStatus = page.locator(".right .status");
    await expect(headerStatus).toHaveText("已连接");
    await app.evaluate(async ({ webContents }, target) => {
      const accountView = webContents.getAllWebContents().find((contents) => contents.getURL() === target);
      await accountView.executeJavaScript(`new Promise((resolve) => {
        const frame = document.createElement("iframe");
        frame.onload = () => resolve();
        frame.srcdoc = "<p>Child document</p>";
        document.body.append(frame);
      })`);
    }, target);
    await expect(headerStatus).toHaveText("已连接");
    expect(fs.readFileSync(path.join(userDataDir, "accounts.json"), "utf8")).not.toContain("test-pass");

    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.getByRole("button", { name: "档案", exact: true }).click();
    await expect(page.getByLabel(/动态代理地址（已配置）/)).toBeVisible();
    await page.getByRole("button", { name: "恢复系统网络" }).click();
    await expect.poll(() => page.evaluate(async () => (await window.artway.listAccounts())[0]))
      .toMatchObject({ id, proxyEnabled: false });
    await expect.poll(() => app.evaluate(async ({ session }, { id, target }) =>
      session.fromPartition("persist:artway-account-" + id).resolveProxy(target), { id, target }))
      .not.toBe(`PROXY 127.0.0.1:${port}`);
  } finally {
    if (app) await app.close();
    proxy.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
