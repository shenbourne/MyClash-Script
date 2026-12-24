import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const scriptSource = readFileSync(new URL('../Script/ConcordTailscale.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(`${scriptSource}\nthis.__main = main;`, context);
const main = context.__main;

test('removes Tailscale proxies and all TAILSCALE references without emitting mesh.tailscale', async () => {
  const input = {
    proxies: [
      { name: 'Tailscale', type: 'tailscale', hostname: 'ts-node', password: 'secret' },
      { name: 'JP-01', type: 'socks5', server: '127.0.0.1', port: 1080, password: 'secret' },
      { name: 'DIRECT-VIA', type: 'socks5', server: '10.0.0.1', port: 1080, 'dialer-proxy': 'Tailscale' },
    ],
    'proxy-groups': [
      { name: '手动选择', type: 'select', proxies: ['Tailscale', 'TAILSCALE', 'JP-01', 'JP-01', 'DIRECT'] },
      { name: '仅Tailscale', type: 'select', proxies: ['Tailscale', 'Tailscale'] },
      { name: '仅自定义Tailscale', type: 'select', proxies: [] },
    ],
    rules: [
      'IP-CIDR,100.64.0.0/10,Tailscale,no-resolve',
      'DOMAIN-SUFFIX,ts.net,TAILSCALE',
      'MATCH,手动选择',
    ],
    mesh: {
      tailscale: { enable: true, password: 'secret' },
      easytier: { keep: true },
    },
    dns: {
      nameserver: ['https://1.1.1.1/dns-query', 'ts://100.100.100.100', 'tailscale://x'],
      fallback: ['tailscale://fallback'],
      'nameserver-policy': {
        '+.ts.net': 'ts://100.100.100.100',
        '+.example.com': ['https://dns.alidns.com/dns-query', 'ts://100.100.100.100'],
        '+.plain.example': 'tailscale://x',
      },
    },
  };

  const first = await main(structuredClone(input));
  assert.equal(first.proxies.some((p) => String(p.type).toLowerCase() === 'tailscale' || p.name === 'Tailscale'), false);
  assert.deepEqual(first.proxies.find((p) => p.name === 'DIRECT-VIA'), {
    name: 'DIRECT-VIA',
    type: 'socks5',
    server: '10.0.0.1',
    port: 1080,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(first.mesh)), { easytier: { keep: true } }, 'keeps other mesh keys');
  assert.deepEqual(JSON.parse(JSON.stringify(first['proxy-groups'])), [
    { name: '手动选择', type: 'select', proxies: ['JP-01', 'DIRECT'] },
    { name: '仅Tailscale', type: 'select', proxies: ['DIRECT'] },
    { name: '仅自定义Tailscale', type: 'select', proxies: ['DIRECT'] },
  ]);
  assert.deepEqual(first.rules, ['MATCH,手动选择']);
  assert.deepEqual(JSON.parse(JSON.stringify(first.dns)), {
    nameserver: ['https://1.1.1.1/dns-query'],
    fallback: [],
    'nameserver-policy': {
      '+.example.com': ['https://dns.alidns.com/dns-query'],
    },
  });

  const second = await main(structuredClone(first));
  assert.deepEqual(JSON.parse(JSON.stringify(second)), JSON.parse(JSON.stringify(first)), 'idempotent');
});

test('keeps unrelated mesh settings and non-Tailscale configuration intact', async () => {
  const input = {
    proxies: [{ name: 'HK-01', type: 'ss', server: '1.2.3.4', port: 443, cipher: 'aes-128-gcm', password: 'x' }],
    'proxy-groups': [{ name: '手动选择', type: 'select', proxies: ['HK-01', 'DIRECT'] }],
    rules: ['DOMAIN,tailscale.com,DIRECT', 'MATCH,手动选择'],
    mesh: { other: { enabled: false } },
  };
  const output = await main(structuredClone(input));
  assert.deepEqual(JSON.parse(JSON.stringify(output)), input);
});

test('tolerates missing arrays and non-object config values', async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(await main({}))), { proxies: [] });
  assert.equal(await main(null), null);
  const onlyTailscaleMesh = await main({ mesh: { tailscale: { enable: true } } });
  assert.equal('mesh' in onlyTailscaleMesh, false, 'removes mesh when tailscale was the only key');
});
