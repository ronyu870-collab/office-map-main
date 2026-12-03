# 北京办公商圈手册扩展

2026 年 12 月 3 日，沿用 CBD 试点版式，为其余 15 个命名商圈新增 V2 手册。统一使用北京地铁真实线路色、指标和章节图标、代表企业铭牌、选址参考对勾与提示符，以及区分市场动态类型的徽章。

16 张实景封面以不可变内容哈希路径保存在私有存储，由鉴权接口读取。资料接口只返回封面可用状态，前台零来源标注。上传前校验文件头、尺寸和实际解码，已有同哈希对象可复用。封面关联与审计在同一事务完成，保留旧对象供恢复。

独立复核后补回丽泽 2026 年第三季度甲级办公净吸纳和两宗新租规模，为融科资讯中心补齐季度报告来源，并恢复标准抽屉的商圈摘要可见性，保留 16:9 完整封面。隔离回归纳入封面迁移、路径约束、审计回滚与发布鉴权，验证已发布商圈返回封面状态且隐藏存储路径，未发布封面对普通用户返回 404。

本地 `import-guide-v2.mjs --check`、`upload-covers.mjs --check`、指定 Vitest 7 个文件共 80 项测试及 `npx tsc --noEmit` 均通过。PostgreSQL 17.11 的 `initdb` 因沙箱拒绝共享内存而失败，隔离数据库与 HTTP 回归未执行。

### 本次复核修复文件

- `scripts/submarket-research/upload-covers.mjs`，`src/lib/submarket-covers/{model.ts,upload.ts,model.test.ts}`
- `supabase/migrations/20261203170100_update_submarket_cover_audit.sql`，`supabase/tests/submarket-research/{run.mjs,http.mjs}`
- `data/submarket-research/2026-12-03/{lize,zhongguancun}.json`，`src/app/map/components/submarket-research.css`
- `docs/changes/submarket-guide-rollout.md`
