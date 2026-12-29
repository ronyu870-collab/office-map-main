import { useEffect, useRef, useState } from 'react'
import { LocateFixed, MapPin, Minus, Plus } from 'lucide-react'
import { authFetch } from '../adminRequest'
import { type Building, root, useOperation } from './model'
import s from './workspace.module.css'

type Point = [number, number]
type MapInstance = {
  on(name: 'click', cb: (e: { lnglat: { getLng(): number; getLat(): number } }) => void): void
  setCenter(point: Point): void
  resize?: () => void
  destroy(): void
}
type Sdk = {
  Map: new (div: HTMLElement, options: object) => MapInstance
  Marker: new (options: object) => { setPosition(p: Point): void }
}

function coordinateIssue(value: string, label: '经度' | '纬度') {
  if (!value) return ''
  const limit = label === '经度' ? 180 : 90
  const magnitude = Math.abs(Number(value))
  if (!Number.isFinite(magnitude) || magnitude > limit) return label + '应在 −' + limit + ' 到 ' + limit + ' 之间'
  return magnitude < 0.000001 ? label + '的绝对值不能小于 0.000001' : ''
}

export type CoordinateFields = { address: string; lng: string; lat: string }

export function Coordinates({ row, value, onChange, visible = true, disabled, onBusyChange }: {
  row?: Building
  value: CoordinateFields
  onChange: (next: CoordinateFields) => void
  visible?: boolean
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
}) {
  const { lng, lat } = value
  const [loaded, setLoaded] = useState(false)
  const [span, setSpan] = useState(row?.location_lng ? 0.012 : 0.65)
  const [everVisible, setEverVisible] = useState(visible)
  const node = useRef<HTMLDivElement>(null)
  const live = useRef<{ map: MapInstance; marker: InstanceType<Sdk['Marker']> } | null>(null)
  const { busy, error, run } = useOperation()
  const [pointError, setPointError] = useState('')
  const lngError = coordinateIssue(lng, '经度')
  const latError = coordinateIssue(lat, '纬度')
  const selected = !!lng && !!lat && !lngError && !latError

  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])
  const x = selected ? Number(lng) : 116.4074
  const y = selected ? Number(lat) : 39.9042

  if (visible && !everVisible) {
    setEverVisible(true)
  }

  function pick(a: number, b: number, geocoded = false) {
    if (disabled || (busy && !geocoded)) return
    const invalid = coordinateIssue(String(a), '经度') || coordinateIssue(String(b), '纬度')
    setPointError(invalid)
    if (invalid) return
    onChange({ ...value, lng: a.toFixed(6), lat: b.toFixed(6) })
  }

  const center = useRef<Point>([x, y])
  const listener = useRef(pick)

  useEffect(() => {
    listener.current = pick
    center.current = [x, y]
    live.current?.map.setCenter([x, y])
    live.current?.marker.setPosition([x, y])
  })

  useEffect(() => {
    if (!visible) return
    live.current?.map.resize?.()
    live.current?.map.setCenter(center.current)
  }, [visible])

  useEffect(() => {
    if (!everVisible) return
    const key = process.env.NEXT_PUBLIC_AMAP_KEY
    if (!key) return
    let active = true
    Object.assign(window, { _AMapSecurityConfig: { securityJsCode: process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE } })
    void import('@amap/amap-jsapi-loader')
      .then(module => module.default.load({ key, version: '2.0' }))
      .then((api: Sdk) => {
        if (!active || !node.current) return
        const point = center.current
        const map = new api.Map(node.current, { center: point, zoom: 15 })
        const marker = new api.Marker({ map, position: point })
        map.on('click', ({ lnglat }) => listener.current(lnglat.getLng(), lnglat.getLat()))
        live.current = { map, marker }
        setLoaded(true)
      })
      .catch(() => {
        /* The coordinate grid remains usable without map tiles. */
      })
    return () => {
      active = false
      live.current?.map.destroy()
      live.current = null
    }
  }, [everVisible])

  return (
    <div className={s.coordStack}>
      <div className={s.address}>
        <label className={s.fieldLabel}>
          <span>详细地址</span>
          <input name="address" maxLength={300} value={value.address} onChange={e => onChange({ ...value, address: e.target.value })} placeholder="如：朝阳区建国门外大街 1 号" />
        </label>
        <button
          type="button"
          className={s.secondaryBtn}
          disabled={busy}
          onClick={event => {
            const element = event.currentTarget.form!
            const form = new FormData(element)
            const inputs = ['city', 'address', 'location_lng', 'location_lat']
            void run(async () => {
              const params = new URLSearchParams({
                address: String(form.get('address')),
                city: String(form.get('city') || '北京'),
              })
              const result = await authFetch(root + '?' + params)
              if (!element.isConnected) return
              const latest = new FormData(element)
              if (inputs.some(key => latest.get(key) !== form.get(key))) return
              listener.current(result.location_lng, result.location_lat, true)
              setSpan(0.012)
            })
          }}
        >
          <LocateFixed size={15} aria-hidden="true" />
          {busy ? '定位中…' : '高德定位'}
        </button>
      </div>
      {(pointError || error) && <p className={s.alertBanner} role="alert">{pointError || error}</p>}
      <div className={s.fieldGrid2}>
        <label className={s.fieldLabel}>
          <span>经度</span>
          <input
            name="location_lng"
            type="number"
            min="-180"
            max="180"
            step="any"
            required={!row || !!lat}
            value={lng}
            ref={element => { element?.setCustomValidity(lngError) }}
            onChange={e => { setPointError(''); onChange({ ...value, lng: e.target.value }) }}
            placeholder="例如 116.458363"
          />
        </label>
        <label className={s.fieldLabel}>
          <span>纬度</span>
          <input
            name="location_lat"
            type="number"
            min="-90"
            max="90"
            step="any"
            required={!row || !!lng}
            value={lat}
            ref={element => { element?.setCustomValidity(latError) }}
            onChange={e => { setPointError(''); onChange({ ...value, lat: e.target.value }) }}
            placeholder="例如 39.909473"
          />
        </label>
      </div>
      <div className={s.mapFrame}>
        <div className={s.tiles} ref={node} />
        {!loaded && (
          <button
            className={s.gridMap}
            aria-label="在坐标网格上选点"
            type="button"
            onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect()
              pick(
                x + span * ((e.clientX - rect.left) / rect.width - 0.5),
                y - span * 0.77 * ((e.clientY - rect.top) - rect.height / 2) / rect.width,
              )
            }}
          >
            <span className={s.gridBadge}>离线坐标网格 · 北向上</span>
            <MapPin size={26} className={s.gridPin} fill={selected ? '#fde6c4' : 'none'} />
            <span className={s.gridBadge}>中心 {x.toFixed(5)}，{y.toFixed(5)}</span>
          </button>
        )}
      </div>
      {!loaded && (
        <div className={s.gridControls}>
          <button type="button" className={s.ghostBtn} disabled={span <= 0.003} onClick={() => setSpan(span / 3)}>
            <Plus size={14} aria-hidden="true" />放大
          </button>
          <button type="button" className={s.ghostBtn} disabled={span >= 2} onClick={() => setSpan(span * 3)}>
            <Minus size={14} aria-hidden="true" />缩小
          </button>
          <span className={s.mutedMeta}>横跨约 {(span * 85).toFixed(2)} 公里</span>
        </div>
      )}
    </div>
  )
}
