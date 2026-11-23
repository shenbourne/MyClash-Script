import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const marker = '/* shenb-region-home-v1 */';

const originalOptions = '  生成家宽节点组: true, // 是否生成家宽（住宅/原生 IP）节点策略组\n';
const replacementOptions = '  生成家宽节点组: true, // 是否生成家宽（住宅/原生 IP）节点策略组\n  生成高速节点组: true, // 是否生成高速（游戏/高速）节点策略组\n';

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
  new vm.Script(patched);
  return patched;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inputPath, outputPath] = process.argv.slice(2);
  assert.ok(inputPath && outputPath, 'Usage: node scripts/patch.mjs input.js output.js');
  await writeFile(outputPath, patchSource(await readFile(inputPath, 'utf8')));
  console.log(`Patched: ${outputPath}`);
}

