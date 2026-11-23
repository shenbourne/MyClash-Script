import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const marker = '/* shenb-region-home-v1 */';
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
function createRegionGroup(name, icon, proxies, homeProxies = []) {
  const generateRegionAutoSelectEnabled = ruleOptionsEnable.生成地区自动选择组;
  const hideManualSelectGroupEnabled = ruleOptionsEnable.隐藏地区手动选择组;
  const urlTestName = \`\${name}-自动选择\`;
  const homeTestName = \`\${name}-家宽节点\`;
  const hasHomeProxies =
    ruleOptionsEnable.生成家宽节点组 &&
    regionDefinitions.some((region) => region.name === name) &&
    homeProxies.length > 0;
  const groups = [
    {
      ...selectBaseOption,
      name,
      icon,
      proxies: [
        ...(generateRegionAutoSelectEnabled ? [urlTestName] : []),
        ...(hasHomeProxies ? [homeTestName] : []),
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
  return groups;
}`;
const originalCall = '    .flatMap((r) => createRegionGroup(r.name, r.icon, regionGroups[r.name]));';
const replacementCall = `    .flatMap((r) => {
      const homeProxySet = new Set(regionGroups[homeRegionName]);
      const homeProxies = regionDefinitions.includes(r)
        ? regionGroups[r.name].filter((proxyName) => homeProxySet.has(proxyName))
        : [];
      return createRegionGroup(r.name, r.icon, regionGroups[r.name], homeProxies);
    });

  const globalHomeGroup = generatedRegionGroups.find((group) => group.name === homeRegionName);
  if (globalHomeGroup) {
    const generatedNames = new Set(generatedRegionGroups.map((group) => group.name));
    const regionalHomeNames = regionDefinitions
      .map((region) => \`\${region.name}-家宽节点\`)
      .filter((name) => generatedNames.has(name));
    const insertIndex = globalHomeGroup.proxies[0] === \`\${homeRegionName}-自动选择\` ? 1 : 0;
    globalHomeGroup.proxies.splice(insertIndex, 0, ...regionalHomeNames);
  }`;

function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length - 1, 1, 'Upstream patch target changed; refusing to publish');
  return source.replace(before, after);
}

export function patchSource(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(marker)) {
    assert.equal(source.split(marker).length - 1, 1, 'Duplicate patch marker');
    assert.ok(source.includes(replacementFunction) && source.includes(replacementCall), 'Incomplete existing patch');
    new vm.Script(source);
    return source;
  }
  assert.ok(source.includes('function main(config)'), 'Unexpected upstream script');
  const patched = replaceOnce(replaceOnce(source, originalFunction, replacementFunction), originalCall, replacementCall);
  new vm.Script(patched);
  return patched;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inputPath, outputPath] = process.argv.slice(2);
  assert.ok(inputPath && outputPath, 'Usage: node scripts/patch.mjs input.js output.js');
  await writeFile(outputPath, patchSource(await readFile(inputPath, 'utf8')));
  console.log(`Patched: ${outputPath}`);
}
