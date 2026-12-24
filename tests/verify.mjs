import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, Script } from 'node:vm';

const regions = ['香港', '日本', '美国', '新加坡', '台湾'];
const specialRegions = ['低倍率节点', '高倍率节点', '家宽节点', '高速节点', '其他节点'];
const homeSuffix = '-家宽节点';
const fastSuffix = '-高速节点';
const autoSuffix = '-自动选择';
const defaults = {
  极简国内外分流模式: false,
  隐藏地区手动选择组: false,
  生成家宽节点组: true,
  生成高速节点组: true,
  生成家宽S02中继节点: true,
  生成地区自动选择组: true,
  生成高低倍率组: true,
  自动选择: true,
  手动选择: true,
  过滤低倍率节点: false,
  过滤高倍率节点: false,
  过滤非地区节点: true,
};
const matrixOptions = [
  '极简国内外分流模式',
  '隐藏地区手动选择组',
  '生成家宽节点组',
  '生成高速节点组',
  '生成地区自动选择组',
  '生成高低倍率组',
  '自动选择',
];

function entry(id, name, regionNames = [], attributes = {}) {
  return { id, name, regions: regionNames, home: false, fast: false, ...attributes };
}

function mixedFixture() {
  return {
    name: '多地区、零宽、倍率、重复名与自定义节点',
    entries: [
      entry('hk-home', '香港 住宅 A', ['香港'], { home: true }),
      entry('hk-isp', 'HK ISP B', ['香港'], { home: true }),
      entry('hk-normal', 'HKG 普通 A', ['香港']),
      entry('hk-invisible', 'H\u200bK I\u200bSP 零宽', ['香港'], { home: true }),
      entry('hk-fast', '香港 高速 A', ['香港'], { fast: true }),
      entry('hk-game', 'HK 游戏 B', ['香港'], { fast: true }),
      entry('hk-overlap', '香港 家宽 高速 游戏', ['香港'], { home: true, fast: true }),
      entry('hk-fast-invisible', '香\u200b港 高\u200b速', ['香港'], { fast: true }),
      entry('jp-res', 'JP RES A', ['日本'], { home: true }),
      entry('jp-residential', 'Japan residential B', ['日本'], { home: true }),
      entry('jp-invisible', '日\u200b本 原生\u2060IP C', ['日本'], { home: true }),
      entry('jp-fast', '日本 高速 01', ['日本'], { fast: true }),
      entry('jp-game', 'JP 游戏 02', ['日本'], { fast: true }),
      entry('jp-normal', '日本 普通 A', ['日本']),
      entry('us-native', 'US 原生 IP A', ['美国'], { home: true }),
      entry('us-home', '美国 家宽 B', ['美国'], { home: true }),
      entry('us-game', 'US 游戏 A', ['美国'], { fast: true }),
      entry('us-normal', 'USA 普通 A', ['美国'], { dialer: '香港 住宅 A' }),
      entry('us-substring', 'US FOREST CRISP', ['美国']),
      entry('sg-normal', 'SG 普通 A', ['新加坡']),
      entry('tw-home', '台湾 家庭宽带 A', ['台湾'], { home: true }),
      entry('tw-normal', 'TWN 普通 A', ['台湾'], { dialer: '不存在的中转' }),
      entry('shared-home', 'HK JP 住宅 联合', ['香港', '日本'], { home: true }),
      entry('low-home', 'HK 住宅 0.5x', ['香港'], { home: true, rate: 'low' }),
      entry('high-home', 'US ISP 3x', ['美国'], { home: true, rate: 'high' }),
      entry('invisible-high', '美\u200b国 住\u200b宅 3\u200bx', ['美国'], {
        home: true,
        rate: 'high',
      }),
      entry('other-home', '德国 residential A', [], { home: true }),
      entry('other-fast', '德国 高速 A', [], { fast: true }),
      entry('other-normal', '法国 普通 A'),
      entry('other-low', '德国 低倍 RES', [], { home: true, rate: 'low' }),
      entry('other-high', '英国 ISP 5倍', [], { home: true, rate: 'high' }),
      entry('info', '流量剩余 100G', [], { info: true }),
      entry('duplicate-first', 'HK 住宅 重复', ['香港'], { home: true }),
      entry('duplicate-second', 'HK 住宅 重复', ['香港'], { home: true, duplicate: true }),
      entry('duplicate-normalized', '🇭🇰 HK 住宅 重复', ['香港'], {
        home: true,
        duplicate: true,
      }),
      entry('builtin-direct', 'HK 住宅 内置直连', ['香港'], { type: 'direct' }),
      entry('builtin-reject', 'US ISP 内置拒绝', ['美国'], { type: 'reject' }),
      entry('builtin-rematch', 'JP RES 内置重匹配', ['日本'], { type: 'rematch' }),
    ],
    custom: [
      entry('custom-collision', '香港 住宅 A', ['香港'], { home: true }),
      entry('custom-collision-again', '香港 住宅 A', ['香港'], { home: true }),
      entry('custom-tw', 'TW RES 自定义', ['台湾'], { home: true }),
      entry('custom-jp-fast', '日本 高速 自定义', ['日本'], { fast: true }),
      entry('custom-high', 'US ISP 9x 自定义', ['美国'], { home: true, rate: 'high' }),
      entry('custom-fast-hk', 'HK 游戏 自定义', ['香港'], { fast: true }),
      entry('custom-other', '挪威 residential 自定义', [], { home: true }),
    ],
  };
}

function proxyOf(node) {
  return {
    name: node.name,
    type: node.type ?? 'ss',
    server: `node-${node.id}.example.test`,
    port: 443,
    cipher: 'aes-128-gcm',
    password: node.id,
    udp: true,
    ...(node.dialer ? { 'dialer-proxy': node.dialer } : {}),
  };
}

function configOf(fixture, preserveDns = false) {
  return {
    proxies: fixture.entries.map(proxyOf),
    dns: {
      listen: '0.0.0.0:1053',
      nameserver: ['223.5.5.5', 'https://resolver.private.test/dns-query#直连'],
      'proxy-server-nameserver': preserveDns ? ['tls://bootstrap.private.test'] : [],
      'nameserver-policy': {
        '+.example.test': ['https://policy.private.test/dns-query#默认代理'],
        'unrelated.invalid': '1.1.1.1',
      },
      'proxy-server-nameserver-policy': {
        'node-jp-normal.example.test': 'tls://jp.private.test#DIRECT',
      },
      'fake-ip-filter': ['+.example.test', 'unrelated.invalid'],
    },
    hosts: {
      'node-hk-home.example.test': 'hk-alias.example.test',
      'hk-alias.example.test': '192.0.2.10',
      'node-custom-tw.example.test': '192.0.2.20',
    },
    rules: ['MATCH,DIRECT'],
    'proxy-groups': [{ name: '输入中的旧分组', type: 'select', proxies: ['DIRECT'] }],
    'rule-providers': { old: { type: 'file', path: './old.yaml' } },
    'mixed-port': 12345,
    profile: { 'store-selected': false },
  };
}

function makeRunner(source, filename) {
  assert.equal(typeof source, 'string', `${filename}: 源码必须是字符串`);
  const program = new Script(source, { filename });
  const invoke = new Script(`
    Object.assign(ruleOptionsEnable, JSON.parse(__optionsJson));
    customizeProxies.splice(0, customizeProxies.length, ...JSON.parse(__customJson));
    const fixtureInput = JSON.parse(__configJson);
    const fixtureOutput = main(fixtureInput);
    JSON.stringify({ output: fixtureOutput, input: fixtureInput });
  `, { filename: `${filename}:fixture` });

  return {
    run(fixture, options, preserveDns = false) {
      const context = createContext({
        __optionsJson: JSON.stringify(options),
        __customJson: JSON.stringify(fixture.custom.map(proxyOf)),
        __configJson: JSON.stringify(configOf(fixture, preserveDns)),
      });
      program.runInContext(context, { timeout: 1000 });
      return JSON.parse(invoke.runInContext(context, { timeout: 1000 }));
    },
    inspect() {
      const context = createContext({});
      program.runInContext(context, { timeout: 1000 });
      return JSON.parse(new Script(`
        JSON.stringify({
          mainSource: main.toString(),
          regionSource: createRegionGroup.toString(),
          options: ruleOptionsEnable,
          selectOptions: selectBaseOption,
          autoOptions: urlTestBaseOption,
          iconBase: iconBaseUrl
        });
      `).runInContext(context, { timeout: 1000 }));
    },
  };
}

function retainedEntries(fixture, options) {
  return [
    ...fixture.entries.filter((node) =>
      !node.type &&
      !node.duplicate &&
      !(options.过滤低倍率节点 && node.rate === 'low') &&
      !(options.过滤高倍率节点 && node.rate === 'high') &&
      !(options.过滤非地区节点 && node.info),
    ),
    ...fixture.custom,
  ];
}

function withoutGroups(output) {
  const { 'proxy-groups': groups, ...fields } = output;
  return fields;
}

export function verifySource(source, upstreamSource) {
  const candidate = makeRunner(source, 'patched-Script.js');
  const upstream = upstreamSource === undefined
    ? null
    : makeRunner(upstreamSource, 'upstream-Script.js');
  const metadata = candidate.inspect();
  const originalMetadata = upstream?.inspect();
  const referenceMetadata = originalMetadata ?? metadata;
  const expectedSelectOptions = referenceMetadata.selectOptions;
  const expectedAutoOptions = referenceMetadata.autoOptions;
  const expectedHomeIcon = `${referenceMetadata.iconBase}Home.svg`;
  const expectedFastIcon = `${referenceMetadata.iconBase}Available.svg`;
  let checks = 0;
  let scenarios = 0;
  const equal = (actual, expected, message) => {
    assert.deepStrictEqual(actual, expected, message);
    checks += 1;
  };
  const truth = (value, message) => {
    assert.ok(value, message);
    checks += 1;
  };

  function verifyCase(fixture, overrides, label, preserveDns = false) {
    scenarios += 1;
    const options = { ...defaults, ...overrides };
    const actual = candidate.run(fixture, options, preserveDns);
    const baseline = upstream?.run(fixture, options, preserveDns);
    const prefix = `${label} / ${fixture.name}`;
    const groups = actual.output['proxy-groups'];
    truth(Array.isArray(groups), `${prefix}: 必须生成策略组数组`);
    const byName = new Map(groups.map((group) => [group.name, group]));
    equal(byName.size, groups.length, `${prefix}: 分组名称不可重复`);
    equal(actual.input, configOf(fixture, preserveDns), `${prefix}: main 不得修改输入配置`);
    const retained = retainedEntries(fixture, options);
    const metadata = new Map(retained.map((node) => [node.id, node]));
    const relayCandidates = actual.output.proxies.filter(
      (proxy) => proxy.type === 'socks5' && proxy.server === '100.110.1.2' && proxy.port === 17890,
    );
    const relayProxy = relayCandidates[0];
    const relayName = relayProxy?.name ?? 'S02-中继';
    const cloneProxies = actual.output.proxies.filter(
      (proxy) =>
        proxy['dialer-proxy'] === relayName && /^.+ \[S02中继(?: \d+)?\]$/u.test(proxy.name),
    );
    const relayProxySet = new Set(relayCandidates);
    const cloneProxySet = new Set(cloneProxies);
    const originalOutputProxies = actual.output.proxies.filter(
      (proxy) => !relayProxySet.has(proxy) && !cloneProxySet.has(proxy),
    );
    const outputNodes = originalOutputProxies.filter((proxy) => proxy.type !== 'direct');
    equal(
      outputNodes.map((proxy) => proxy.password),
      retained.map((node) => node.id),
      `${prefix}: 订阅过滤、去重与自定义节点顺序保持不变`,
    );
    const nodesOf = (predicate) =>
      outputNodes.filter((proxy) => predicate(metadata.get(proxy.password))).map((proxy) => proxy.name);
    const homeOriginalNames = nodesOf((node) => node.home);
    const expectedRelayActive = Boolean(
      options.生成家宽S02中继节点 &&
      options.生成家宽节点组 &&
      !options.极简国内外分流模式 &&
      homeOriginalNames.length > 0,
    );
    equal(
      relayCandidates.length,
      expectedRelayActive ? 1 : 0,
      `${prefix}: S02 中继代理仅在开关开启、非极简、家宽组启用且有家宽节点时生成`,
    );
    let expectedRelayName = 'S02-中继';
    let relayNameIndex = 2;
    const usedRelayNames = new Set(originalOutputProxies.map((proxy) => proxy.name));
    while (usedRelayNames.has(expectedRelayName)) {
      expectedRelayName = `S02-中继 ${relayNameIndex}`;
      relayNameIndex += 1;
    }
    const cloneNameByOriginal = new Map();
    if (expectedRelayActive) {
      equal(relayProxy.name, expectedRelayName, `${prefix}: 家宽 S02 中继代理名称唯一且不覆盖原有代理`);
      equal(
        relayProxy,
        {
          name: expectedRelayName,
          type: 'socks5',
          server: '100.110.1.2',
          port: 17890,
          udp: true,
        },
        `${prefix}: S02 中继仅包含指定 socks5 字段且不写入凭据`,
      );
      const usedCloneNames = new Set([
        ...originalOutputProxies.map((proxy) => proxy.name),
        expectedRelayName,
        ...groups.map((group) => group.name),
      ]);
      for (const originalName of homeOriginalNames) {
        let candidate = `${originalName} [S02中继]`;
        let index = 2;
        while (usedCloneNames.has(candidate)) {
          candidate = `${originalName} [S02中继 ${index}]`;
          index += 1;
        }
        usedCloneNames.add(candidate);
        cloneNameByOriginal.set(originalName, candidate);
      }
      const originalByName = new Map(originalOutputProxies.map((proxy) => [proxy.name, proxy]));
      const expectedClones = homeOriginalNames.map((originalName) => ({
        ...originalByName.get(originalName),
        name: cloneNameByOriginal.get(originalName),
        'dialer-proxy': expectedRelayName,
      }));
      equal(
        cloneProxies,
        expectedClones,
        `${prefix}: 家宽原始节点按顺序生成完整字段克隆，仅改 name 与 dialer-proxy`,
      );
      equal(
        cloneProxies.map((proxy) => proxy.name),
        [...cloneNameByOriginal.values()],
        `${prefix}: 中继克隆顺序与原始家宽节点顺序一致`,
      );
    } else {
      equal(cloneProxies.length, 0, `${prefix}: 不生成任何 S02 中继克隆`);
      equal(relayCandidates.length, 0, `${prefix}: 不产生无用的 S02 代理`);
      equal(
        actual.output.proxies.filter((proxy) => proxy['dialer-proxy']?.startsWith('S02-中继')),
        [],
        `${prefix}: 无可被误用的 S02 中继 dialer-proxy`,
      );
    }
    const cloneNames = [...cloneNameByOriginal.values()];
    const cloneNameSet = new Set(cloneNames);
    const withHomeRelays = (names) =>
      expectedRelayActive ? [...names, ...names.map((name) => cloneNameByOriginal.get(name))] : [...names];
    const subscriptionCount = retained.length - fixture.custom.length;
    const expectedOutputProxies = [
      ...originalOutputProxies.slice(0, subscriptionCount),
      ...(expectedRelayActive ? [relayProxy, ...cloneProxies] : []),
      ...originalOutputProxies.slice(subscriptionCount),
    ];
    equal(
      actual.output.proxies,
      expectedOutputProxies,
      `${prefix}: S02 代理与克隆不覆盖原节点，且位于订阅原节点之后、自定义节点之前`,
    );
    const allowedHomes = [];
    const allowedFasts = [];
    const regionManualNames = new Set();

    for (const region of regions) {
      const names = nodesOf((node) => node.regions.includes(region));
      const homeNames = nodesOf((node) => node.regions.includes(region) && node.home);
      const fastNames = nodesOf((node) => node.regions.includes(region) && node.fast);
      const autoName = `${region}${autoSuffix}`;
      const homeName = `${region}${homeSuffix}`;
      const fastName = `${region}${fastSuffix}`;
      const present = !options.极简国内外分流模式 && names.length > 0;
      const autoPresent = present && options.生成地区自动选择组;
      const homePresent = present && options.生成家宽节点组 && homeNames.length > 0;
      const fastPresent = present && options.生成高速节点组 && fastNames.length > 0;
      equal(byName.has(region), present, `${prefix}: ${region}手动组生成条件`);
      equal(byName.has(autoName), autoPresent, `${prefix}: ${autoName}生成条件`);
      equal(byName.has(homeName), homePresent, `${prefix}: ${homeName}生成条件`);
      equal(byName.has(fastName), fastPresent, `${prefix}: ${fastName}生成条件`);
      if (!present) continue;
      regionManualNames.add(region);
      const manual = byName.get(region);
      equal(
        manual.proxies,
        [
          ...(autoPresent ? [autoName] : []),
          ...(homePresent ? [homeName] : []),
          ...(fastPresent ? [fastName] : []),
          ...names,
        ],
        `${prefix}: ${region}依次包含普通自动、家宽、高速与原节点`,
      );
      equal(manual.type, 'select', `${prefix}: ${region}保持手动 select`);
      equal(manual.hidden, options.隐藏地区手动选择组, `${prefix}: ${region}手动隐藏开关`);
      for (const [key, value] of Object.entries(expectedSelectOptions)) {
        if (!['name', 'icon', 'proxies', 'hidden'].includes(key)) {
          equal(manual[key], value, `${prefix}: ${region}保留 ${key}`);
        }
      }
      if (autoPresent) {
        equal(byName.get(autoName).hidden, true, `${prefix}: ${autoName}隐藏顶层卡片但保留地区内入口`);
        equal(
          byName.get(autoName),
          { ...expectedAutoOptions, name: autoName, proxies: names },
          `${prefix}: ${autoName}原测速配置和完整节点集合不变`,
        );
      }
      if (homePresent) {
        allowedHomes.push(homeName);
        const home = byName.get(homeName);
        equal(
          home.proxies,
          withHomeRelays(homeNames),
          `${prefix}: ${homeName}先列当前地区原始家宽节点，再按相同顺序追加 S02 中继克隆`,
        );
        equal(
          new Set(home.proxies).size,
          home.proxies.length,
          `${prefix}: ${homeName}不重复收录节点`,
        );
        equal(
          home,
          {
            ...expectedAutoOptions,
            name: homeName,
            proxies: withHomeRelays(homeNames),
            icon: expectedHomeIcon,
            hidden: true,
          },
          `${prefix}: ${homeName}继承上游测速配置，隐藏独立卡片但保留选择入口`,
        );
        equal(home['include-all'], undefined, `${prefix}: ${homeName}不能绕过地区交集`);
        equal(home['include-all-proxies'], undefined, `${prefix}: ${homeName}不能包含全部节点`);
      }
      if (fastPresent) {
        allowedFasts.push(fastName);
        const fast = byName.get(fastName);
        equal(
          fast,
          {
            ...expectedAutoOptions,
            name: fastName,
            proxies: fastNames,
            icon: expectedFastIcon,
            hidden: true,
          },
          `${prefix}: ${fastName}仅包含当前地区游戏或高速节点，隐藏独立卡片`,
        );
        equal(new Set(fast.proxies).size, fast.proxies.length, `${prefix}: ${fastName}无重复节点`);
        equal(fast['include-all'], undefined, `${prefix}: ${fastName}不包含全部提供器`);
        equal(fast['include-all-proxies'], undefined, `${prefix}: ${fastName}不绕过交集`);
      }
    }
    const specialNodes = {
      低倍率节点: nodesOf((node) => node.rate === 'low'),
      高倍率节点: nodesOf((node) => node.rate === 'high'),
      家宽节点: nodesOf((node) => node.home),
      高速节点: nodesOf((node) => node.fast),
      其他节点: nodesOf((node) => node.regions.length === 0),
    };
    const globalHome = byName.get('家宽节点');
    if (globalHome) {
      const expectedRegionHomes = regions
        .map((region) => `${region}${homeSuffix}`)
        .filter((name) => allowedHomes.includes(name));
      const expectedHomeProxies = [
        ...(options.生成地区自动选择组 ? ['家宽节点-自动选择'] : []),
        ...expectedRegionHomes,
        ...withHomeRelays(specialNodes.家宽节点),
      ];
      equal(
        globalHome.proxies,
        expectedHomeProxies,
        `${prefix}: 家宽节点必须依次包含自动选择、各地区家宽节点、原始家宽节点、S02 中继克隆`,
      );
      equal(globalHome.hidden, options.隐藏地区手动选择组, `${prefix}: 家宽节点保留原手动隐藏行为`);
      equal(globalHome.type, 'select', `${prefix}: 家宽节点保持手动 select`);
      equal(globalHome.icon, expectedHomeIcon, `${prefix}: 家宽节点保留 Home 图标`);
      for (const [key, value] of Object.entries(expectedSelectOptions)) {
        if (!['name', 'icon', 'proxies', 'hidden'].includes(key)) {
          equal(globalHome[key], value, `${prefix}: 家宽节点保留 ${key}`);
        }
      }
    }
    const globalFast = byName.get('高速节点');
    if (globalFast) {
      equal(
        globalFast.proxies,
        [
          ...(options.生成地区自动选择组 ? ['高速节点-自动选择'] : []),
          ...allowedFasts,
          ...specialNodes.高速节点,
        ],
        `${prefix}: 高速节点依次包含自动选择、地区高速入口、原高速单节点`,
      );
      equal(globalFast.icon, expectedFastIcon, `${prefix}: 高速节点图标`);
      equal(globalFast.hidden, options.隐藏地区手动选择组, `${prefix}: 高速节点遵循手动隐藏开关`);
      if (globalHome) {
        const visibleNames = groups.filter((group) => !group.hidden).map((group) => group.name);
        if (!options.隐藏地区手动选择组) {
          equal(
            visibleNames.indexOf('高速节点'),
            visibleNames.indexOf('家宽节点') + 1,
            `${prefix}: 高速独立卡片紧跟家宽独立卡片`,
          );
        }
      }
    }

    for (const special of specialRegions) {
      const names = specialNodes[special];
      const enabled = special === '家宽节点'
        ? options.生成家宽节点组
        : special === '高速节点'
          ? options.生成高速节点组
          : special === '其他节点' || options.生成高低倍率组;
      const present = !options.极简国内外分流模式 && enabled && names.length > 0;
      const autoName = `${special}${autoSuffix}`;
      const autoPresent = present && options.生成地区自动选择组;
      equal(byName.has(special), present, `${prefix}: ${special}保持原生成条件`);
      equal(byName.has(autoName), autoPresent, `${prefix}: ${autoName}保持原生成条件`);
      equal(byName.has(`${special}${homeSuffix}`), false, `${prefix}: ${special}不派生家宽组`);
      equal(byName.has(`${special}${fastSuffix}`), false, `${prefix}: ${special}不派生高速组`);
      if (!present) continue;
      equal(
        byName.get(special).proxies,
        [
          ...(autoPresent ? [autoName] : []),
          ...(special === '家宽节点' ? allowedHomes : []),
          ...(special === '高速节点' ? allowedFasts : []),
          ...(special === '家宽节点' ? withHomeRelays(names) : names),
        ],
        `${prefix}: ${special}自动选择前移，地区分组入口随后，原节点顺序保留，家宽克隆追加在原始单节点之后`,
      );
      equal(
        byName.get(special).hidden,
        options.隐藏地区手动选择组,
        `${prefix}: ${special}保留原手动隐藏行为`,
      );
      if (autoPresent) {
        equal(
          byName.get(autoName),
          {
            ...expectedAutoOptions,
            name: autoName,
            proxies: special === '家宽节点' ? withHomeRelays(names) : names,
          },
          `${prefix}: ${special}保留原自动组策略`,
        );
      }
    }

    equal(
      groups.filter((group) => group.name.endsWith(homeSuffix)).map((group) => group.name).sort(),
      [...allowedHomes].sort(),
      `${prefix}: 只为真实地区生成非空家宽组`,
    );
    const homeSet = new Set(allowedHomes);
    const fastSet = new Set(allowedFasts);
    const addedSet = new Set([
      ...allowedHomes,
      ...allowedFasts,
      '高速节点',
      '高速节点-自动选择',
    ]);
    equal(
      groups.filter((group) => group.name.endsWith(fastSuffix)).map((group) => group.name).sort(),
      [...allowedFasts].sort(),
      `${prefix}: 仅为实际存在的高速地区生成分组`,
    );
    equal(
      [...(byName.get('GLOBAL')?.proxies ?? [])].sort(),
      groups.filter((group) => group.name !== 'GLOBAL').map((group) => group.name).sort(),
      `${prefix}: GLOBAL 完整包含所有组且无悬空家宽引用`,
    );
    if (expectedRelayActive) {
      equal(
        (byName.get('GLOBAL')?.proxies ?? []).filter(
          (name) => name === relayProxy.name || cloneNameSet.has(name),
        ),
        [],
        `${prefix}: GLOBAL 不直接列入 S02 中继代理或任何中继克隆`,
      );
    }
    equal(
      new Set(actual.output.proxies.map((proxy) => proxy.name)).size,
      actual.output.proxies.length,
      `${prefix}: 输出代理名称全局唯一，中继不覆盖原节点或自定义节点`,
    );
    const available = new Set([...groups.map((group) => group.name), ...actual.output.proxies.map((proxy) => proxy.name)]);
    for (const proxy of actual.output.proxies) {
      if (proxy['dialer-proxy'] === undefined) continue;
      truth(
        available.has(proxy['dialer-proxy']),
        `${prefix}: 节点 ${proxy.name} 的 dialer-proxy ${proxy['dialer-proxy']} 必须指向存在节点或组`,
      );
    }
    const relayMemberGroups = new Set(['家宽节点', '家宽节点-自动选择', ...allowedHomes]);
    for (const group of groups) {
      for (const proxyName of group.proxies ?? []) {
        truth(
          available.has(proxyName) || ['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'].includes(proxyName),
          `${prefix}: ${group.name}引用了不存在的节点或组 ${proxyName}`,
        );
      }
      if (group.name !== 'GLOBAL' && group.name !== '家宽节点' && !regionManualNames.has(group.name)) {
        equal(
          (group.proxies ?? []).filter((name) => homeSet.has(name)),
          [],
          `${prefix}: ${group.name}不得直接插入地区家宽组`,
        );
      }
      if (group.name !== 'GLOBAL' && group.name !== '高速节点' && !regionManualNames.has(group.name)) {
        equal(
          (group.proxies ?? []).filter((name) => fastSet.has(name)),
          [],
          `${prefix}: ${group.name}不得直接插入地区高速组`,
        );
      }
      if (expectedRelayActive) {
        equal(
          (group.proxies ?? []).filter((name) => name === relayProxy.name),
          [],
          `${prefix}: ${group.name}不得把 S02 中继代理本身列入选择`,
        );
        if (!relayMemberGroups.has(group.name)) {
          equal(
            (group.proxies ?? []).filter((name) => cloneNameSet.has(name)),
            [],
            `${prefix}: ${group.name}不得包含 S02 中继克隆`,
          );
        }
      }
    }
    if (options.极简国内外分流模式) {
      equal(
        groups.map((group) => group.name),
        [
          'GLOBAL',
          '默认代理',
          ...(options.自动选择 ? ['自动选择'] : []),
          ...(fixture.custom.length ? [options.链式代理 ? '链式落地' : '自建节点'] : []),
          ...(options.链式代理 && fixture.custom.length ? ['链式中转'] : []),
          '直连',
        ],
        `${prefix}: 极简模式完全跳过地区、倍率、家宽与其他组`,
      );
    }
    if (baseline) {
      equal(
        { ...withoutGroups(actual.output), proxies: originalOutputProxies },
        withoutGroups(baseline.output),
        `${prefix}: DNS、hosts、规则、providers、原代理及所有非目标字段与上游一致`,
      );
      equal(
        groups.filter((group) => !addedSet.has(group.name)).map((group) => group.name),
        baseline.output['proxy-groups'].map((group) => group.name),
        `${prefix}: 原分组及其相对顺序保持不变`,
      );
      for (const original of baseline.output['proxy-groups']) {
        const expected = structuredClone(original);
        if (regionManualNames.has(original.name) || specialRegions.includes(original.name)) {
          const ordinaryAuto = `${original.name}${autoSuffix}`;
          const originalProxies = original.proxies.filter((name) => name !== ordinaryAuto);
          expected.proxies = [
            ...(options.生成地区自动选择组 ? [ordinaryAuto] : []),
            ...(homeSet.has(`${original.name}${homeSuffix}`) ? [`${original.name}${homeSuffix}`] : []),
            ...(fastSet.has(`${original.name}${fastSuffix}`) ? [`${original.name}${fastSuffix}`] : []),
            ...(original.name === '家宽节点' ? allowedHomes : []),
            ...originalProxies,
            ...(original.name === '家宽节点' && expectedRelayActive ? cloneNames : []),
          ];
        } else if (original.name === '家宽节点-自动选择' && expectedRelayActive) {
          expected.proxies = [...expected.proxies, ...cloneNames];
        }
        const candidateGroup = structuredClone(byName.get(original.name));
        if (original.name === 'GLOBAL') {
          candidateGroup.proxies = candidateGroup.proxies.filter((name) => !addedSet.has(name));
        } else if (!regionManualNames.has(original.name) && !specialRegions.includes(original.name)) {
          candidateGroup.proxies = candidateGroup.proxies.filter((name) => name !== '高速节点');
        }
        equal(candidateGroup, expected, `${prefix}: 原策略组 ${original.name}仅有授权改动`);
      }
      if (options.极简国内外分流模式) {
        equal(actual.output, baseline.output, `${prefix}: 极简模式输出与上游完全相同`);
      }
    }
  }

  for (let mask = 0; mask < 2 ** matrixOptions.length; mask += 1) {
    const options = Object.fromEntries(matrixOptions.map((key, index) => [key, Boolean(mask & (1 << index))]));
    verifyCase(mixedFixture(), options, `开关矩阵 ${mask.toString(2).padStart(matrixOptions.length, '0')}`);
  }

  const extraOptions = [
    { 过滤低倍率节点: true },
    { 过滤高倍率节点: true },
    { 过滤低倍率节点: true, 过滤高倍率节点: true },
    { 过滤非地区节点: false },
    { 手动选择: false, 自动选择: false },
    { Google: false, AI: false, Telegram: false, Steam: false, AdBlock: false },
    { 分流组添加所有节点: true },
    { 代理IPV4优先: true },
    { 代理IPV6优先: true },
    { 代理IPV4优先: true, 代理IPV6优先: true },
    { 屏蔽代理QUIC流量: true },
    { 链式代理: true },
    { 链式代理: true, 极简国内外分流模式: true },
    { 生成家宽S02中继节点: false },
    { 生成家宽S02中继节点: false, 生成地区自动选择组: false, 隐藏地区手动选择组: true },
  ];
  for (const options of extraOptions) {
    verifyCase(mixedFixture(), options, `原功能回归 ${JSON.stringify(options)}`);
  }
  verifyCase(mixedFixture(), {}, '保留订阅私有 DNS', true);
  verifyCase(mixedFixture(), { 生成家宽S02中继节点: false }, 'S02 中继开关关闭');
  verifyCase(
    mixedFixture(),
    { 生成家宽S02中继节点: true, 生成家宽节点组: false },
    'S02 中继开启但家宽组关闭',
  );
  verifyCase(
    mixedFixture(),
    { 生成家宽S02中继节点: true, 极简国内外分流模式: true },
    'S02 中继开启但极简模式关闭家宽组',
  );
  verifyCase(
    mixedFixture(),
    { 生成家宽S02中继节点: true, 链式代理: true },
    'S02 中继与链式代理共存',
  );
  verifyCase(
    {
      name: '全部地区无家宽、无自定义节点',
      entries: regions.map((region, index) => entry(`ordinary-${index}`, `${region} 普通`, [region])),
      custom: [],
    },
    {},
    '零家宽集合',
  );
  verifyCase(
    {
      name: '仅日本住宅节点',
      entries: [entry('only-home', 'JP 住宅 唯一', ['日本'], { home: true })],
      custom: [],
    },
    { 生成地区自动选择组: false },
    '普通自动关闭仍生成家宽选择',
  );
  verifyCase(
    {
      name: '全部是没有支持地区的住宅或倍率节点',
      entries: [
        entry('germany-home', '德国 RES', [], { home: true }),
        entry('france-rate', '法国 住宅 3x', [], { home: true, rate: 'high' }),
      ],
      custom: [],
    },
    {},
    '特殊组不派生地区家宽组',
  );
  verifyCase(
    {
      name: '仅有高速、无家宽且普通自动关闭',
      entries: [entry('only-game', 'JP 游戏 唯一', ['日本'], { fast: true })],
      custom: [],
    },
    { 生成家宽节点组: false, 生成地区自动选择组: false },
    '高速开关独立于家宽和普通自动',
  );
  verifyCase(
    {
      name: '非支持地区的高速节点',
      entries: [entry('other-game', '德国 游戏', [], { fast: true })],
      custom: [],
    },
    {},
    '非支持地区只进入全局高速与其他节点',
  );
  verifyCase(
    {
      name: '订阅无家宽、自定义节点补充地区家宽',
      entries: [entry('base-jp', '日本 普通', ['日本'])],
      custom: [
        entry('custom-jp-home', 'JP RES 自定义', ['日本'], { home: true }),
        entry('custom-tw-home', '台湾 原生 IP 自定义', ['台湾'], { home: true }),
      ],
    },
    {},
    '自定义家宽参与地区交集',
  );
  verifyCase(
    {
      name: 'S02 中继克隆与订阅、自定义节点重名冲突',
      entries: [
        entry('hk-base', '香港 住宅 A', ['香港'], { home: true }),
        entry('hk-suffix-used', '香港 住宅 A [S02中继]', ['香港'], { home: true }),
        entry('hk-suffix-used-2', '香港 住宅 A [S02中继 2]', ['香港'], { home: true }),
        entry('hk-custom-base', 'HK 住宅 C', ['香港'], { home: true }),
        entry('jp-normal', 'JP 普通', ['日本']),
      ],
      custom: [
        entry('custom-suffix-used', '🇭🇰 HK 住宅 C [S02中继]', ['香港'], { home: true }),
        entry('custom-home', '日本 住宅 自定义', ['日本'], { home: true }),
      ],
    },
    {},
    'S02 中继克隆名冲突使用唯一后缀',
  );
  verifyCase(
    {
      name: 'S02 代理名与订阅原节点重名',
      entries: [
        entry('relay-name-used', 'S02-中继', []),
        entry('hk-home', '香港 住宅 A', ['香港'], { home: true }),
      ],
      custom: [],
    },
    {},
    'S02 中继代理名冲突仍不覆盖原节点',
  );

  truth(
    /^function\s+main\s*\(\s*config\s*\)/u.test(metadata.mainSource),
    '保留原 main(config) 入口',
  );
  truth(
    /^function\s+createRegionGroup\s*\(\s*name\s*,\s*icon\s*,\s*proxies\s*,\s*homeProxies\s*=\s*\[\s*\]\s*,\s*fastProxies\s*=\s*\[\s*\]\s*\)/u
      .test(metadata.regionSource),
    'createRegionGroup 必须接受默认空数组 homeProxies',
  );
  if (upstream) {
    equal(metadata.selectOptions, expectedSelectOptions, '原 select 公共策略不变');
    equal(metadata.autoOptions, expectedAutoOptions, '原 url-test 公共策略不变');
    equal(metadata.mainSource, originalMetadata.mainSource, '原 main(config) 实现完整保留');
    equal(
      metadata.options,
      { ...originalMetadata.options, 生成高速节点组: true, 生成家宽S02中继节点: true },
      '原开关及默认值完整保留，仅新增默认开启的高速与家宽 S02 中继开关',
    );
  }

  return {
    checks,
    scenarios,
    comparedWithUpstream: Boolean(upstream),
    summary: `${scenarios} 个场景、${checks} 项断言通过；覆盖 ${2 ** matrixOptions.length} 组开关组合、家宽 S02 中继、地区交集与原功能回归`
      + (upstream ? '，已逐项对比上游输出。' : '；未提供上游源码，未执行上游差异比较。'),
  };
}

async function runCli() {
  const argumentsList = process.argv.slice(2);
  assert.ok(argumentsList.length <= 2, '用法: node tests/verify.mjs [输入脚本路径] [上游脚本路径]');
  const inputPath = path.resolve(argumentsList[0] ?? fileURLToPath(new URL('../Script/Script.js', import.meta.url)));
  const upstreamSource = argumentsList[1] === undefined
    ? undefined
    : readFileSync(path.resolve(argumentsList[1]), 'utf8');
  const source = readFileSync(inputPath, 'utf8');
  const report = verifySource(source, upstreamSource);
  const patchUrl = new URL('../scripts/patch.mjs', import.meta.url);
  let patchChecks = 0;
  if (existsSync(patchUrl)) {
    const { patchSource } = await import(patchUrl.href);
    assert.equal(typeof patchSource, 'function', 'patch.mjs 导出 patchSource 纯函数');
    assert.equal(patchSource(source), source, '重复修补输出必须幂等');
    patchChecks += 2;
    if (upstreamSource !== undefined) {
      const first = patchSource(upstreamSource);
      assert.equal(first, source, '测试输入必须是 patchSource(上游源码) 的实际结果');
      assert.equal(patchSource(first), first, 'patchSource 连续调用必须幂等');
      assert.equal(patchSource(upstreamSource), first, '相同上游输入产生相同结果');
      patchChecks += 3;
    }
  }
  console.log(JSON.stringify({
    ...report,
    checks: report.checks + patchChecks,
    sourceChecks: report.checks,
    patchChecks,
    patchVerification: patchChecks ? '已验证 patchSource 幂等性' : '未发现 scripts/patch.mjs，未执行修补函数检查',
    summary: report.summary + (patchChecks ? ` 另有 ${patchChecks} 项修补函数检查通过。` : ''),
    inputPath,
  }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runCli().catch((error) => {
    console.error(error.stack ?? error);
    process.exitCode = 1;
  });
}
