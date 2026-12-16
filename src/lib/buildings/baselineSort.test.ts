import { describe,expect,it } from 'vitest'
import * as XLSX from 'xlsx'
import { baselineComparator } from './baselineSort'
import { matchBaseline, readBaseline } from './baselineImport'
import { overviewRows, ownerProgress } from '@/src/components/admin/submissionOverview'

const rows = [
  {id:'a',name:'甲楼',grade:'A',submarket:'CBD',sort_order:2},
  {id:'p',name:'超甲楼',grade:'P',submarket:'CBD',sort_order:1},
  {id:'c',name:'西楼',grade:'A',submarket:'西区',sort_order:1},
  {id:'b',name:'乙楼',grade:'B',submarket:'CBD',sort_order:1},
  {id:'d',name:'园区',grade:'BP',submarket:'CBD',sort_order:1},
  {id:'z',name:'新楼',grade:'P',submarket:'CBD',sort_order:0},
]
describe('quarterly baseline',()=>{
  it('combines P/A, uses A market configuration and does not promote an old zero',()=>{
    const sort = baselineComparator({A:['西区','CBD'],P:['CBD','西区'],B:['CBD'],BP:['CBD']})
    expect([...rows].reverse().sort(sort).map(b=>b.id)).toEqual(['c','p','a','z','b','d'])
  })
  it('matches pasted rows, rejects ambiguity and duplicate entries, keeps within-group order',async()=>{
    const extra = {...rows[0],id:'x',submarket:'西区'}
    const sheets = await readBaseline('楼宇名称\t商圈\n超甲楼\tCBD\n甲楼\tCBD\n甲楼\n甲楼\tCBD\n遗漏\tCBD')
    const preview = matchBaseline(sheets,[...rows,extra])
    expect(preview.groups).toEqual([{grade_group:'A',submarket:'CBD',ordered_building_ids:['p','a'],expectedOrderedIds:['p','a','z']}])
    expect(preview.unmatched).toHaveLength(3)
  })
  it.each(['csv','xlsx'] as const)('reads an actual %s file before grouping',async ext=>{
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['项目名称'],['园区'],['甲楼'],['超甲楼']]),'研究部')
    const data = XLSX.write(book,{type:'array',bookType:ext})
    const file = new File([data],'顺序表.'+ext)
    // jsdom's File lacks Blob.text/arrayBuffer in older CI images.
    Object.assign(file,{arrayBuffer:async()=>data,text:async()=>new TextDecoder().decode(data)})
    const preview = matchBaseline(await readBaseline(file),rows)
    expect(preview.groups.map(g=>g.ordered_building_ids)).toEqual([['d'],['a','p']])
    expect(preview.groups.map(g=>g.expectedOrderedIds)).toEqual([['d'],['p','a','z']])
  })
  it('counts admin edits once toward the assigned owner and keeps prior-owner history separate',()=>{
    const projects = rows.slice(0,3)
    const assigned = projects.map(b=>({user_id:'editor',id:b.id}))
    const admin = {id:'a',user_id:'admin',owner_user_id:'editor'}
    const result = overviewRows(projects,assigned,[admin,admin,{id:'p',user_id:'old'}],[],'future',2026,4,new Set(['editor']))
    expect(ownerProgress(result)).toEqual([{id:'editor',total:3,completed:1,rate:33}])
    expect(result.map(r=>r.status)).toEqual(['submitted','submitted','untouched'])
  })
})

it('applies the same configured order to quarterly workbook sources',async()=>{
  const {buildReport} = await import('@/src/components/admin/quarterly-report/model')
  const {DEFAULT_SYSTEM_CONFIG} = await import('@/src/lib/system-config/defaults')
  const config = {...DEFAULT_SYSTEM_CONFIG,submarket_order:{...DEFAULT_SYSTEM_CONFIG.submarket_order,A:['西区','CBD']}}
  const report = buildReport({buildings:rows,users:[],period:{year:2026,quarter:4},capturedAt:'2026-12-15',previousMetrics:[],
    submissions:rows.map(b=>({id:b.id,building_id:b.id,record_year:2026,record_quarter:4,created_at:'2026-12-15'}))},config)
  for (const details of [report.raw,report.latest]) expect(details.map(r=>r.source.building_id)).toEqual(['c','p','a','z','b','d'])
})
