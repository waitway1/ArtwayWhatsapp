// 启动器：清除宿主环境可能残留的 ELECTRON_RUN_AS_NODE，保证以 GUI 模式运行。
const { spawn } = require("node:child_process");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(require("electron"), [".", ...process.argv.slice(2)], {
  cwd: __dirname,
  env,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
