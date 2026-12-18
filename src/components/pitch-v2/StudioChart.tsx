import { useEffect, useRef } from 'react';
import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import { pitchChartDataset } from '@/src/lib/pitch-v2/chart-safety';
import type { PitchChart } from '@/src/lib/pitch-v2/types';

function options(chart:PitchChart) {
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
  return {...base,dataset:pitchChartDataset(chart),
    xAxis:horizontal || points ? number:category,
    yAxis:horizontal? category:type==='combo'?[number,{...number,name:chart.secondaryUnit}]:number,
    series:series.map(({name},i)=>({
      name,type:points?'scatter':type==='area'||type==='line'||type==='combo'&&i===series.length-1?'line':'bar',
      encode:{x:points?series.length+1:horizontal?i+1:0,y:horizontal?0:i+1,itemName:0},
      areaStyle:type==='area'?{opacity:.14}:undefined,stack:type==='stacked-bar'?'sum':undefined,
      lineStyle:type==='line'||type==='area'?{width:2.8}:undefined,
      yAxisIndex:type==='combo'&&i===series.length-1?1:0,barMaxWidth:46,
      symbolSize:type==='bubble'?(_v:unknown, p:{dataIndex:number})=>Math.max(6,36*Math.sqrt((chart.size?.values[p.dataIndex]??0)/Math.max(1,...chart.size?.values??[]))):8,
      label:{show:categories.length<=6 && series.length<=2 && !points,position:horizontal?'insideRight':'top',fontSize:14,fontWeight:600,
        formatter:(p:{value:(string|number)[]})=> Number(p.value[i+1])===0 && type==='stacked-bar' ? '' : Number(p.value[i+1]).toLocaleString('en-US',{maximumFractionDigits:2}) + (unit.includes('%') ? '%' : '')},
      labelLayout:{hideOverlap:true},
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
      plot.setOption(options(chart));
      const observer = new ResizeObserver(()=>plot.resize());
      observer.observe(node);
      dispose=()=>{ observer.disconnect();plot.dispose(); };
    });
    return ()=>{done=true;dispose?.();};
  },[chart]);
  return <figure style={{minWidth:0}}><figcaption>{chart.unit}</figcaption>
    <div role="img" aria-label={chart.series.map(s=>s.name).join('、')} ref={host} style={{width:'100%',height:'clamp(180px, 23cqw, 340px)'}}/>
  </figure>;
}
