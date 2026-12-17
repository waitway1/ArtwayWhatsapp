const path = require("node:path");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const XLSX = require("xlsx");
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  session,
  WebContentsView,
  Tray,
  Menu,
  shell,
} = require("electron");
const { randomUUID } = require("node:crypto");
const { AccountStore } = require("./lib/account-store.cjs");
const { buildFingerprint } = require("./lib/fingerprint.cjs");
const { readCustomerWorkbook } = require("./lib/customer-import.cjs");
const { CustomerStore } = require("./lib/customer-store.cjs");
const { configureAccountSession } = require("./lib/browser-session.cjs");
const { parseAccountProxy, configureAccountProxy } = require("./lib/account-proxy.cjs");
const { CampaignStore } = require("./lib/campaign-store.cjs");
const { CampaignService } = require("./lib/campaign-service.cjs");
const { sendWhatsAppMessage } = require("./lib/whatsapp-sender.cjs");
const { AttachmentStore } = require("./lib/message-attachments.cjs");
const { build } = require("../package.json");
// electron-builder 会精简 asar 内的 package.json（移除 build 字段），故需兜底
const appId = build?.appId || "com.artway.whatsapp";

const WHATSAPP_URL = "https://web.whatsapp.com/";
const MOCK_URL = `file://${path.join(__dirname, "mock-account.html").replace(/\\/g, "/")}`;
const APP_ICON = path.join(__dirname, "assets", "artway-whatsapp.ico");
const useMockBrowser = process.env.ARTWAY_MOCK_BROWSER === "1";

// 主应用程序沿用 Electron 默认 userData（%APPDATA%/artway-whatsapp），
// 保证 0.1.5 已有的账号 / 客户 / 模板 / 设置在升级到 1.0.0 后继续可见。
if (process.env.ARTWAY_USER_DATA_DIR) {
  app.setPath("userData", path.resolve(process.env.ARTWAY_USER_DATA_DIR));
}

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const logDirectory = () => path.join(app.getPath("userData"), "logs");

function log(level, ...parts) {
  const text = parts.map((part) => part instanceof Error ? (part.stack || part.message)
    : typeof part === "string" ? part : JSON.stringify(part)).join(" ");
  try {
    const dir = logDirectory();
    fsSync.mkdirSync(dir, { recursive: true });
    fsSync.appendFileSync(path.join(dir, `${new Date().toISOString().slice(0, 10)}.log`),
      `[${new Date().toISOString()}] [${level}] ${text}\n`, "utf8");
  } catch { /* 日志写入失败不影响主流程 */ }
  if (level === "ERROR") console.error(text);
  else if (level === "WARN") console.warn(text);
}

function readSettings() {
  try {
    const data = JSON.parse(fsSync.readFileSync(settingsFile(), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}
function writeSettings(next) {
  try {
    const file = settingsFile();
    fsSync.mkdirSync(path.dirname(file), { recursive: true });
    fsSync.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2), "utf8");
    fsSync.renameSync(`${file}.tmp`, file);
  } catch (error) { log("WARN", "设置保存失败", error); }
}

// 统一包装 IPC：任何失败都落盘到运行日志，便于打包后排查
function handle(channel, fn) {
  // 用索引形式注册，避免下方批量替换时命中自身
  ipcMain["handle"](channel, async (...args) => {
    try { return await fn(...args); }
    catch (error) { log("ERROR", `IPC ${channel} 失败`, error); throw error; }
  });
}

function openExternalSafely(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== "https:") return false;
    void shell.openExternal(parsed.href);
    log("INFO", `打开外部链接 ${parsed.hostname}`);
    return true;
  } catch { return false; }
}

if (process.platform === "win32") app.setAppUserModelId(appId);

const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();

let mainWindow = null;
let accountStore = null;
let customerStore = null;
let campaignService = null;
let attachmentStore = null;
let activeAccountId = null;
let attachedView = null;
let sendingView = null;
const defaultBrowserBounds = { x: 292, y: 64, width: 900, height: 700 };
let browserBounds = defaultBrowserBounds;
let browserVisible = true;
let isQuitting = false;
let tray = null;
let trayMenu = null;
let startupShowTimer = null;
const accountViews = new Map();
const pendingCustomerImports = new Map();

app.on("second-instance", () => {
  showMainWindow();
});

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setSkipTaskbar(false);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  tray = new Tray(APP_ICON);
  tray.setToolTip("ArtwayWhatsapp");
  trayMenu = Menu.buildFromTemplate([
    { label: '打开 ArtwayWhatsapp', click: showMainWindow },
    { type: 'separator' },
    { label: '打开运行日志', click: () => {
      fsSync.mkdirSync(logDirectory(), { recursive: true });
      void shell.openPath(logDirectory());
    } },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]);
  tray.setContextMenu(trayMenu);
  tray.on('double-click', showMainWindow);
  tray.on('click', showMainWindow);
}

function createMainWindow() {
  const saved = readSettings();
  const bounds = saved.bounds && Number.isFinite(saved.bounds.width) && Number.isFinite(saved.bounds.height)
    ? saved.bounds : null;
  mainWindow = new BrowserWindow({
    width: bounds?.width ?? 1360,
    height: bounds?.height ?? 860,
    x: Number.isFinite(bounds?.x) ? bounds.x : undefined,
    y: Number.isFinite(bounds?.y) ? bounds.y : undefined,
    minWidth: 800,
    minHeight: 640,
    show: false,
    backgroundColor: "#fdfdfc",
    title: "ArtwayWhatsapp",
    icon: APP_ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  if (process.env.ARTWAY_START_HIDDEN !== "1") {
    const showStartup = () => {
      clearTimeout(startupShowTimer);
      if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
    };
    mainWindow.once("ready-to-show", showStartup);
    mainWindow.webContents.once("did-finish-load", showStartup);
    startupShowTimer = setTimeout(showStartup, 2500);
  }
  const saveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const next = readSettings();
    next.bounds = mainWindow.getNormalBounds();
    next.maximized = mainWindow.isMaximized();
    writeSettings(next);
  };
  for (const event of ["resized", "moved", "maximize", "unmaximize"]) mainWindow.on(event, saveBounds);
  mainWindow.on("close", saveBounds);
  if (saved.maximized) mainWindow.maximize();
  log("INFO", "主窗口已创建", `${bounds?.width ?? 1360}x${bounds?.height ?? 860}`);

  mainWindow.on("close", (event) => {
    if (!isQuitting && tray && !tray.isDestroyed()) {
      event.preventDefault();
      clearTimeout(startupShowTimer);
      mainWindow.hide();
      mainWindow.setSkipTaskbar(true);
    }
  });
  mainWindow.on("closed", () => {
    for (const view of accountViews.values()) destroyView(view);
    accountViews.clear();
    attachedView = null;
    clearTimeout(startupShowTimer);
    mainWindow = null;
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

function partitionName(accountId) {
  return `persist:artway-account-${accountId}`;
}

function emitStatus(accountId, status, detail) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("accounts:status", { accountId, status, detail });
}

function describeNavigationFailure(errorCode, errorDescription, validatedUrl) {
  const code = Number.isFinite(errorCode) ? `错误码 ${errorCode}` : "未知错误码";
  return `WhatsApp 页面打开失败（${code}）：${errorDescription || "未知网络错误"}。地址：${validatedUrl || "未知地址"}`;
}

function isAllowedNavigation(targetUrl) {
  if (useMockBrowser && targetUrl.startsWith("file:")) return true;
  try {
    const parsed = new URL(targetUrl);
    return parsed.protocol === "https:" && (parsed.hostname === "web.whatsapp.com" || parsed.hostname.endsWith(".whatsapp.com"));
  } catch {
    return false;
  }
}

async function applyFingerprint(view, account) {
  const { webContents } = view;
  const fingerprint = account.fingerprint;
  const acceptLanguages = fingerprint.languages.join(",");
  webContents.session.setUserAgent(fingerprint.userAgent, acceptLanguages);

  if (process.env.ARTWAY_SKIP_CDP === "1") return;

  if (!webContents.debugger.isAttached()) webContents.debugger.attach("1.3");
  const send = async (method, params) => {
    let timer;
    try {
      return await Promise.race([
        webContents.debugger.sendCommand(method, params).catch(() => undefined),
        new Promise((resolve) => { timer = setTimeout(resolve, 1_500); }),
      ]);
    } finally { clearTimeout(timer); }
  };
  await Promise.all([
    send("Emulation.setTimezoneOverride", { timezoneId: fingerprint.timezone }),
    send("Emulation.setLocaleOverride", { locale: fingerprint.locale }),
    send("Emulation.setHardwareConcurrencyOverride", { hardwareConcurrency: fingerprint.hardwareConcurrency }),
    send("Emulation.setUserAgentOverride", {
      userAgent: fingerprint.userAgent,
      acceptLanguage: acceptLanguages,
      platform: "Win32",
      userAgentMetadata: fingerprint.userAgentMetadata,
    }),
  ]);
}

function accountForRenderer({ encryptedProxy, ...account }) {
  return { ...account, proxyEnabled: Boolean(encryptedProxy) };
}

const proxyConfiguration = new WeakMap();

function getOrCreateAccountView(account) {
  if (accountViews.has(account.id)) {
    const existing = accountViews.get(account.id);
    if (!existing.webContents.isDestroyed() && !existing.needsRecovery) return existing;
    destroyView(existing);
    accountViews.delete(account.id);
  }

  const accountSession = session.fromPartition(partitionName(account.id), { cache: true });

  const view = new WebContentsView({
    webPreferences: {
      session: accountSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // Account switches and customer dialogs must not suspend QR initialization.
      backgroundThrottling: false,
      devTools: !app.isPackaged,
    },
  });
  view.setBackgroundColor("#f7f7f8");
  view.setBounds(browserBounds);
  view.webContents.setWindowOpenHandler(({ url }) => { openExternalSafely(url); return { action: "deny" }; });
  view.webContents.on("will-navigate", (event, targetUrl) => {
    if (isAllowedNavigation(targetUrl)) return;
    event.preventDefault();
    openExternalSafely(targetUrl);
  });
  view.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) emitStatus(account.id, "loading");
  });
  view.webContents.on("did-finish-load", () => {
    view.needsRecovery = false;
    emitStatus(account.id, "ready", view.webContents.getURL());
  });
  view.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (errorCode === -3 || !isMainFrame) return;
    view.needsRecovery = true;
    emitStatus(account.id, "error", describeNavigationFailure(errorCode, errorDescription, validatedUrl));
  });
  view.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    if (level < 3) return;
    log("WARN", `账号 ${account.id} WhatsApp 页面脚本错误：${message}（${sourceId}:${line}）`);
  });
  view.webContents.on("render-process-gone", (_event, details) => {
    view.needsRecovery = true;
    emitStatus(account.id, "error", `WhatsApp 浏览器进程已停止：${details.reason || "未知原因"}`);
  });

  accountViews.set(account.id, view);
  emitStatus(account.id, "loading");
  const previous = proxyConfiguration.get(accountSession) ?? Promise.resolve();
  const configured = previous.catch(() => {}).then(async () => {
    if (view.webContents.isDestroyed()) return;
    try {
      const proxy = account.encryptedProxy
        ? parseAccountProxy(safeStorage.decryptString(Buffer.from(account.encryptedProxy, "base64")))
        : null;
      if (proxy) {
        view.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
        view.webContents.on("login", (event, _details, authInfo, callback) => {
          if (!authInfo.isProxy || authInfo.host.toLowerCase() !== proxy.host
            || authInfo.port !== proxy.port || !proxy.username) return;
          event.preventDefault();
          callback(proxy.username, proxy.password);
        });
      }
      await configureAccountProxy(accountSession, proxy);
      if (!view.webContents.isDestroyed()) {
        configureAccountSession(accountSession, { preconnect: !proxy && !useMockBrowser });
      }
    } catch {
      throw new Error("无法应用浏览器代理，请检查浏览器档案中的代理设置。");
    }
  });
  proxyConfiguration.set(accountSession, configured);
  view.initialLoad = configured.then(async () => {
    if (view.webContents.isDestroyed()) throw new Error("账号浏览器已关闭。");
    await applyFingerprint(view, account)
      .catch((error) => emitStatus(account.id, "error", `浏览器档案应用失败: ${error.message}`));
    await view.webContents.loadURL(useMockBrowser ? `${MOCK_URL}?name=${encodeURIComponent(account.name)}` : WHATSAPP_URL);
  });
  void view.initialLoad.catch((error) => {
    if (accountViews.get(account.id) !== view || view.webContents.isDestroyed()) return;
    view.needsRecovery = true;
    emitStatus(account.id, "error", error.message);
  });
  return view;
}

function detachActiveView() {
  if (!attachedView) return;
  if (attachedView === sendingView) {
    positionSendingView(attachedView, false);
  } else {
    attachedView.setVisible(false);
  }
  attachedView = null;
}

function attachActiveView() {
  if (!mainWindow || !activeAccountId || !browserVisible) return;
  const view = accountViews.get(activeAccountId);
  if (!view) return;
  if (attachedView === view) return;
  if (attachedView) detachActiveView();
  mainWindow.contentView.addChildView(view);
  attachedView = view;
  if (view === sendingView) positionSendingView(view, true);
  else view.setBounds(browserBounds);
  view.setVisible(true);
}

function destroyView(view) {
  if (attachedView === view) detachActiveView();
  try {
    if (mainWindow?.contentView.children.includes(view)) mainWindow.contentView.removeChildView(view);
  } catch {
    // The view may already be detached while the window is closing.
  }
  try {
    if (view.webContents.debugger.isAttached()) view.webContents.debugger.detach();
  } catch {
    // Ignore debugger teardown after renderer failure.
  }
  if (!view.webContents.isDestroyed()) view.webContents.close();
}

function positionSendingView(view, visible) {
  if (visible) {
    view.setBounds(browserBounds);
    return;
  }
  const previous = view.getBounds();
  const { width, height } = previous.width && previous.height ? previous : browserBounds;
  // Moving offscreen preserves the viewport while the account page is hidden.
  view.setBounds({ width, height, x: -width - 1, y: previous.y });
}

async function withBackgroundSender(view, send) {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("发送窗口已关闭。");
  const { webContents } = view;
  sendingView = view;
  try {
    if (!mainWindow.contentView.children.includes(view)) mainWindow.contentView.addChildView(view);
    positionSendingView(view, attachedView === view);
    view.setVisible(true);
    if (!webContents.debugger.isAttached()) webContents.debugger.attach("1.3");
    await webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    return await send();
  } finally {
    if (!webContents.isDestroyed() && webContents.debugger.isAttached()) {
      await webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
    }
    sendingView = null;
    if (!webContents.isDestroyed()) {
      if (attachedView === view) view.setBounds(browserBounds);
      else view.setVisible(false);
    }
  }
}

function pruneUnusedAttachments() {
  const state = campaignService.state();
  const keep = new Set([
    ...state.templates.flatMap((template) => template.attachmentIds || []),
    ...state.jobs.flatMap((job) => (job.attachments || [])
      .map((attachment) => typeof attachment === "string" ? attachment : attachment?.id).filter(Boolean)),
  ]);
  const removed = attachmentStore.prune(keep);
  if (removed) log("INFO", `已清理 ${removed} 项未引用附件`);
  return removed;
}

function registerIpcHandlers() {
  handle("settings:get", () => readSettings());
  handle("settings:set", (_event, patch) => {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("设置内容无效。");
    const next = { ...readSettings(), ...patch };
    writeSettings(next);
    return next;
  });
  handle("campaigns:state", () => campaignService.state());
  handle("campaigns:save-template", (_event, input) => campaignService.store.saveTemplate({...input,attachments:attachmentStore.resolveMany(input.attachmentIds)}));
  handle("campaigns:attachments", (_event, ids) => attachmentStore.resolveMany(ids));
  handle("campaigns:add-attachments", async (_event, kind) => {
    if(!['image','file'].includes(kind))throw new Error('附件类型无效。');
    const fixture=useMockBrowser && process.env.ARTWAY_ATTACHMENT_FILE;
    const selection=fixture ? {canceled:false,filePaths:[fixture]} : await dialog.showOpenDialog(mainWindow,{title:kind==='image'?'添加图片':'添加附件',properties:['openFile','multiSelections'],filters:kind==='image'?[{name:'图片',extensions:['png','jpg','jpeg','webp','gif']}]:[{name:'文件',extensions:['*']}]});
    if(selection.canceled)return [];
    if(selection.filePaths.length>10)throw new Error('每次最多添加10个文件。');
    return selection.filePaths.map(file=>attachmentStore.importFile(file,kind));
  });
  handle("campaigns:remove-template", (_event, id) => {
    campaignService.store.removeTemplate(id);
    pruneUnusedAttachments();
    return campaignService.state();
  });
  handle("campaigns:start", (_event, input) => campaignService.start({...input,attachments:attachmentStore.resolveMany(input.attachmentIds).map(({previewUrl,...attachment})=>attachment)}));
  handle("campaigns:control", (_event, id, action) => campaignService.control(id, action));
  handle("accounts:list", () => accountStore.list().map(accountForRenderer));

  handle("customers:update", (_event, id, draft) => customerStore.update(id, draft));
  handle("customers:record-contact", (_event, id) => customerStore.recordContact(id));
  handle("customers:remove", (_event, id) => customerStore.remove(id));
  handle("customers:open-chat", async (_event, id, accountId) => {
    if (campaignService.isBusy(accountId)) throw new Error("该账号正在群发，请先暂停或停止任务。");
    const customer = customerStore.list().find((item) => item.id === id);
    if (!customer || !/^[1-9]\d{6,14}$/.test(customer.phone || "")) throw new Error("请先保存有效的 WhatsApp 号码。");
    const account = accountStore.get(accountId);
    detachActiveView();
    activeAccountId = accountId;
    const view = getOrCreateAccountView(account);
    view.setBounds(browserBounds);
    if (!useMockBrowser) {
      await view.initialLoad;
      await view.webContents.loadURL(`https://web.whatsapp.com/send?phone=${customer.phone}`);
    }
    attachActiveView();
    return { ok: true };
  });

  handle("customers:list", () => customerStore.list());
  handle("customers:list-groups", () => customerStore.listGroups());
  handle("customers:change-group", (_event, action) => customerStore.changeGroup(action));

  handle("customers:download-template", async () => {
    if (!mainWindow) throw new Error("应用窗口不可用。");
    const result = process.env.ARTWAY_TEMPLATE_SAVE_PATH
      ? { canceled: false, filePath: process.env.ARTWAY_TEMPLATE_SAVE_PATH }
      : await dialog.showSaveDialog(mainWindow, {
        title: "下载客户导入模板",
        defaultPath: path.join(app.getPath("downloads"), "客户导入模板.xlsx"),
        filters: [{ name: "Excel 模板", extensions: ["xlsx"] }],
      });
    if (result.canceled || !result.filePath) return { cancelled: true };
    const source = path.join(__dirname, "assets", "customer-template.xlsx");
    if (path.resolve(source).toLowerCase() === path.resolve(result.filePath).toLowerCase()) throw new Error("请选择其他保存位置。");
    await fs.copyFile(source, result.filePath);
    return { cancelled: false, filePath: result.filePath };
  });

  handle("customers:export", async () => {
    if (!mainWindow) throw new Error("应用窗口不可用。");
    const result = process.env.ARTWAY_EXPORT_SAVE_PATH
      ? { canceled: false, filePath: process.env.ARTWAY_EXPORT_SAVE_PATH }
      : await dialog.showSaveDialog(mainWindow, {
        title: "导出客户资料",
        defaultPath: path.join(app.getPath("downloads"), `客户导出-${new Date().toISOString().slice(0, 10)}.xlsx`),
        filters: [{ name: "Excel 工作簿", extensions: ["xlsx"] }],
      });
    if (result.canceled || !result.filePath) return { cancelled: true };
    const statusText = { new: "未联系", contacted: "已联系", replied: "已回复", won: "已成交", archived: "已归档" };
    const rows = customerStore.list();
    const headers = ["客户名称", "国家", "WhatsApp 号码", "邮箱 / 联系人", "状态", "分组",
      "联系次数", "最近联系", "备注", "创建时间"];
    const body = rows.map((customer) => [
      customer.name || "", customer.country || "", customer.phone ? `+${customer.phone}` : "",
      customer.contact || "", statusText[customer.status] || customer.status || "",
      (customer.models || []).join(", "), customer.contactHistory?.length || 0,
      customer.contactHistory?.length ? customer.contactHistory[customer.contactHistory.length - 1].date : "",
      customer.notes || "", customer.createdAt || "",
    ]);
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...body]);
    sheet["!cols"] = [{ wch: 28 }, { wch: 14 }, { wch: 18 }, { wch: 28 }, { wch: 12 },
      { wch: 24 }, { wch: 10 }, { wch: 14 }, { wch: 40 }, { wch: 22 }];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "客户名单");
    await fs.writeFile(result.filePath, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    log("INFO", `导出客户 ${rows.length} 条 → ${result.filePath}`);
    return { cancelled: false, filePath: result.filePath, count: rows.length };
  });

  handle("customers:select-excel", async () => {
    if (!mainWindow) throw new Error("应用窗口不可用。");
    const fixturePath = process.env.ARTWAY_CUSTOMER_EXCEL;
    const selection = fixturePath
      ? { canceled: false, filePaths: [fixturePath] }
      : await dialog.showOpenDialog(mainWindow, {
        title: "上传客户模板",
        properties: ["openFile"],
        filters: [
          { name: "客户模板", extensions: ["xlsx"] },
        ],
      });
    if (selection.canceled || selection.filePaths.length === 0) return { cancelled: true };

    pendingCustomerImports.clear();
    const filePath = selection.filePaths[0];
    const preview = readCustomerWorkbook(filePath);
    const token = randomUUID();
    pendingCustomerImports.set(token, { ...preview, filePath });
    return {
      cancelled: false,
      token,
      fileName: path.basename(filePath),
      sheetName: preview.sheetName,
      candidateCount: preview.customers.length,
      invalidRows: preview.invalidRows,
      customers: preview.customers.slice(0, 6),
    };
  });

  handle("customers:import", async (_event, token, group, limit) => {
    if (!customerStore.listGroups().includes(group)) throw new Error("请选择一个现有分组。");
    if (typeof token !== "string") throw new Error("客户导入请求无效。");
    const preview = pendingCustomerImports.get(token);
    if (!preview) throw new Error("导入预览已失效，请重新选择 Excel 文件。");
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > preview.customers.length)) {
      throw new Error("本次导入数量必须为 1 到表格记录总数之间的整数。");
    }
    pendingCustomerImports.delete(token);
    const before = customerStore.list();
    const matches = (customer, phone) => customer.phone === phone || customer.importPhones?.includes(phone);
    const seen = new Set();
    const deferredPhones = new Set();
    let accepted = 0;
    let deferredCount = 0;
    const rows = preview.customers.map((customer, index) => {
      const { phone } = customer;
      const existing = before.find(item => matches(item, phone));
      const deleted = customerStore.deletedCustomers.some(item => matches(item, phone));
      const duplicate = seen.has(phone);
      seen.add(phone);
      const eligible = !deleted && !duplicate && !existing?.models?.includes(group);
      const deferred = eligible && limit !== undefined && accepted >= limit;
      if (deferred) { deferredCount++; deferredPhones.add(phone); }
      else if (eligible) accepted++;
      return { customer, row: preview.rowNumbers[index], existing, deleted, duplicate, deferred, eligible };
    });
    const report = customerStore.createMany(rows.filter(row => !deferredPhones.has(row.customer.phone)).map(({ customer }) => ({ ...customer, models: [group] })));
    const result = { ...report, deferredCount, invalidRows: preview.invalidRows };
    const last = rows.findLast(row => row.eligible && !row.deferred);
    if (!last) return result;

    const temporaryPath = preview.filePath + "." + token + ".tmp";
    try {
      const { markImportRow } = require("./lib/import-marker.cjs");
      const current = await fs.readFile(preview.filePath);
      if (!current.equals(preview.sourceBytes)) throw new Error("原表在预览后已修改。");
      const marked = markImportRow(current, last.row);
      await fs.writeFile(temporaryPath, marked, { flag: "wx" });
      if (!(await fs.readFile(preview.filePath)).equals(current)) throw new Error("原表在写入前已修改。");
      await fs.rename(temporaryPath, preview.filePath);
      return { ...result, markedRow: last.row };
    } catch (error) {
      return { ...result, markError: error.message };
    } finally {
      await fs.unlink(temporaryPath).catch(() => {});
    }
  });

  handle("accounts:create", (_event, input) => {
    if (!input || typeof input !== "object") throw new Error("账号资料无效。");
    return accountStore.create({
      name: input.name,
      region: input.region,
      fingerprintContext: {
        systemLocale: app.getLocale(),
        systemTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        chromeVersion: process.versions.chrome,
      },
    });
  });

  handle("accounts:rename", (_event, input) => {
    if (!input || typeof input.id !== "string") throw new Error("账号资料无效。");
    return accountForRenderer(accountStore.rename(input.id, input.name));
  });

  handle("accounts:set-proxy", (_event, id, address) => {
    if (typeof id !== "string" || typeof address !== "string") throw new Error("代理设置无效。");
    if (campaignService.isBusy(id)) throw new Error("该账号正在群发，请先暂停任务。");
    const value = address.trim();
    if (value) {
      parseAccountProxy(value);
      if (!safeStorage.isEncryptionAvailable()) throw new Error("系统加密不可用，无法保存代理设置。");
    }
    const account = accountStore.setProxy(id, value ? safeStorage.encryptString(value).toString("base64") : null);
    const view = accountViews.get(id);
    if (view) {
      destroyView(view);
      accountViews.delete(id);
    }
    if (activeAccountId === id || view) {
      getOrCreateAccountView(account);
      attachActiveView();
    }
    return accountForRenderer(account);
  });

  handle("accounts:remove", async (_event, id) => {
    if (campaignService.isBusy(id) || (campaignService.job?.accountId === id && campaignService.job.status === 'paused')) throw new Error("请先停止该账号的群发任务再删除账号。");
    if (typeof id !== "string") throw new Error("账号编号无效。");
    if (activeAccountId === id) detachActiveView();
    const view = accountViews.get(id);
    if (view) {
      destroyView(view);
      accountViews.delete(id);
    }
    const accountSession = session.fromPartition(partitionName(id));
    await accountSession.clearStorageData();
    await accountSession.clearCache();
    accountStore.remove(id);
    if (activeAccountId === id) activeAccountId = null;
    return { ok: true };
  });

  handle("accounts:activate", (_event, id) => {
    if (typeof id !== "string") throw new Error("账号编号无效。");
    const account = accountStore.get(id);
    if (activeAccountId !== id) detachActiveView();
    activeAccountId = id;
    const view = campaignService.isBusy(id) ? accountViews.get(id) : getOrCreateAccountView(account);
    if (view && view !== sendingView) view.setBounds(browserBounds);
    attachActiveView();
    return accountForRenderer(accountStore.touch(id));
  });

  handle("browser:reload", () => {
    if (campaignService.isBusy(activeAccountId)) throw new Error("该账号正在群发，请先暂停任务。");
    if (!activeAccountId) throw new Error("请先选择一个账号。");
    const view = accountViews.get(activeAccountId);
    if (!view) throw new Error("账号浏览器尚未打开。");
    const account = accountStore.get(activeAccountId);
    if (view.needsRecovery || view.webContents.isDestroyed() || account.encryptedProxy) {
      view.needsRecovery = true;
      const replacement = getOrCreateAccountView(account);
      replacement.setBounds(browserBounds);
      attachActiveView();
    } else view.webContents.reload();
    return { ok: true };
  });

  handle("browser:set-bounds", (_event, bounds) => {
    if (!bounds || typeof bounds !== "object") throw new Error("浏览器区域无效。");
    const nextBounds = {
      x: Math.max(0, Math.round(Number(bounds.x) || 0)),
      y: Math.max(0, Math.round(Number(bounds.y) || 0)),
      width: Math.max(0, Math.round(Number(bounds.width) || 0)),
      height: Math.max(0, Math.round(Number(bounds.height) || 0)),
    };
    // A hidden renderer host reports zero bounds when changing pages.
    if (!nextBounds.width || !nextBounds.height) return { ok: true };
    browserBounds = nextBounds;
    if (activeAccountId) {
      const view = accountViews.get(activeAccountId);
      if (view && (view !== sendingView || attachedView === view)) view.setBounds(browserBounds);
    }
    return { ok: true };
  });

  handle("browser:set-visible", (_event, visible) => {
    browserVisible = Boolean(visible);
    if (browserVisible) attachActiveView();
    else detachActiveView();
    return { ok: true };
  });
}

app.on("before-quit", () => {
  isQuitting = true;
});
app.on('will-quit', () => {
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
});

app.whenReady().then(() => {
  if (!ownsInstance) return;
  accountStore = new AccountStore(path.join(app.getPath("userData"), "accounts.json"), buildFingerprint);
  customerStore = new CustomerStore(path.join(app.getPath("userData"), "customers.json"));
  attachmentStore = new AttachmentStore(path.join(app.getPath('userData'),'message-attachments'));
  campaignService = new CampaignService({
    store: new CampaignStore(path.join(app.getPath("userData"), "campaigns.json")),
    customers: customerStore,
    getAccount: id => accountStore.get(id),
    send: async (accountId, row, onDispatch, saveProgress) => {
      const view = getOrCreateAccountView(accountStore.get(accountId));
      await view.initialLoad;
      const options = useMockBrowser ? { mockUrl: `file://${path.join(__dirname, 'mock-send.html').replace(/\\/g, '/')}`, readyTimeout: 2500, ackTimeout: 1200 } : {};
      return withBackgroundSender(view, () =>
        sendWhatsAppMessage(view.webContents, row, onDispatch, { ...options, saveProgress }));
    },
    ...(useMockBrowser ? {delay: async () => {}} : {}),
    publish: job => {
      setImmediate(attachActiveView);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('campaigns:update', job);
    },
  });
  registerIpcHandlers();
  createTray();
  createMainWindow();
  log("INFO", "应用已启动", `版本 ${app.getVersion()}`);
  pruneUnusedAttachments();

  // Resume previously opened sessions even when their account tabs are in the background.
  for (const account of accountStore.list()) {
    if (account.lastOpenedAt) getOrCreateAccountView(account);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    showMainWindow();
  });
});

module.exports = { getTray: () => tray, getTrayMenu: () => trayMenu };

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
