// For Concord-based hosts that own mesh.tailscale from their app settings (such as FlClash).
// Removes type: tailscale proxies and every Tailscale/TAILSCALE group and rule reference so
// disabling the host's Tailscale toggle cannot leave dangling TAILSCALE references.
async function main(config) {
  if (!config || typeof config !== 'object') return config;

  const blockedNames = new Set(['Tailscale', 'TAILSCALE']);
  const isTailscaleProxy = (proxy) =>
    Boolean(proxy && typeof proxy === 'object' && String(proxy.type || '').toLowerCase() === 'tailscale');

  const proxies = Array.isArray(config.proxies) ? config.proxies : [];
  for (const proxy of proxies) {
    if (isTailscaleProxy(proxy) && proxy.name) blockedNames.add(String(proxy.name));
  }

  config.proxies = proxies.filter(
    (proxy) => !(isTailscaleProxy(proxy) || (proxy && typeof proxy === 'object' && blockedNames.has(proxy.name))),
  );
  for (const proxy of config.proxies) {
    if (!proxy || typeof proxy !== 'object') continue;
    if (proxy['dialer-proxy'] && blockedNames.has(String(proxy['dialer-proxy']))) {
      delete proxy['dialer-proxy'];
    }
  }

  if (Array.isArray(config['proxy-groups'])) {
    for (const group of config['proxy-groups']) {
      if (!group || typeof group !== 'object') continue;
      if (Array.isArray(group.proxies)) {
        group.proxies = [...new Set(group.proxies.filter((name) => !blockedNames.has(String(name))))];
        if (group.proxies.length === 0) group.proxies = ['DIRECT'];
      }
      if (group['dialer-proxy'] && blockedNames.has(String(group['dialer-proxy']))) {
        delete group['dialer-proxy'];
      }
    }
  }

  if (Array.isArray(config.rules)) {
    config.rules = config.rules.filter((rule) => {
      if (typeof rule !== 'string') return true;
      const parts = rule.split(',').map((part) => part.trim());
      const policy = parts[0].toUpperCase() === 'MATCH' ? parts[1] : parts[2];
      return !blockedNames.has(String(policy));
    });
  }

  if (config.mesh && typeof config.mesh === 'object') {
    delete config.mesh.tailscale;
    if (Object.keys(config.mesh).length === 0) delete config.mesh;
  }

  const dns = config.dns;
  if (dns && typeof dns === 'object') {
    const isTsDns = (value) => /^ts:\/\/|^tailscale:\/\//i.test(String(value));
    for (const key of [
      'nameserver',
      'fallback',
      'default-nameserver',
      'proxy-server-nameserver',
      'direct-nameserver',
    ]) {
      if (Array.isArray(dns[key])) dns[key] = dns[key].filter((value) => !isTsDns(value));
    }
    if (dns['nameserver-policy'] && typeof dns['nameserver-policy'] === 'object') {
      for (const [domain, value] of Object.entries(dns['nameserver-policy'])) {
        if (typeof value === 'string' && isTsDns(value)) {
          delete dns['nameserver-policy'][domain];
        } else if (Array.isArray(value)) {
          dns['nameserver-policy'][domain] = value.filter((item) => !isTsDns(item));
        }
      }
    }
  }

  return config;
}
