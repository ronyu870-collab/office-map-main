import { useEffect, useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import { authFetch } from '../adminRequest'
import { type Building, root, useOperation } from './model'
import s from './workspace.module.css'

type Point = [number, number]
type MapInstance = {
  on(name: 'click', cb: (e: { lnglat: { getLng(): number; getLat(): number } }) => void): void
  setCenter(point: Point): void; destroy(): void
}
type Sdk = {
  Map: new (div: HTMLElement, options: object) => MapInstance
  Marker: new (options: object) => { setPosition(p: Point): void }
}
export function Coordinates({ row, dirty }: { row?: Building; dirty: () => void }) {
  const [lng, setLng] = useState(String(row?.location_lng ?? ''))
  const [lat, setLat] = useState(String(row?.location_lat ?? ''))
  const [loaded, setLoaded] = useState(false)
  const [span, setSpan] = useState(row?.location_lng ? .012 : .65)
  const node = useRef<HTMLDivElement>(null)
  const live = useRef<{map: MapInstance; marker: InstanceType<Sdk['Marker']>} | null>(null)
  const { busy, error, run } = useOperation()
  const selected = !!lng && !!lat && Math.abs(+lng)<=180 && Math.abs(+lat)<=90
  const x = selected ? Number(lng) : 116.4074
  const y = selected ? Number(lat) : 39.9042
  function pick(a: number, b: number) {
    if (Math.abs(a)>180 || Math.abs(b)>90) return
    dirty(); setLng(a.toFixed(6)); setLat(b.toFixed(6))
  }
  const center = useRef<Point>([x,y])
  const listener = useRef(pick)
  useEffect(() => {
    listener.current = pick
    center.current = [x,y]
    live.current?.map.setCenter([x,y]); live.current?.marker.setPosition([x,y])
  })
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_AMAP_KEY
    if (!key) return
    let active = true
    Object.assign(window, { _AMapSecurityConfig: { securityJsCode: process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE } })
    void import('@amap/amap-jsapi-loader').then(module => module.default.load({ key, version: '2.0' }))
      .then((api: Sdk) => {
        if (!active || !node.current) return
        const point = center.current
        const map = new api.Map(node.current, { center: point, zoom: 15 })
        const marker = new api.Marker({ map, position: point })
        map.on('click', ({ lnglat }) => listener.current(lnglat.getLng(), lnglat.getLat()))
        live.current = { map, marker }; setLoaded(true)
      }).catch(() => { /* The coordinate grid remains usable without map tiles. */ })
    return () => { active = false; live.current?.map.destroy(); live.current = null }
  }, [])
  return <>
    <div className={s.address}>
      <label>地址<input name="address" defaultValue={row?.address ?? ''} placeholder="道路与门牌号" /></label>
      <button type="button" className={s.secondary} disabled={busy} onClick={event => {
        const form = new FormData(event.currentTarget.form!)
        void run(async () => {
          const params = new URLSearchParams({ address: String(form.get('address')), city: String(form.get('city') || '北京') })
          const result = await authFetch(root + '?' + params)
          pick(result.location_lng, result.location_lat); setSpan(.012)
        })
      }}>{busy ? '正在查询' : '高德定位'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className={s.fields}>
      <label>经度<input name="location_lng" type="number" min="-180" max="180" step="any" required={!row || !!lat} value={lng} onChange={e=>setLng(e.target.value)}/></label>
      <label>纬度<input name="location_lat" type="number" min="-90" max="90" step="any" required={!row || !!lng} value={lat} onChange={e=>setLat(e.target.value)}/></label>
    </div>
    <div className={s.map}>
      <div className={s.tiles} ref={node}/>
      {!loaded && <button className={s.gridMap} aria-label="在坐标网格上选点" type="button" onClick={e=>{
        const rect=e.currentTarget.getBoundingClientRect()
        pick(x + span*((e.clientX-rect.left)/rect.width-.5), y - span*.77*((e.clientY-rect.top)-rect.height/2)/rect.width)
      }}>
        <span>离线坐标网格 · 北向上</span>
        <MapPin size={26} fill={selected ? '#ffd9ad' : 'none'}/>
        <span>中心 {x.toFixed(5)}，{y.toFixed(5)}</span>
      </button>}
    </div>
    {!loaded && <div className={s.actions}>
      <button type="button" disabled={span<=.003} onClick={()=>setSpan(span/3)}>放大</button>
      <button type="button" disabled={span>=2} onClick={()=>setSpan(span*3)}>缩小</button>
      <span>横跨约 {(span*85).toFixed(2)} 公里</span>
    </div>}
  </>
}
