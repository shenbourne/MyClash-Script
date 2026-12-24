# MyClash 地区选择定制

自动跟随 AIsouler/MyClash 的 `Script/Script.js`，保留原有策略、过滤规则、Bettbox 配置以及全部原有开关。

## 使用

在支持 JavaScript 覆写的客户端中使用本仓库 `Script/Script.js` 的原始文件：

`https://raw.githubusercontent.com/shenbourne/MyClash-Script/main/Script/Script.js`

jsDelivr 地址：`https://cdn.jsdelivr.net/gh/shenbourne/MyClash-Script@main/Script/Script.js`

日本组示例：

1. 日本-自动选择：本地区全部节点自动测速。
2. 日本-家宽节点：仅本地区、且被上游判定为家宽的节点自动测速。
3. 日本-高速节点：仅本地区、且名称匹配「游戏」或「高速」的节点自动测速。
4. 原有节点：仍可手动选择。

「家宽节点」实际匹配家宽、住宅、原生 IP、家庭宽带、ISP、RES、residential 等上游关键词，不检测真实 IP 属性。没有家宽节点的地区不产生空组。普通地区自动选择和地区家宽组均设置 `hidden: true`，隐藏独立顶层卡片；展开对应地区组时，仍可依次选择「地区-自动选择」和「地区-家宽节点」。新增家宽测速组使用原有测速参数。

展开全局「家宽节点」组时，顺序为「家宽节点-自动选择」→ 有家宽节点的地区选项（香港-家宽节点、日本-家宽节点、美国-家宽节点、新加坡-家宽节点、台湾-家宽节点）→ 原有家宽单节点。只插入实际存在的地区组，原单节点顺序保持不变。关闭地区自动选择时，各地区家宽选项排在单节点前面。

新增「高速节点」独立卡片，紧跟「家宽节点」卡片。展开后依次为「高速节点-自动选择」→ 实际存在的「地区-高速节点」→ 原有高速单节点。名称正则为 `/游戏|高速/i`，采用地区与高速节点集合的交集，不进行实际带宽或游戏线路质量判定。地区高速测速组设为 `hidden: true`，只在地区组和全局高速组内提供选择入口，不显示独立卡片；没有匹配节点时不生成空组。包含家宽和高速关键词的节点可同时进入两类组。

`生成家宽节点组: false` 同时禁用全局和地区家宽组；新增 `生成高速节点组: false` 同时禁用全局和地区高速组，默认开启，独立于家宽开关。`生成地区自动选择组: false` 禁用普通自动选择组，保留地区家宽和高速测速入口。隐藏手动组、倍率组、极简模式、自定义节点和链式代理继续遵循上游设置。上游默认开关不会被强制改写。

新增 `生成家宽S02中继节点: true` 开关（默认开启）。当且仅当家宽节点组开启、非极简模式且存在家宽组时，额外输出顶层 socks5 代理 `S02-中继`（`server: 100.110.1.2`、`port: 17890`、`udp: true`，不包含用户名或密码等凭据），并为进入家宽组的原始家宽节点（包括订阅过滤/去重后的节点与命中的自定义家宽节点）生成克隆。克隆保留原代理全部字段，仅修改 `name` 与 `dialer-proxy`；名称默认追加 `[S02中继]`，若冲突则依次使用 `[S02中继 2]`、`[S02中继 3]` 等唯一后缀，不覆盖原节点或自定义节点。

S02 中继通过 Tailscale 私网地址 `100.110.1.2:17890` 转发，本机需要能通过 Tailscale 访问该端点；脚本不配置 Tailscale 认证，也不写入任何中继凭据，端点安全依赖 Tailscale 私网边界。中继克隆只追加到家宽组：全局「家宽节点」手动组（排在原有自动选择、地区家宽入口和原始家宽单节点之后）、存在时的「家宽节点-自动选择」，以及每个实际存在的「地区-家宽节点」。原始直连节点始终排在前面且顺序不变；克隆不会加入普通地区组、地区自动选择组、高速组、其他节点组、极简模式或其他分流组，`GLOBAL` 仍只包含策略组清单。`生成家宽S02中继节点: false`、`生成家宽节点组: false` 或极简模式下不输出 `S02-中继` 代理或任何克隆，保留既有输出。

## 自动化

GitHub Actions 的 `Sync MyClash upstream` 每六小时运行，也可在 Actions 页面手动运行。Cron 使用 `17 */6 * * *`，按 UTC 调度，即北京时间 02:17、08:17、14:17、20:17，实际启动可能延迟。

执行环境为 GitHub 托管的 Ubuntu 和 Node.js 24，不依赖本机开机、登录或代理。官方检出与 Node.js 组件锁定到提交，使用仅本仓库有效的临时 `GITHUB_TOKEN`，无需配置长期密钥。

流程先解析上游脚本最新提交，再按不可变提交从 jsDelivr 下载，失败则使用 GitHub 原始文件。原始输入保存在 `upstream/Script.js`，版本和 SHA-256 保存在 `upstream/version.json`，定制输出保存在 `Script/Script.js`。

先执行严格补丁和行为测试，全部通过才原子提交有变化的三个文件。没有变化时不创建提交。目标函数结构变化、测试失败、下载失败、文件存在并发修改时停止发布，保留上一版可用脚本。发布前校验远端已管理文件的 SHA-256，发现手工修改则停止；发布使用单一 Git tree/commit 和非强制分支更新，完成后回读三个文件。自动化只写这三个已管理文件；其他文件保持原样。同一仓库的同步任务串行执行。

## 本地验证

需要 Node.js 24 和 Git；不需要安装 npm 依赖。

```powershell
node scripts/patch.mjs upstream/Script.js Script/Script.js
node tests/verify.mjs Script/Script.js upstream/Script.js
node --test tests/github-publish.test.mjs tests/concord-tailscale.test.mjs
node --use-env-proxy scripts/sync.mjs
```

最后一条仅生成本地文件。带 `--publish` 时才通过 GitHub API 发布，且需要环境变量 `GITHUB_TOKEN`（具有目标仓库 Contents 写入权限）；工作流自动提供临时令牌。目标仓库使用 `GITHUB_REPOSITORY`，默认 `shenbourne/MyClash-Script`。不要手动修改生成的 `Script/Script.js`；应修改补丁器并重新验证，避免下次同步覆盖手工更改。

## Concord / FlClash Tailscale 清理脚本

`Script/ConcordTailscale.js` 是独立维护的 Sub-Store 脚本，不参与上面的上游自动同步，也不修改 `Script/Script.js`。

适用于由客户端应用自身设置管理 `mesh.tailscale` 的 Concord 宿主（例如 FlClash，其界面 Tailscale 开关关闭时会覆盖订阅内的 `mesh.tailscale`）：

1. 移除 `type: tailscale` 节点，避免 Concord 报 `proxy type 'tailscale' is not supported` 或隔离节点警告。
2. 从所有策略组中移除 `Tailscale`、`TAILSCALE` 引用；被清空的组回退为 `DIRECT`。
3. 删除目标为 `Tailscale`/`TAILSCALE` 的规则，清理指向已移除节点的 `dialer-proxy` 和 `ts://`/`tailscale://` DNS。
4. 删除配置中的 `mesh.tailscale`，不再向组或规则注入 `TAILSCALE`，避免应用开关关闭时出现 `'TAILSCALE' not found`。

原始地址：`https://raw.githubusercontent.com/shenbourne/MyClash-Script/main/Script/ConcordTailscale.js`

本地验证：`node --test tests/concord-tailscale.test.mjs`。

本仓库从 Gitea 迁入，保留原始 Git 历史。旧 Gitea 仓库作为备份保留，后续自动更新以 GitHub 为准；原 Gitea 地址不会自动重定向，请更新客户端或 Sub-Store 中的覆写脚本地址。

原始脚本版权和许可见 `LICENSE`；本仓库保留上游署名。
