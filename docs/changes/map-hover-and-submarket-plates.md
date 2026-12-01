# 楼宇悬停卡片与低缩放子市场牌

基线为 `bd80ee54`。楼宇悬停卡片复用地图工作台的浅表面、边框、字体和文字色。两个指标栏共享相同的字号、字重和分隔线。待核实供应保留状态和体量，并隐藏未经核实的入市时间。卡片用实测宽高定位，避免较长楼宇名称在视口边缘被挡住。

低缩放档以两行、12px 圆角的实色牌展示子市场。项目模式优先展示租金，缺租金时展示已收录的空置率。其他模式按所选指标展示。同一行保留甲乙级和园区库存构成，完整行情仍可从牌面说明与研究详情读取。无行情或仅有资料的市场使用紧凑灰牌，并在图例中使用同一填充色。全部牌面保留键盘、触屏和 44px 最小操作高度。碰撞以实际宽高和 8px 间距计算，密集场景在逐对避让后仍有重叠时尝试重新排布。

手机底部抽屉打开时，低缩放地图仅在上半屏显示选中的子市场牌，并与抽屉、地图边界保留 8px 间距。没有选中子市场时隐藏全部牌面，关闭抽屉立即恢复原总览范围（默认 16 张）。桌面侧栏展开时仍展示整组牌面。打开子市场介绍后，楼宇列表、点位及统计继续沿用区域筛选。

图例浅灰色块和资料牌共用 1px 描边。图例从打开起保持实色，关闭时直接收起。

第 3 条让供应、待核实图例复用地图的同一图像生成器。地图库显示子市场或中段点位时，图例提示放大至楼宇层级。楼宇层级按项目、租金、空置和 LEED 模式换符号，LEED 以黄金认证为例，并说明字母与颜色的对应关系。地铁及站点统一为 `#6B728E`，区界保留蓝色虚线，三类线面均降低了重量和透明度。

第 4 条在 13.02–13.30 的交叉淡化中使用缓存尺寸更新圆章，画面从约 78% 渐至全尺寸，SDK 碰撞盒和锚点仍是 34px 居中。中段点位临近过渡时由 12px 增至 14px、15px。缩放中暂停标记点击，结束时仍只保留当前层级。楼宇名采用 12px/600、2px 浅白柔边和 16 字素上限，详情、悬停和点击仍使用原始项目记录。 [高德 LabelMarker 接口](https://lbs.amap.com/api/maps-javascript-api/reference/amap-marker/labelmarker) [高德 MassMarks 示例](https://lbs.amap.com/demo/javascript-api-v2/example/mass-markers/massmarks)

第 5 条收紧中小屏页头，900px 视口工具栏收为一行，窄屏保留紧凑两行。手机指标维持四项，图例显示当前档的色标，项目总览使用两种牌面颜色及当前项目状态，租金和空置显示四种区间色。画布内提供放大、缩小、复位；控件随侧栏让位，方案篮出现时移到画布左上。手动视角操作取消尚未完成的旧镜头请求，保留业务筛选状态。

浏览器回归沿用实际应用及隔离 AMap 适配器，覆盖 1536px 和 390px、16 个区域、四种显示模式、图例颜色、键盘选中和三种悬停状态。手机打开子市场抽屉时验证仅显示通惠河传媒走廊、牌面在地图上半区且与边界留距，关闭后验证 16 张恢复。它使用合成行情、供应与地理几何，底图无高德瓦片。

`MAP_AESTHETICS_SHOTS` 的预期文件如下。

| 文件 | 内容 |
| --- | --- |
| `01-desktop-submarkets-project.png` | 桌面子市场项目牌 |
| `02-desktop-submarkets-rent.png` | 桌面租金牌与图例 |
| `03-desktop-hover-stock.png` | 存量楼宇悬停卡片 |
| `04-desktop-hover-future.png` | 待核实供应悬停卡片 |
| `05-mobile-submarkets.png` | 手机子市场项目牌 |
| `06-desktop-building-overlays.png` | 楼宇点位与标签、行政区界、地铁与通勤圈、缩放与复位控件 |
| `07-mobile-compact-legend.png` | 手机紧凑页头、色标按钮及已展开的通惠河传媒走廊抽屉 |
| `08-desktop-leed-legend.png` | 楼宇层级的供应符号与 LEED 图例 |
| `09-desktop-marker-transition.png` | 缩放 13.16 时点位与楼宇圆章的过渡 |

在允许本机监听并能启动 Playwright 的环境中，用 `NEXT_PUBLIC_AMAP_KEY=syntheticfixture npm run build` 构建，再用 `npm run start -- --hostname 127.0.0.1 --port 3219` 启动。缺少 `playwright-core` 时，将 `PERF_PLAYWRIGHT_MODULE` 指向已安装模块。

```sh
MAP_WORKSPACE_AESTHETICS_ONLY=1 MAP_AESTHETICS_SHOTS=/tmp/map-aesthetics-shots \
  node scripts/verification/verify-map-workspace.mjs http://127.0.0.1:3219
```

本轮 `git diff --check`、`npx tsc --noEmit`、变更文件 ESLint（0 错误）、定向 Vitest（82 个文件、607 项）和 `NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_AMAP_KEY=syntheticfixture npm run build` 已通过。

本机套接字监听返回 `EPERM`，Playwright 启动 Chromium 时收到 `SIGABRT`。本轮浏览器回归未完成，未生成新截图。
