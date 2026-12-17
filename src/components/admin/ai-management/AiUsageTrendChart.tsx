'use client';

import * as React from 'react';
import { formatTokens, formatUsd, shortTime, time } from './common';

export type SpendTrendItem = {
  at: string;
  calls: number;
  deepseekCalls: number;
  estimatedUsd: number;
  inputTokens: number;
  outputTokens: number;
  activeUsers: number;
};

export type RequestTrendItem = {
  at: string;
  requests: number;
  completed: number;
  partial: number;
  failed: number;
  cancelled: number;
  denied: number;
  budget: number;
};

function axisLabel(iso: string, bucket: 'minute' | 'hour' | 'day') {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  if (bucket === 'day') {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  }
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function AiSpendTrendChart({
  data,
  bucket,
  height = 240,
}: {
  data: SpendTrendItem[];
  bucket: 'hour' | 'day';
  height?: number;
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const el = hostRef.current;
    if (!el || !data.length || typeof ResizeObserver === 'undefined') return;
    let disposed = false;
    let instance: { setOption: (opt: unknown) => void; resize: () => void; dispose: () => void } | null = null;
    let observer: ResizeObserver | null = null;

    void import('echarts').then(echarts => {
      if (disposed || !hostRef.current) return;
      if (hostRef.current.clientWidth === 0 && hostRef.current.clientHeight === 0) return;
      const chart = echarts.init(hostRef.current, undefined, { renderer: 'svg' });
      instance = chart;
      const xLabels = data.map(item => axisLabel(item.at, bucket));
      chart.setOption({
        animationDuration: 240,
        grid: { left: 42, right: 52, top: 40, bottom: 26 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#111827',
          borderWidth: 0,
          padding: [10, 12],
          textStyle: { color: '#f9fafb', fontSize: 12 },
          formatter: (params: Array<{ dataIndex?: number }>) => {
            const idx = params?.[0]?.dataIndex ?? 0;
            const row = data[idx];
            if (!row) return '';
            const totalTok = row.inputTokens + row.outputTokens;
            return [
              `<div style="font-weight:600;margin-bottom:4px;color:#e5e7eb">${shortTime(row.at)}</div>`,
              `<div>估算费用：<b>${formatUsd(row.estimatedUsd)}</b></div>`,
              `<div>调用次数：<b>${row.calls}</b> 次（DeepSeek ${row.deepseekCalls}）</div>`,
              totalTok > 0 ? `<div>Token：<b>${formatTokens(totalTok)}</b></div>` : '',
              `<div>活跃成员：<b>${row.activeUsers}</b> 人</div>`,
            ].filter(Boolean).join('');
          },
        },
        legend: {
          top: 0,
          left: 'center',
          itemWidth: 10,
          itemHeight: 10,
          itemGap: 20,
          textStyle: { color: '#4b5563', fontSize: 12 },
          data: ['调用次数', '估算费用 (USD)'],
        },
        xAxis: {
          type: 'category',
          data: xLabels,
          axisLine: { lineStyle: { color: '#e5e7eb' } },
          axisTick: { show: false },
          axisLabel: { color: '#6b7280', fontSize: 12, margin: 10 },
        },
        yAxis: [
          {
            type: 'value',
            name: '次',
            minInterval: 1,
            nameGap: 12,
            nameTextStyle: { color: '#6b7280', fontSize: 12, align: 'right' },
            splitLine: { lineStyle: { color: '#f3f4f6' } },
            axisLabel: { color: '#6b7280', fontSize: 12 },
          },
          {
            type: 'value',
            name: 'USD',
            nameGap: 12,
            nameTextStyle: { color: '#6b7280', fontSize: 12, align: 'left' },
            splitLine: { show: false },
            axisLabel: {
              color: '#6b7280',
              fontSize: 12,
              formatter: (v: number) => (v === 0 ? '$0' : `$${v < 0.1 ? v.toFixed(3) : v.toFixed(2)}`),
            },
          },
        ],
        series: [
          {
            name: '调用次数',
            type: 'bar',
            barMaxWidth: 18,
            itemStyle: { color: '#e2e8f0', borderRadius: [4, 4, 0, 0] },
            emphasis: { itemStyle: { color: '#94a3b8' } },
            data: data.map(item => item.calls),
          },
          {
            name: '估算费用 (USD)',
            type: 'line',
            yAxisIndex: 1,
            smooth: 0.3,
            showSymbol: data.length <= 16,
            symbol: 'circle',
            symbolSize: 6,
            lineStyle: { color: '#1d5fa7', width: 2.2 },
            itemStyle: { color: '#1d5fa7', borderColor: '#ffffff', borderWidth: 1.5 },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(29, 95, 167, 0.14)' },
                  { offset: 1, color: 'rgba(29, 95, 167, 0.00)' },
                ],
              },
            },
            data: data.map(item => Number(item.estimatedUsd.toFixed(6))),
          },
        ],
      });
      observer = new ResizeObserver(() => {
        if (!disposed) chart.resize();
      });
      observer.observe(hostRef.current);
    }).catch(() => {});

    return () => {
      disposed = true;
      observer?.disconnect();
      instance?.dispose();
    };
  }, [data, bucket]);

  if (!data.length) {
    return <p className="cc-empty-hint">所选时间范围内暂无消耗波动数据。</p>;
  }

  return (
    <div className="cc-chart-block">
      <div
        ref={hostRef}
        className="cc-echarts-canvas"
        style={{ height }}
        role="img"
        aria-label="AI 调用次数与估算费用趋势图"
      />
      <details className="cc-disclosure-subtle">
        <summary>查看趋势明细表</summary>
        <div className="cc-table">
          <table>
            <thead>
              <tr>
                <th>北京时间</th>
                <th>调用次数</th>
                <th>DeepSeek 调用</th>
                <th>估算费用</th>
                <th>Token 消耗</th>
                <th>活跃人数</th>
              </tr>
            </thead>
            <tbody>
              {data.map(row => (
                <tr key={row.at}>
                  <td>{shortTime(row.at)}</td>
                  <td className="cc-num">{row.calls}</td>
                  <td className="cc-num">{row.deepseekCalls}</td>
                  <td className="cc-num">{formatUsd(row.estimatedUsd)}</td>
                  <td className="cc-num">{formatTokens(row.inputTokens + row.outputTokens)}</td>
                  <td className="cc-num">{row.activeUsers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function AiRequestTrendChart({
  data,
  bucket,
}: {
  data: RequestTrendItem[];
  bucket: 'minute' | 'hour' | 'day';
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const el = hostRef.current;
    if (!el || !data.length || typeof ResizeObserver === 'undefined') return;
    let disposed = false;
    let instance: { setOption: (opt: unknown) => void; resize: () => void; dispose: () => void } | null = null;
    let observer: ResizeObserver | null = null;

    void import('echarts').then(echarts => {
      if (disposed || !hostRef.current) return;
      if (hostRef.current.clientWidth === 0 && hostRef.current.clientHeight === 0) return;
      const chart = echarts.init(hostRef.current, undefined, { renderer: 'svg' });
      instance = chart;
      chart.setOption({
        animationDuration: 240,
        grid: { left: 40, right: 16, top: 38, bottom: 26 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#111827',
          borderWidth: 0,
          textStyle: { color: '#f9fafb', fontSize: 12 },
        },
        legend: {
          top: 0,
          left: 'center',
          itemWidth: 10,
          itemHeight: 10,
          itemGap: 18,
          textStyle: { color: '#4b5563', fontSize: 12 },
          data: ['总请求', '已完成', '失败'],
        },
        xAxis: {
          type: 'category',
          data: data.map(item => axisLabel(item.at, bucket)),
          axisLine: { lineStyle: { color: '#e5e7eb' } },
          axisTick: { show: false },
          axisLabel: { color: '#6b7280', fontSize: 12, margin: 10 },
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: '#f3f4f6' } },
          axisLabel: { color: '#6b7280', fontSize: 12 },
        },
        series: [
          {
            name: '总请求',
            type: 'line',
            smooth: 0.3,
            showSymbol: false,
            lineStyle: { color: '#1d5fa7', width: 2 },
            itemStyle: { color: '#1d5fa7' },
            areaStyle: { color: 'rgba(29, 95, 167, 0.08)' },
            data: data.map(item => item.requests),
          },
          {
            name: '已完成',
            type: 'line',
            smooth: 0.3,
            showSymbol: false,
            lineStyle: { color: '#16a34a', width: 2 },
            itemStyle: { color: '#16a34a' },
            data: data.map(item => item.completed),
          },
          {
            name: '失败',
            type: 'bar',
            barMaxWidth: 12,
            itemStyle: { color: '#dc2626', borderRadius: [3, 3, 0, 0] },
            data: data.map(item => item.failed),
          },
        ],
      });
      observer = new ResizeObserver(() => {
        if (!disposed) chart.resize();
      });
      observer.observe(hostRef.current);
    }).catch(() => {});

    return () => {
      disposed = true;
      observer?.disconnect();
      instance?.dispose();
    };
  }, [data, bucket]);

  if (!data.length) {
    return <p className="cc-empty-hint">当前时段暂无请求记录。</p>;
  }

  const columns = [
    ['requests', '请求'],
    ['completed', '完成'],
    ['partial', '部分完成'],
    ['failed', '失败'],
    ['cancelled', '取消'],
    ['denied', '安全拒绝'],
    ['budget', '预算停止'],
  ] as const;

  return (
    <div className="cc-chart-block">
      <div
        ref={hostRef}
        className="cc-echarts-canvas"
        role="img"
        aria-label="请求与完成状态连续时间趋势"
      />
      <details className="cc-disclosure-subtle">
        <summary>查看可访问趋势数据</summary>
        <div className="cc-table">
          <table>
            <thead>
              <tr>
                <th>北京时间</th>
                {columns.map(([, label]) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map(row => (
                <tr key={row.at}>
                  <td>{time(row.at)}</td>
                  {columns.map(([key]) => (
                    <td key={key} className="cc-num">{row[key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
