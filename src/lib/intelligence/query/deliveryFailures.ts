export const deliveryFailureMessages = {
  sign_in: '登录已失效。请重新登录后，从本人的查询历史打开原结果。',
  access_denied: '当前会话无权访问这份结果。请用具有查询和相应操作权限的本人账号打开。',
  changed: '原请求状态已更新。请再次选择“检查状态并恢复结果”，或从历史打开最新结果。',
  not_ready: '原结果尚未就绪。请稍后检查状态，恢复后再下载。',
  scope_limit: '所选内容超出文件容量。请减少行数或列数，或拆成数份导出。',
  csv_alternative: '所选内容超出 Excel 规格。请缩小筛选范围，或改用 CSV 下载。',
  selection_invalid: '所选行列已不适用。请打开原结果，重新选择要导出的行列。',
  unsupported: '当前结果不支持所选格式或图表。请从结果页面选择可用的选项。',
  unavailable: '结果服务暂时不可用。请稍后从当前结果或历史记录继续操作。',
  network: '网络连接未完成。请在连接恢复后，从当前结果或历史记录继续操作。',
  verification_failed: '下载校验失败。请从查询历史重新打开原结果，再下载文件。',
} as const;

export type DeliveryFailure = keyof typeof deliveryFailureMessages;
