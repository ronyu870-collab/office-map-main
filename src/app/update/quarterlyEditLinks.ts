type Period = {year:number; quarter:number}
type Params = Pick<URLSearchParams,'get'>

export function readEditPeriod(params:Params, returning=false): Period | null {
  const year = Number(params.get(returning ? 'returnYear' : 'year'))
  const quarter = Number(params.get(returning ? 'returnQuarter' : 'quarter'))
  return Number.isInteger(year) && year >= 2000 && year <= 2100 && Number.isInteger(quarter) && quarter >= 1 && quarter <= 4
    ? {year,quarter} : null
}

function adminPath(period:Period | null, tab:string) {
  const query = new URLSearchParams({section:'submissions',tab})
  if (period) {
    query.set('returnYear',String(period.year))
    query.set('returnQuarter',String(period.quarter))
  }
  return '/admin?' + query
}

export function directEdit(id:string, period:Period, tab='review') {
  const year=String(period.year), quarter=String(period.quarter)
  return '/update?' + new URLSearchParams({mode:'all',buildingId:id,year,quarter,
    returnYear:year,returnQuarter:quarter,returnTo:adminPath(period,tab)})
}

export function editReturnPath(params:Params) {
  const back = params.get('returnTo')
  if (!back?.startsWith('/admin?')) return '/admin?section=submissions'
  const target = new URLSearchParams(back.slice(7))
  if (target.get('section') !== 'submissions') return '/admin?section=submissions'
  const period = readEditPeriod(params,true) ?? readEditPeriod(target,true) ?? readEditPeriod(params)
  return adminPath(period, target.get('tab') === 'overview' ? 'overview' : 'review')
}
