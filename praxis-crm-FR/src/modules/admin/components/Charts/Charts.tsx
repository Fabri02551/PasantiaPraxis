import './Charts.css'

const PALETA = ['#0e9a9e', '#f59e0b', '#7c3aed', '#1B2A4E', '#e94e6b', '#7ed3b2', '#2563eb', '#8a9ab5']

const numero = (n: number) => (Number.isFinite(n) ? n : 0)

/**
 * Etiqueta de eje: `formatValue` suele redondear (conteos), así que con
 * máximos pequeños las fracciones 0.25/0.5/0.75 se repetían en el eje
 * ("0, 0, 1, 1, 1"). Conservamos el decimal solo cuando el formateador lo
 * perdería; para dinero u otros formatos con símbolos se respeta tal cual.
 */
function tickLabel(formatValue: (n: number) => string, v: number): string {
  const texto = formatValue(v)
  if (Number.isInteger(v)) return texto
  if (/^\d+$/.test(texto) && Math.abs(v - Number(texto)) > 0.001) {
    return String(Number(v.toFixed(2)))
  }
  return texto
}

function niceMax(max: number): number {
  if (max <= 0) return 1
  const exp = Math.floor(Math.log10(max))
  const base = Math.pow(10, exp)
  const n = max / base
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
  return step * base
}

function corto(texto: string, max = 18): string {
  const t = (texto || '').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

// ---------------------------------------------------------------------------
// Columnas verticales simples
// ---------------------------------------------------------------------------
export function ColumnChart({
  data,
  color = '#0e9a9e',
  colors,
  height = 190,
  formatValue = (n) => String(Math.round(n)),
  showValues = true,
}: {
  data: { label: string; value: number }[]
  color?: string
  colors?: string[]
  height?: number
  formatValue?: (n: number) => string
  showValues?: boolean
}) {
  const W = 600
  const H = height
  const pad = { top: 22, right: 12, bottom: 30, left: 38 }
  const plotW = W - pad.left - pad.right
  const plotH = H - pad.top - pad.bottom
  const max = niceMax(Math.max(0, ...data.map((d) => numero(d.value))))
  const n = Math.max(1, data.length)
  const slot = plotW / n

  if (data.length === 0) return <p className="chart-empty">Sin datos</p>

  return (
    <div className="chart-svg-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Gráfico de columnas">
        {[0, 0.25, 0.5, 0.75, 1].map((p) => {
          const y = pad.top + plotH - p * plotH
          return (
            <g key={p}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke={p === 0 ? '#dfe5ee' : '#eef2f7'} strokeWidth="1" />
              <text x={pad.left - 7} y={y + 3} textAnchor="end" className="chart-axis-text">
                {tickLabel(formatValue, max * p)}
              </text>
            </g>
          )
        })}
        {data.map((d, i) => {
          const v = numero(d.value)
          const h = max > 0 ? (v / max) * plotH : 0
          const x = pad.left + slot * i + slot / 2
          const bw = Math.min(38, slot * 0.56)
          const y = pad.top + plotH - h
          const fill = colors?.[i % colors.length] ?? color
          return (
            <g key={`${d.label}-${i}`}>
              <rect x={x - bw / 2} y={y} width={bw} height={Math.max(0, h)} rx="5" fill={fill}>
                <title>{`${d.label}: ${formatValue(v)}`}</title>
              </rect>
              {showValues && v > 0 && (
                <text x={x} y={Math.max(12, y - 6)} textAnchor="middle" className="chart-value-text">
                  {formatValue(v)}
                </text>
              )}
              <text x={x} y={H - 9} textAnchor="middle" className="chart-axis-text">
                {corto(d.label, 9)}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Columnas agrupadas (visitas vs ventas, etc.)
// ---------------------------------------------------------------------------
export function GroupedColumnChart({
  labels,
  series,
  height = 210,
  formatValue = (n) => String(Math.round(n)),
}: {
  labels: string[]
  series: { name: string; color: string; values: number[] }[]
  height?: number
  formatValue?: (n: number) => string
}) {
  const W = 600
  const H = height
  const pad = { top: 20, right: 12, bottom: 32, left: 38 }
  const plotW = W - pad.left - pad.right
  const plotH = H - pad.top - pad.bottom
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values.map(numero))))
  const n = Math.max(1, labels.length)
  const slot = plotW / n
  const groupW = Math.min(slot * 0.68, 78)
  const barW = Math.max(5, Math.min(17, groupW / Math.max(1, series.length) - 3))

  if (labels.length === 0) return <p className="chart-empty">Sin datos</p>

  return (
    <div className="chart-block">
      <div className="chart-legend">
        {series.map((s) => (
          <span key={s.name} className="chart-legend-item">
            <i style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
      <div className="chart-svg-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Gráfico de columnas agrupadas">
          {[0, 0.25, 0.5, 0.75, 1].map((p) => {
            const y = pad.top + plotH - p * plotH
            return (
              <g key={p}>
                <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke={p === 0 ? '#dfe5ee' : '#eef2f7'} strokeWidth="1" />
                <text x={pad.left - 7} y={y + 3} textAnchor="end" className="chart-axis-text">
                  {tickLabel(formatValue, max * p)}
                </text>
              </g>
            )
          })}
          {labels.map((label, i) => {
            const center = pad.left + slot * i + slot / 2
            const totalBars = series.length * (barW + 3) - 3
            return (
              <g key={`${label}-${i}`}>
                {series.map((s, si) => {
                  const v = numero(s.values[i] ?? 0)
                  const h = max > 0 ? (v / max) * plotH : 0
                  const x = center - totalBars / 2 + si * (barW + 3)
                  const y = pad.top + plotH - h
                  return (
                    <rect key={s.name} x={x} y={y} width={barW} height={Math.max(0, h)} rx="3" fill={s.color}>
                      <title>{`${label} · ${s.name}: ${formatValue(v)}`}</title>
                    </rect>
                  )
                })}
                <text x={center} y={H - 10} textAnchor="middle" className="chart-axis-text">
                  {corto(label, 10)}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Barras horizontales (rankings)
// ---------------------------------------------------------------------------
export function HorizontalBars({
  data,
  color = '#0e9a9e',
  colores,
  formatValue = (n) => String(Math.round(n)),
  empty = 'Sin datos',
}: {
  data: { label: string; value: number; extra?: string }[]
  color?: string
  colores?: string[]
  formatValue?: (n: number) => string
  empty?: string
}) {
  if (data.length === 0) return <p className="chart-empty">{empty}</p>
  const max = Math.max(1, ...data.map((d) => numero(d.value)))
  return (
    <div className="chart-bars">
      {data.map((d, i) => {
        const c = colores?.[i % colores.length] ?? color
        const pct = Math.max(numero(d.value) > 0 ? 6 : 2, (numero(d.value) / max) * 100)
        return (
          <div key={`${d.label}-${i}`} className="chart-bar-row">
            <div className="chart-bar-label">
              <span title={d.label}>{corto(d.label, 26)}</span>
              {d.extra && <small title={d.extra}>{corto(d.extra, 30)}</small>}
            </div>
            <div className="chart-bar-track">
              <div className="chart-bar-fill" style={{ width: `${pct}%`, background: c }} />
            </div>
            <span className="chart-bar-value">{formatValue(d.value)}</span>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Líneas
// ---------------------------------------------------------------------------
export function LineChart({
  data,
  color = '#0e9a9e',
  height = 190,
  formatValue = (n) => String(Math.round(n)),
}: {
  data: { label: string; value: number }[]
  color?: string
  height?: number
  formatValue?: (n: number) => string
}) {
  const W = 600
  const H = height
  const pad = { top: 22, right: 16, bottom: 30, left: 38 }
  const plotW = W - pad.left - pad.right
  const plotH = H - pad.top - pad.bottom
  const max = niceMax(Math.max(0, ...data.map((d) => numero(d.value))))
  const n = Math.max(1, data.length)
  const x = (i: number) => pad.left + (i * plotW) / Math.max(1, n - 1)
  const y = (v: number) => pad.top + plotH - (numero(v) / max) * plotH
  const puntos = data.map((d, i) => `${x(i)},${y(d.value)}`).join(' ')
  const area = data.length > 1
    ? `${x(0)},${pad.top + plotH} ${puntos} ${x(n - 1)},${pad.top + plotH}`
    : ''

  if (data.length === 0) return <p className="chart-empty">Sin datos</p>

  return (
    <div className="chart-svg-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Gráfico de líneas">
        {[0, 0.5, 1].map((p) => {
          const yy = pad.top + plotH - p * plotH
          return (
            <g key={p}>
              <line x1={pad.left} y1={yy} x2={W - pad.right} y2={yy} stroke={p === 0 ? '#dfe5ee' : '#eef2f7'} strokeWidth="1" />
              <text x={pad.left - 7} y={yy + 3} textAnchor="end" className="chart-axis-text">
                {tickLabel(formatValue, max * p)}
              </text>
            </g>
          )
        })}
        {area && <polygon points={area} fill={color} opacity="0.08" />}
        {data.length > 1 && (
          <polyline points={puntos} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        )}
        {data.map((d, i) => (
          <g key={`${d.label}-${i}`}>
            <circle cx={x(i)} cy={y(d.value)} r="4" fill={color} stroke="#fff" strokeWidth="2">
              <title>{`${d.label}: ${formatValue(d.value)}`}</title>
            </circle>
            <text x={x(i)} y={H - 9} textAnchor="middle" className="chart-axis-text">
              {corto(d.label, 9)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Dona
// ---------------------------------------------------------------------------
export function DonutChart({
  data,
  size = 168,
  thickness = 26,
  centerLabel,
  centerValue,
}: {
  data: { label: string; value: number; color?: string }[]
  size?: number
  thickness?: number
  centerLabel?: string
  centerValue?: string
}) {
  const total = data.reduce((acc, d) => acc + numero(d.value), 0)
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  let offset = 0

  return (
    <div className="chart-donut-wrap">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="chart-donut" role="img" aria-label="Gráfico de dona">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f7" strokeWidth={thickness} />
        {total > 0 && data.map((d, i) => {
          const frac = numero(d.value) / total
          const len = frac * c
          const el = (
            <circle
              key={`${d.label}-${i}`}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={d.color ?? PALETA[i % PALETA.length]}
              strokeWidth={thickness}
              strokeDasharray={`${len} ${Math.max(0, c - len)}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              strokeLinecap="butt"
            >
              <title>{`${d.label}: ${numero(d.value)}`}</title>
            </circle>
          )
          offset += len
          return el
        })}
        <text x="50%" y="47%" textAnchor="middle" className="chart-donut-value">{centerValue ?? total}</text>
        <text x="50%" y="58%" textAnchor="middle" className="chart-donut-label">{centerLabel ?? 'Total'}</text>
      </svg>
      <div className="chart-donut-legend">
        {data.length === 0 ? (
          <span className="chart-empty">Sin datos</span>
        ) : data.map((d, i) => (
          <span key={`${d.label}-${i}`} className="chart-legend-item">
            <i style={{ background: d.color ?? PALETA[i % PALETA.length] }} />
            {corto(d.label, 22)}
            <strong>{total > 0 ? Math.round((numero(d.value) / total) * 100) : 0}%</strong>
          </span>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Combo: columnas + línea (papeletas vs ingresos)
// ---------------------------------------------------------------------------
export function ComboChart({
  labels,
  bars,
  line,
  height = 240,
  barFormat = (n) => String(Math.round(n)),
  lineFormat = (n) => String(Math.round(n)),
}: {
  labels: string[]
  bars: { name: string; color: string; values: number[] }
  line: { name: string; color: string; values: number[] }
  height?: number
  barFormat?: (n: number) => string
  lineFormat?: (n: number) => string
}) {
  const W = 600
  const H = height
  const pad = { top: 24, right: 52, bottom: 32, left: 40 }
  const plotW = W - pad.left - pad.right
  const plotH = H - pad.top - pad.bottom
  const barMax = niceMax(Math.max(0, ...bars.values.map(numero)))
  const lineMax = niceMax(Math.max(0, ...line.values.map(numero)))
  const n = Math.max(1, labels.length)
  const slot = plotW / n
  const bw = Math.min(28, slot * 0.45)
  const x = (i: number) => pad.left + slot * i + slot / 2
  const lineY = (v: number) => pad.top + plotH - (numero(v) / lineMax) * plotH
  const puntos = line.values.map((v, i) => `${x(i)},${lineY(v)}`).join(' ')
  const area = line.values.length > 1
    ? `${x(0)},${pad.top + plotH} ${puntos} ${x(n - 1)},${pad.top + plotH}`
    : ''

  if (labels.length === 0) return <p className="chart-empty">Sin datos</p>

  return (
    <div className="chart-block">
      <div className="chart-legend">
        <span className="chart-legend-item"><i style={{ background: bars.color }} />{bars.name}</span>
        <span className="chart-legend-item"><i style={{ background: line.color }} />{line.name}</span>
      </div>
      <div className="chart-svg-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Gráfico combinado">
          {[0, 0.25, 0.5, 0.75, 1].map((p) => {
            const yy = pad.top + plotH - p * plotH
            return (
              <g key={p}>
                <line x1={pad.left} y1={yy} x2={W - pad.right} y2={yy} stroke={p === 0 ? '#dfe5ee' : '#eef2f7'} strokeWidth="1" />
                <text x={pad.left - 7} y={yy + 3} textAnchor="end" className="chart-axis-text">
                  {tickLabel(barFormat, barMax * p)}
                </text>
                <text x={W - pad.right + 7} y={yy + 3} textAnchor="start" className="chart-axis-text chart-axis-text--right">
                  {tickLabel(lineFormat, lineMax * p)}
                </text>
              </g>
            )
          })}
          {area && <polygon points={area} fill={line.color} opacity="0.07" />}
          {labels.map((label, i) => {
            const v = numero(bars.values[i] ?? 0)
            const h = barMax > 0 ? (v / barMax) * plotH : 0
            return (
              <g key={`${label}-${i}`}>
                <rect x={x(i) - bw / 2} y={pad.top + plotH - h} width={bw} height={Math.max(0, h)} rx="4" fill={bars.color}>
                  <title>{`${label} · ${bars.name}: ${barFormat(v)}`}</title>
                </rect>
                <text x={x(i)} y={H - 10} textAnchor="middle" className="chart-axis-text">{corto(label, 10)}</text>
              </g>
            )
          })}
          {line.values.length > 1 && (
            <polyline points={puntos} fill="none" stroke={line.color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
          )}
          {line.values.map((v, i) => (
            <circle key={i} cx={x(i)} cy={lineY(v)} r="4" fill={line.color} stroke="#fff" strokeWidth="2">
              <title>{`${labels[i]} · ${line.name}: ${lineFormat(v)}`}</title>
            </circle>
          ))}
        </svg>
      </div>
    </div>
  )
}

export { PALETA as CHART_COLORS }
