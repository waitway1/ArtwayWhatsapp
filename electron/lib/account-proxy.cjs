function parseAccountProxy(value) {
  let url;
  try {
    if (typeof value !== "string" || !/^(https?|socks5):\/\//i.test(value)) throw new Error();
    url = new URL(value);
    if (!url.hostname || (url.pathname && url.pathname !== "/") || url.search || url.hash) throw new Error();
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (url.protocol === "socks5:" && (!url.port || username || password)) throw new Error();
    return {
      rules: `${url.protocol}//${url.host}`,
      host: url.hostname.toLowerCase(),
      port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
      username,
      password,
    };
  } catch {
    throw new Error("请输入 HTTP、HTTPS 或无认证 SOCKS5 代理地址。SOCKS5 需填写端口。");
  }
}

async function configureAccountProxy(accountSession, proxy) {
  await accountSession.setProxy(proxy
    ? { mode: "fixed_servers", proxyRules: proxy.rules, proxyBypassRules: "<-loopback>" }
    : { mode: "system" });
  await accountSession.closeAllConnections();
  await accountSession.clearAuthCache();
}

module.exports = { parseAccountProxy, configureAccountProxy };
