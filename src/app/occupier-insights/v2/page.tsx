import type { Metadata } from 'next';
import { OccupierInsightsEditorial } from './OccupierInsightsEditorial';

export const metadata: Metadata = {
  title: '企业办公需求洞察（新版编辑原型）｜高力国际北京办公楼市场数据平台',
  description: '基于中国内地企业租户调研样本与北京看楼实务的企业办公需求洞察、选址因子、总占用成本与可执行核验清单。',
  robots: { index: false, follow: false },
};

export default function OccupierInsightsV2Page() {
  return <OccupierInsightsEditorial />;
}
