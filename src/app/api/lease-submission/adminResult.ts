export function unavailable() {
  return Response.json({error:'未能确认操作结果，请刷新核对或重试。'},{status:503})
}

export function mutationResult(data:unknown,error:{code:string;message:string}|null,operation:string) {
  if (error) {
    if (error.code==='42501') return Response.json({error:'当前身份无权操作。'},{status:403})
    if (/CONFLICT|conflict|ALREADY_ACTIVE|payload_mismatch/.test(error.message))
      return Response.json({error:'记录已经变化，请刷新后重新核对。'},{status:409})
    if (['22023','23514','22P02','P0001','22003','22007','22008'].includes(error.code))
      return Response.json({error:error.message==='submission_period_changed'?'填报季度已切换，请刷新。':'请核对项目、日期、数值和操作原因。'},{status:400})
    return unavailable()
  }
  const row=data as Record<string,unknown>|null
  if (operation==='versions' ? !Array.isArray(data) : operation==='admin-override'
    ? !row?.submitted_at || !Number.isInteger(row.regular_count) || !Number.isInteger(row.future_count)
    : !row?.id || row.record_status!==(operation==='void'?'voided':'active')) return unavailable()
  return Response.json(data,{headers:{'Cache-Control':'private, no-store'}})
}
