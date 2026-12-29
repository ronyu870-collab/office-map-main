import { useEffect, useRef } from 'react';
import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import { pitchChartDataset } from '@/src/lib/pitch-v2/chart-safety';
import type { PitchChart } from '@/src/lib/pitch-v2/types';

// 浏览器使用 ECharts，导出使用商业图形。两处按同一分类索引选中子市场。
type Datum = { dataIndex: number };
export function studioChartOptions(chart: PitchChart) {
  const {type,categories,series,unit} = chart;
  const horizontal = type==='horizontal-bar';
  const points = type==='bubble' || type==='scatter';
  const category = {type:'category',axisLabel:{hideOverlap:true,overflow:'break',width:110,lineHeight:16},axisTick:{show:false}};
  const number = {type:'value',scale:type==='line'};
  const base = {animation:false,backgroundColor:'transparent',tooltip:{trigger:'item',renderMode:'richText'},
    legend:{bottom:0,type:'scroll',textStyle:{fontSize:12}},grid:{left:5,right:12,top:34,bottom:40,containLabel:true}};
  if(type==='radar') return {...base,radar:{radius:'58%',indicator:categories.map(name=>({name}))},
    series:[{type:'radar',data:series.map(({name,values})=>({name,value:values}))}]};
  if(type==='donut') return {...base,series:[{type:'pie',radius:['36%','65%'],label:{show:false},data:categories.map((name,i)=>({name,value:series[0].values[i]}))}]};
  if(type==='waterfall') {
    const values = series[0].values;
    const delta = values.map((value,i)=> i && i<values.length-1 ? value-values[i-1] : value);
    return {...base,legend:{show:false},xAxis:{...category,data:categories},yAxis:number,series:[
      {type:'bar',stack:'cost',silent:true,itemStyle:{color:'transparent'},data:values.map((value,i)=>i&&i<values.length-1?Math.min(value,values[i-1]):0)},
      {name:unit,type:'bar',stack:'cost',data:delta.map(Math.abs)}]};
  }
  const focused = chart.focusIndex !== undefined && series.length === 1;
  const scatter = focused && type === 'scatter' && chart.xAxis;
  const ranking = focused && horizontal;
  const selected = ({ dataIndex }: Datum) => dataIndex === chart.focusIndex;
  const accent = colliersTheme.color[0];
  const itemStyle = { color: (point: Datum) => selected(point) ? accent : '#8499AF', opacity: 1 };
  return {...base,dataset:pitchChartDataset(chart),
    ...(ranking && { legend: { show: false }, grid: { left: 5, right: 50, top: 6, bottom: 6, containLabel: true } }),
    ...(scatter && { legend: { show: false }, grid: { left: 5, right: 22, top: 32, bottom: 32, containLabel: true } }),
    xAxis: scatter ? { ...number, scale: true, name: scatter.name + '（' + scatter.unit + '）',
      nameLocation: 'middle', nameGap: 24, boundaryGap: ['8%', '8%'] } : horizontal || points ? number : category,
    yAxis: scatter ? { ...number, scale: true, name: series[0].name + '（' + unit + '）',
      nameTextStyle: { align: 'left' }, boundaryGap: ['8%', '18%'] }
      : ranking ? { ...category, inverse: true, axisLabel: { ...category.axisLabel, interval: 0,
        hideOverlap: false, fontSize: 12, lineHeight: 13 } }
      : horizontal ? category : type==='combo'?[number,{...number,name:chart.secondaryUnit}]:number,
    series:series.map(({name},i)=>({
      name,type:points?'scatter':type==='area'||type==='line'||type==='combo'&&i===series.length-1?'line':'bar',
      encode:{x:points?series.length+1:horizontal?i+1:0,y:horizontal?0:i+1,itemName:0},
      areaStyle:type==='area'?{opacity:.14}:undefined,stack:type==='stacked-bar'?'sum':undefined,
      lineStyle:type==='line'||type==='area'?{width:2.8}:undefined,
      yAxisIndex:type==='combo'&&i===series.length-1?1:0,barMaxWidth:46,
      symbolSize:type==='bubble'?(_v:unknown, p:{dataIndex:number})=>Math.max(6,36*Math.sqrt((chart.size?.values[p.dataIndex]??0)/Math.max(1,...chart.size?.values??[]))):8,
      label:{show:categories.length<=6 && series.length<=2 && !points,position:horizontal?'insideRight':'top',fontSize:14,fontWeight:600,
        formatter:(p:{value:(string|number)[]})=> Number(p.value[i+1])===0 && type==='stacked-bar' ? '' : Number(p.value[i+1]).toLocaleString('en-US',{maximumFractionDigits:2}) + (unit.includes('%') ? '%' : '')},
      ...(ranking && { itemStyle, label: { show: true, position: 'right', color: accent, fontSize: 12,
        formatter: ({ dataIndex }: Datum) => series[i].values[dataIndex] + (unit === '%' ? '%' : '') } }),
      ...(scatter && { itemStyle, symbolSize: (_: unknown, point: Datum) => selected(point) ? 15 : 9,
        label: { show: true, position: 'top', color: accent, fontWeight: 700,
          formatter: (point: Datum) => selected(point) ? categories[point.dataIndex] : '' } }),
      labelLayout:{hideOverlap: !ranking && !scatter},
    }))};
}

export function StudioChart({chart}:{chart:PitchChart}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node = host.current;
    if (!node || typeof ResizeObserver==='undefined') return;
    let done = false;
    let dispose: (()=>void) | undefined;
    void import('echarts').then(engine=>{
      if (done) return;
      const plot = engine.init(node,colliersTheme);
      plot.setOption(studioChartOptions(chart));
      const observer = new ResizeObserver(()=>plot.resize());
      observer.observe(node);
      dispose=()=>{ observer.disconnect();plot.dispose(); };
    });
    return ()=>{done=true;dispose?.();};
  },[chart]);
  const focus = chart.focusIndex === undefined ? '' : chart.categories[chart.focusIndex];
  const label = [...chart.series.map(s => s.name), chart.xAxis?.name, focus].filter(Boolean).join('、');
  return <figure style={{minWidth:0}}>{!(focus && chart.type === 'scatter') && <figcaption>{chart.unit}</figcaption>}
    <div role="img" aria-label={label} ref={host} style={{width:'100%',height:'clamp(180px, 23cqw, 340px)'}}/>
  </figure>;
}
