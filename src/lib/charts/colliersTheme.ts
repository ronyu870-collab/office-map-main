import { designSpec, fontStack } from '../shared-intelligence/design/spec';

const palette = designSpec.themes['colliers-official'];
export const colliersTheme = {
  color: ['#1B3F8B', '#0E9AA7', '#D97706', '#6366F1', '#E11D48', '#475569'],
  backgroundColor: '#FFFFFF',
  textStyle: { fontFamily: fontStack, fontSize: designSpec.body, color: palette.ink },
  title: { textStyle: { fontSize: designSpec.title, color: '#102940' } },
  legend: { textStyle: { fontSize: designSpec.body, color: '#3B5162' } },
  categoryAxis: { axisLabel: { fontSize: designSpec.body, hideOverlap: true, color: '#4B6273' } },
  valueAxis: { axisLabel: { fontSize: designSpec.body, color: '#4B6273' }, splitLine: { lineStyle: { color: '#E5EDF2', type: 'dashed' } } },
};
