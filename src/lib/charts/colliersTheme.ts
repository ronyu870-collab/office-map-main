import { designSpec, fontStack } from '../shared-intelligence/design/spec';

const palette = designSpec.themes['colliers-official'];
export const colliersTheme = {
  color: [palette.accent, '#417766', '#92633D', '#746487', '#865967', '#597486'],
  backgroundColor: palette.canvas,
  textStyle: { fontFamily: fontStack, fontSize: designSpec.body, color: palette.ink },
  title: { textStyle: { fontSize: designSpec.title, color: palette.ink } },
  legend: { textStyle: { fontSize: designSpec.body, color: palette.ink } },
  categoryAxis: { axisLabel: { fontSize: designSpec.body, hideOverlap: true } },
  valueAxis: { axisLabel: { fontSize: designSpec.body }, splitLine: { lineStyle: { color: '#D3DFE0' } } },
};
