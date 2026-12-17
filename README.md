# ArtwayWhatsapp

面向 Windows 的 WhatsApp 多账号与客户消息管理桌面软件。可在一个窗口中切换独立登录会话、管理 Excel 客户名单，并使用模板准备和跟踪消息任务。

[下载 v1.0.1 Windows x64 安装包](https://github.com/waitway1/ArtwayWhatsapp/releases/download/v1.0.1/ArtwayWhatsapp-Setup-1.0.1.exe) · [查看版本说明](https://github.com/waitway1/ArtwayWhatsapp/releases/tag/v1.0.1)

## v1.0.0 界面与工作流程

以下截图来自 v1.0.0 实际运行界面，使用演示数据。

### 客户管理

客户页采用分组标签、统计区和列表／详情布局。支持按车型分组、搜索客户、编辑资料和记录联系，也可下载 Excel 模板、导入或导出客户。

![客户管理页，展示客户统计、车型分组、客户列表和详情区](docs/screenshots/v1.0.0/customer-list.png)

### 模板群发

集中选择发送账号和客户，编辑可复用模板，添加图片或文件，并在发送前预览内容。右侧可查看任务结果，支持测试号码和任务暂停、继续或停止。只有确认发送成功后才增加联系次数。

![模板群发工作区，展示客户选择、模板编辑、消息预览和任务结果](docs/screenshots/v1.0.0/message-workspace.png)

### 多账号工作区

v1.0.0 更新了应用图标和白底网格布局，账号侧栏支持折叠。各账号分别保存 Cookie、缓存和站点存储。客户资料和登录数据保存在本机，关闭窗口后可从系统托盘恢复。

![账号工作区，展示新版标识、账号侧栏和首次添加账号入口](docs/screenshots/v1.0.0/account-workspace.png)

## 安装

下载并运行 Windows x64 安装包。首次打开后选择「添加账号」，按 WhatsApp Web 提示完成登录。

## 开发

```powershell
npm ci
npm start
npm run dev
```

`npm start` 构建并启动 Electron，`npm run dev` 使用 Vite 热更新。

## 构建与验证

```powershell
npm test
npm run build
npm run pack:win
npm run test:packaged
```
