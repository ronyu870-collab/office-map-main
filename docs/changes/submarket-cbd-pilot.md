# CBD 商圈手册本地试点

2026-12-03。地图抽屉集中显示商圈定位、净有效租金、空置率和存量。展开后可连续阅读交通、产业、商务配套、选址建议、季度行情和代表楼宇。手机速览支持直接进入手册或代表项目。

客户页保留季度明细。完整统计方法从管理员维护入口查看。园区面积按当前子市场取数；跨季度和部分面积覆盖在指标旁说明。分析中进入楼宇后返回，保留原分析展开状态。

CBD 资料采用 V2 手册，既有 V1 商圈继续可读。V2 导入按服务端工具身份写审计，保留版本归档和幂等保护。

本地已经执行 82 项定向测试、TypeScript 检查及隔离 PostgreSQL 17 导入回归。Chrome 验证了桌面与手机的等级切换、图表、季度明细、项目往返、矮屏阅读和抽屉拖拽。已审阅 2560、1920、1440、390 像素四档各四张截图。预览使用测试行情、模拟地图和无照片状态。生产数据与部署未变更。

## 专刊版式重做

全屏以刊头和核心指标账本开篇，交通、产业、配套与顾问建议按章节分组。租金和空置率共用画板，季度环比随最新数值展示，近期动态采用报刊分栏，代表楼宇可整卡打开。桌面抽屉保留摘要，手机速览以三列呈现租金、空置率及楼宇数，完整面积说明可在手册查看，部分面积的覆盖提示仍在速览显示。

本轮在 `codex/submarket-overview-cbd-pilot` 写入以下文件。

- `src/app/map/components/submarket-research.css`
- `src/app/map/components/SubmarketResearchData.module.css`
- `src/app/map/components/SubmarketDetailPanel.tsx`
- `src/app/map/components/SubmarketResearchPresentation.tsx`
- `src/app/map/components/SubmarketResearchData.tsx`
- `src/app/map/components/SubmarketRepresentativeProjects.tsx`
- `src/app/map/components/SubmarketTrendChart.tsx`
- `src/services/map/marketTrendChartOptions.ts`
- `src/app/map/__tests__/SubmarketDetailPanel.test.tsx`
- `src/app/map/__tests__/SubmarketRepresentativeProjects.test.tsx`
- `scripts/verification/workspace-submarket-reading.mjs`
- `docs/changes/submarket-cbd-pilot.md`

本轮定向 Vitest 6 文件 72 项通过，`npx tsc --noEmit` 通过，`impeccable detect --json` 无告警。浏览器回归及 16 张实屏截图由主控在宿主机验收，目标目录为 `/tmp/cbd-redesign-shots/`。

## 实屏反馈后的字体与留白优化

商圈面板统一使用系统无衬线字体，保留 400 和 600 两档字重。全屏正文提升到 16px，手机全屏为 15.5px，抽屉为 15px，趋势坐标标注为 13px。手机速览的三个指标保持等宽，容器窄于 300px 时存量移至通栏。

全屏内容上限增至 1840px，缩短开篇栏距、章节间距与图表内边距。选址专栏与事实栏底部对齐，存量和未来供应合计采用左侧指标名、右侧数值。

本轮在 `codex/submarket-overview-cbd-pilot` 修改以下文件。

- `src/app/map/components/submarket-research.css`
- `src/app/map/components/SubmarketResearchData.module.css`
- `src/app/map/components/SubmarketResearchData.tsx`
- `src/services/map/marketTrendChartOptions.ts`
- `docs/changes/submarket-cbd-pilot.md`

定向 Vitest 6 文件 72 项通过，`npx tsc --noEmit` 通过，`impeccable detect --json` 无告警。本轮实屏待主控复核。
