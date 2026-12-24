import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const marker = '/* shenb-region-home-v1 */';

const originalOptions = '  生成家宽节点组: true, // 是否生成家宽（住宅/原生 IP）节点策略组\n';
const replacementOptions = '  生成家宽节点组: true, // 是否生成家宽（住宅/原生 IP）节点策略组\n  生成高速节点组: true, // 是否生成高速（游戏/高速）节点策略组\n  生成家宽S02中继节点: true, // 是否为家宽节点生成经 S02 中继转发的克隆节点\n';

const originalDefs = [
  '// 定义家宽（住宅/原生 IP）节点策略组',
  "const homeRegionName = '家宽节点';",
  '',
  'const homeRegionDefinitions = [',
  '  {',
  '    name: homeRegionName,',
  '    regex: /家宽|住宅|原生\\s*IP|家庭宽带|\\bISP\\b|\\bRES\\b|residential/i,',
  '    icon: `\${iconBaseUrl}Home.svg`,',
  '  },',
  '];',
  '',
  '// 全部策略组定义（地区 + 倍率 + 家宽），统一用于节点匹配与归类',
  'const allRegionDefinitions = [...regionDefinitions, ...rateRegionDefinitions, ...homeRegionDefinitions];',
].join('\n');

const replacementDefs = [
  '// 定义家宽（住宅/原生 IP）节点策略组',
  "const homeRegionName = '家宽节点';",
  "const fastRegionName = '高速节点';",
  '',
  'const homeRegionDefinitions = [',
  '  {',
  '    name: homeRegionName,',
  '    regex: /家宽|住宅|原生\\s*IP|家庭宽带|\\bISP\\b|\\bRES\\b|residential/i,',
  '    icon: `\${iconBaseUrl}Home.svg`,',
  '  },',
  '  {',
  '    name: fastRegionName,',
  '    regex: /游戏|高速/i,',
  '    icon: `\${iconBaseUrl}Available.svg`,',
  '  },',
  '];',
  '',
  '// 全部策略组定义（地区 + 倍率 + 家宽 + 高速），统一用于节点匹配与归类',
  'const allRegionDefinitions = [...regionDefinitions, ...rateRegionDefinitions, ...homeRegionDefinitions];',
].join('\n');

const originalFunction = `function createRegionGroup(name, icon, proxies) {
  const generateRegionAutoSelectEnabled = ruleOptionsEnable.生成地区自动选择组;
  const hideManualSelectGroupEnabled = ruleOptionsEnable.隐藏地区手动选择组;

  if (generateRegionAutoSelectEnabled) {
    const urlTestName = \`\${name}-自动选择\`;
    return [
      {
        ...selectBaseOption,
        name,
        icon,
        proxies: [...proxies, urlTestName],
        hidden: hideManualSelectGroupEnabled,
      },
      {
        ...urlTestBaseOption,
        name: urlTestName,
        proxies,
      },
    ];
  }
  return [
    {
      ...selectBaseOption,
      name,
      icon,
      proxies,
      hidden: hideManualSelectGroupEnabled,
    },
  ];
}`;
const replacementFunction = `${marker}
let homeS02RelayState = null;

function uniqueHomeS02RelayProxyName(usedNames) {
  let name = 'S02-中继';
  let index = 2;
  while (usedNames.has(name)) {
    name = \`S02-中继 \${index}\`;
    index += 1;
  }
  usedNames.add(name);
  return name;
}

function uniqueHomeS02CloneName(baseName, usedNames) {
  let name = \`\${baseName} [S02中继]\`;
  let index = 2;
  while (usedNames.has(name)) {
    name = \`\${baseName} [S02中继 \${index}]\`;
    index += 1;
  }
  usedNames.add(name);
  return name;
}

function createRegionGroup(name, icon, proxies, homeProxies = [], fastProxies = []) {
  const generateRegionAutoSelectEnabled = ruleOptionsEnable.生成地区自动选择组;
  const hideManualSelectGroupEnabled = ruleOptionsEnable.隐藏地区手动选择组;
  const urlTestName = \`\${name}-自动选择\`;
  const homeTestName = \`\${name}-家宽节点\`;
  const fastTestName = \`\${name}-高速节点\`;
  const isRealRegion = regionDefinitions.some((region) => region.name === name);
  const hasHomeProxies =
    ruleOptionsEnable.生成家宽节点组 && isRealRegion && homeProxies.length > 0;
  const hasFastProxies =
    ruleOptionsEnable.生成高速节点组 && isRealRegion && fastProxies.length > 0;
  const groups = [
    {
      ...selectBaseOption,
      name,
      icon,
      proxies: [
        ...(generateRegionAutoSelectEnabled ? [urlTestName] : []),
        ...(hasHomeProxies ? [homeTestName] : []),
        ...(hasFastProxies ? [fastTestName] : []),
        ...proxies,
      ],
      hidden: hideManualSelectGroupEnabled,
    },
  ];
  if (generateRegionAutoSelectEnabled) {
    groups.push({
      ...urlTestBaseOption,
      name: urlTestName,
      proxies,
    });
  }
  if (hasHomeProxies) {
    groups.push({
      ...urlTestBaseOption,
      name: homeTestName,
      proxies: homeProxies,
      icon: \`\${iconBaseUrl}Home.svg\`,
      hidden: true,
    });
  }
  if (hasFastProxies) {
    groups.push({
      ...urlTestBaseOption,
      name: fastTestName,
      proxies: fastProxies,
      icon: \`\${iconBaseUrl}Available.svg\`,
      hidden: true,
    });
  }
  return groups;
}`;
const originalFilter = '        (generateHomeGroupEnabled || !homeRegionDefinitions.includes(r)),';
const replacementFilter = `        (generateHomeGroupEnabled || r.name !== homeRegionName) &&
        (ruleOptionsEnable.生成高速节点组 || r.name !== fastRegionName),`;
const originalCall = '    .flatMap((r) => createRegionGroup(r.name, r.icon, regionGroups[r.name]));';
const replacementCall = `    .flatMap((r) => {
      const homeProxySet = new Set(regionGroups[homeRegionName]);
      const fastProxySet = new Set(regionGroups[fastRegionName]);
      const regionalProxies = regionGroups[r.name];
      const homeProxies = regionDefinitions.includes(r)
        ? regionalProxies.filter((proxyName) => homeProxySet.has(proxyName))
        : [];
      const fastProxies = regionDefinitions.includes(r)
        ? regionalProxies.filter((proxyName) => fastProxySet.has(proxyName))
        : [];
      return createRegionGroup(r.name, r.icon, regionalProxies, homeProxies, fastProxies);
    });

  const generatedNames = new Set(generatedRegionGroups.map((group) => group.name));

  const globalHomeGroup = generatedRegionGroups.find((group) => group.name === homeRegionName);
  if (globalHomeGroup) {
    const regionalHomeNames = regionDefinitions
      .map((region) => \`\${region.name}-家宽节点\`)
      .filter((name) => generatedNames.has(name));
    const insertIndex = globalHomeGroup.proxies[0] === \`\${homeRegionName}-自动选择\` ? 1 : 0;
    globalHomeGroup.proxies.splice(insertIndex, 0, ...regionalHomeNames);
  }

  const globalFastGroup = generatedRegionGroups.find((group) => group.name === fastRegionName);
  if (globalFastGroup) {
    const regionalFastNames = regionDefinitions
      .map((region) => \`\${region.name}-高速节点\`)
      .filter((name) => generatedNames.has(name));
    const insertIndex = globalFastGroup.proxies[0] === \`\${fastRegionName}-自动选择\` ? 1 : 0;
    globalFastGroup.proxies.splice(insertIndex, 0, ...regionalFastNames);
  }

  homeS02RelayState = null;
  if (globalHomeGroup && ruleOptionsEnable.生成家宽节点组 && ruleOptionsEnable.生成家宽S02中继节点) {
    const homeOriginalNames = [...regionGroups[homeRegionName]];
    if (homeOriginalNames.length > 0) {
      const proxyByName = new Map([...filteredProxies, ...customProxies].map((proxy) => [proxy.name, proxy]));
      const usedHomeS02Names = new Set([
        ...filteredProxies.map((proxy) => proxy.name),
        ...customProxies.map((proxy) => proxy.name),
        ...directProxies.map((proxy) => proxy.name),
        ...generatedRegionGroups.map((group) => group.name),
      ]);
      const relayName = uniqueHomeS02RelayProxyName(usedHomeS02Names);
      const clones = homeOriginalNames.map((sourceName) => ({
        sourceName,
        cloneName: uniqueHomeS02CloneName(sourceName, usedHomeS02Names),
      }));
      const cloneNameBySource = new Map(clones.map((clone) => [clone.sourceName, clone.cloneName]));
      const cloneNames = clones.map((clone) => clone.cloneName);

      homeS02RelayState = {
        enabled: true,
        relayName,
        clones,
        sources: proxyByName,
      };

      globalHomeGroup.proxies.push(...cloneNames);

      const globalHomeAutoGroup = generatedRegionGroups.find(
        (group) => group.name === \`\${homeRegionName}-自动选择\`,
      );
      if (globalHomeAutoGroup) {
        globalHomeAutoGroup.proxies = [...globalHomeAutoGroup.proxies, ...cloneNames];
      }

      for (const region of regionDefinitions) {
        const regionalHomeGroup = generatedRegionGroups.find(
          (group) => group.name === \`\${region.name}-家宽节点\`,
        );
        if (!regionalHomeGroup) continue;
        regionalHomeGroup.proxies = [
          ...regionalHomeGroup.proxies,
          ...regionalHomeGroup.proxies.map((name) => cloneNameBySource.get(name)).filter(Boolean),
        ];
      }
    }
  }`;

const originalDnsReturn = '  return { dns, hosts, proxies: mappedProxies };\n}';
const replacementDnsReturn = `  const homeS02State = homeS02RelayState;
  homeS02RelayState = null;
  let homeS02RelayProxies = [];
  if (
    homeS02State &&
    homeS02State.enabled &&
    ruleOptionsEnable.生成家宽节点组 &&
    ruleOptionsEnable.生成家宽S02中继节点 &&
    !ruleOptionsEnable.极简国内外分流模式 &&
    homeS02State.clones.length > 0
  ) {
    const mappedProxyByName = new Map(mappedProxies.map((proxy) => [proxy.name, proxy]));
    const relayProxy = {
      name: homeS02State.relayName,
      type: 'socks5',
      server: '100.110.1.2',
      port: 17890,
      udp: true,
    };
    const clones = homeS02State.clones
      .map(({ sourceName, cloneName }) => {
        const source = mappedProxyByName.get(sourceName) ?? homeS02State.sources.get(sourceName);
        return source ? { ...source, name: cloneName, 'dialer-proxy': homeS02State.relayName } : null;
      })
      .filter(Boolean);
    homeS02RelayProxies = [relayProxy, ...clones];
  }
  return { dns, hosts, proxies: [...mappedProxies, ...homeS02RelayProxies] };
}`;
function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length - 1, 1, 'Upstream patch target changed; refusing to publish');
  return source.replace(before, after);
}

export function patchSource(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(marker)) {
    assert.equal(source.split(marker).length - 1, 1, 'Duplicate patch marker');
    assert.ok(source.includes('/* shenb-region-home-v1 */'), 'Missing patch marker');
    new vm.Script(source);
    return source;
  }
  assert.ok(source.includes('function main(config)'), 'Unexpected upstream script');
  let patched = replaceOnce(source, originalOptions, replacementOptions);
  patched = replaceOnce(patched, originalDefs, replacementDefs);
  patched = replaceOnce(patched, originalFunction, replacementFunction);
  patched = replaceOnce(patched, originalFilter, replacementFilter);
  patched = replaceOnce(patched, originalCall, replacementCall);
  patched = replaceOnce(patched, originalDnsReturn, replacementDnsReturn);
  new vm.Script(patched);
  return patched;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inputPath, outputPath] = process.argv.slice(2);
  assert.ok(inputPath && outputPath, 'Usage: node scripts/patch.mjs input.js output.js');
  await writeFile(outputPath, patchSource(await readFile(inputPath, 'utf8')));
  console.log(`Patched: ${outputPath}`);
}

