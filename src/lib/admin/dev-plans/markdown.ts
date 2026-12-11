import { DEV_PLAN_EFFORT, DEV_PLAN_MODULES, DEV_PLAN_PRIORITY, DEV_PLAN_STATUS, safeImageName, safeName, type DevPlan } from './model';

export const planBaseName = (plan: DevPlan) => plan.plan_code + '-' + safeName(plan.title, 'plan');

export function planImagePath(image: DevPlan['images'][number], index: number) {
  return 'images/' + String(index + 1).padStart(2, '0') + '-' + safeImageName(image.file_name, image.mime_type);
}

const inline = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/[\\[\]*_<>`]/g, '\\$&');

export function planMarkdown(plan: DevPlan, bundled: boolean, exportedAt = new Date()) {
  const lines = [
    '# [' + plan.plan_code + '] ' + inline(plan.title), '',
    '- **所属模块**：' + DEV_PLAN_MODULES[plan.module],
    '- **优先级**：' + DEV_PLAN_PRIORITY[plan.priority] + ' | **预估体量**：' + DEV_PLAN_EFFORT[plan.effort] + ' | **当前状态**：' + DEV_PLAN_STATUS[plan.status],
    '- **导出时间**：' + new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(exportedAt) + ' (Asia/Shanghai)',
    '', '## 开发任务与执行指令', '', plan.prompt_body,
  ];
  if (plan.images.length) {
    lines.push('', bundled ? '## 参考截图' : '## 截图清单', '');
    if (!bundled) lines.push('本任务附带 ' + plan.images.length + ' 张截图，建议导出 ZIP 包发给本地 Agent。', '');
    plan.images.forEach((image, index) => {
      const caption = inline(image.caption || image.file_name);
      lines.push((index + 1) + '. **图 ' + (index + 1) + '**：' + caption);
      if (bundled) lines.push('   ![图 ' + (index + 1) + '：' + caption + '](./' + planImagePath(image, index) + ')');
    });
  }
  if (plan.notes.trim()) lines.push('', '## 补充备注 / 验收记录', '', plan.notes);
  return lines.join('\n') + '\n';
}
