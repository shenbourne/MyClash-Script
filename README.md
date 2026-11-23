# MyClash 地区选择定制

自动跟随 AIsouler/MyClash 的 `Script/Script.js`，保留原有策略、过滤规则、Bettbox 配置以及全部原有开关。

## 使用

在支持 JavaScript 覆写的客户端中使用本仓库 `Script/Script.js` 的原始文件：

`https://git.shenb.net/shenbourne/MyClash-Script/raw/branch/main/Script/Script.js`

日本组示例：

1. 日本-自动选择：本地区全部节点自动测速。
2. 日本-家宽节点：仅本地区、且被上游判定为家宽的节点自动测速。
3. 原有节点：仍可手动选择。

「家宽节点」实际匹配家宽、住宅、原生 IP、家庭宽带、ISP、RES、residential 等上游关键词，不检测真实 IP 属性。没有家宽节点的地区不产生空组。普通地区自动选择和地区家宽组均设置 `hidden: true`，隐藏独立顶层卡片；展开对应地区组时，仍可依次选择「地区-自动选择」和「地区-家宽节点」。新增家宽测速组使用原有测速参数。

展开全局「家宽节点」组时，顺序为「家宽节点-自动选择」→ 有家宽节点的地区选项（香港-家宽节点、日本-家宽节点、美国-家宽节点、新加坡-家宽节点、台湾-家宽节点）→ 原有家宽单节点。只插入实际存在的地区组，原单节点顺序保持不变。关闭地区自动选择时，各地区家宽选项排在单节点前面。

`生成家宽节点组: false` 同时禁用新增家宽组；`生成地区自动选择组: false` 禁用普通自动选择组。隐藏手动组、倍率组、极简模式、自定义节点和链式代理继续遵循上游设置。上游默认开关不会被强制改写。

## 自动化

Gitea Actions 的 `Sync MyClash upstream` 每六小时运行，也可在 Actions 页面手动运行。Cron 使用 `17 */6 * * *`，具体显示时间以实例时区为准。

现有 Gitea 没有执行器，因此为此仓库单独注册 Windows host 执行器，标签为 `shenb-myclash-windows`。执行器由当前 Windows 用户的计划任务启动；电脑须开机且该用户已登录。电脑离线时任务可能在 Gitea 排队，恢复后运行；这不是服务器独立运行的执行器。

流程先解析上游脚本最新提交，再按不可变提交从 jsDelivr 下载，失败则使用 GitHub 原始文件。原始输入保存在 `upstream/Script.js`，版本和 SHA-256 保存在 `upstream/version.json`，定制输出保存在 `Script/Script.js`。

先执行严格补丁和行为测试，全部通过才原子提交有变化的三个文件。没有变化时不创建提交。目标函数结构变化、测试失败、下载失败、文件存在并发修改时停止发布，保留上一版可用脚本。自动化只写这三个已管理文件；其他文件保持原样。凭据不写入仓库，运行使用 Gitea 临时令牌。

## 本地验证

需要 Node.js 24 和 Git；不需要安装 npm 依赖。

```powershell
node scripts/patch.mjs upstream/Script.js Script/Script.js
node tests/verify.mjs Script/Script.js
node --use-env-proxy scripts/sync.mjs
```

最后一条仅生成本地文件。带 `--publish` 时才通过 Gitea API 发布，且需要环境变量 `GITEA_TOKEN`。不要手动修改生成的 `Script/Script.js`；应修改补丁器并重新验证，避免下次同步覆盖手工更改。

原始脚本版权和许可见 `LICENSE`；本仓库保留上游署名。
