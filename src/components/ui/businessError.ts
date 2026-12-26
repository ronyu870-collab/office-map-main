type Failure = {
  message?: unknown
  error?: unknown
  code?: unknown
  field?: unknown
  details?: unknown
  issues?: unknown
  status?: unknown
}

const fieldName = /^[a-zA-Z_][\w.]{0,80}$/

function describe(error: unknown): Failure {
  return error && typeof error === 'object' ? error as Failure : { message: error }
}

/** Return only a field identifier, never the value of a rejected row. */
export function errorField(error: unknown): string | undefined {
  const failure = describe(error)
  if (typeof failure.field === 'string' && fieldName.test(failure.field)) return failure.field
  if (Array.isArray(failure.issues)) {
    const path = failure.issues[0]?.path
    const key = Array.isArray(path) ? path.at(-1) : null
    if (typeof key === 'string' && fieldName.test(key)) return key
  }
  const reasons = [failure.message, failure.error, failure.details].filter(value => typeof value === 'string').join(' ')
  return /(?:column|field)\s+["']([\w.]+)["']|Key \(([\w.]+)\)=/i.exec(reasons)?.slice(1).find(value => value && fieldName.test(value))
}

/** Prefer actionable business messages. Do not expose SQL, stack traces or server HTML. */
export function businessError(error: unknown, fallback = '操作未完成，请稍后重试') {
  const { message, error: reason, status, code } = describe(error)
  const value = typeof reason === 'string' ? reason : typeof message === 'string' ? message : ''
  const detail = String(code ?? '') + ' ' + value
  if (/[\u3400-\u9fff]/.test(value) && value.length <= 300 && !/(?:<[^>]+>|\bat [\w.]+\s*\(|violates .* constraint|\bSQLSTATE\b|\bKey \(|Bearer\s)/i.test(value)) return value
  if (status === 401 || /jwt expired|invalid jwt|unauthenticated/i.test(detail)) return '登录状态已失效，请重新登录后重试'
  if (status === 403 || /42501|permission denied|row.level security|forbidden/i.test(detail)) return '当前账号没有操作权限，请核对权限后重试'
  if (status === 404) return '未找到这条记录，请刷新后核对'
  if (/23505|duplicate key|already exists/i.test(detail)) return '已有相同记录，请核对后再保存'
  if (/23503|foreign key/i.test(detail)) return '有关联数据，请先核对关联记录'
  if (/23502|null value in column|not.null constraint/i.test(detail)) return '必填内容尚未填写，请补全后再保存'
  if (/22001|value too long/i.test(detail)) return '输入内容过长，请缩短后再保存'
  if (/22P02|22003|23514|invalid input syntax|out of range|check constraint/i.test(detail)) return '格式或取值超出允许范围，请核对后再保存'
  if (status === 409 || /conflict|stale version/i.test(detail)) return '记录已发生变化，请刷新后核对再操作'
  if (status === 413) return '文件过大，请减小文件或分批上传'
  if (status === 429) return '操作过于频繁，请稍后重试'
  if (/timeout|timed out|failed to fetch|fetch failed|networkerror|load failed|network request failed/i.test(detail)) return '连接中断，请检查网络后重试'
  if (typeof status === 'number' && status >= 500) return '服务暂时不可用，请稍后刷新核对'
  return fallback
}
