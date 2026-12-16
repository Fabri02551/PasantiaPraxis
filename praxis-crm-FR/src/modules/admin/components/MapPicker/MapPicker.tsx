import { useEffect } from 'react'
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { COCHABAMBA_COORDS, COCHABAMBA_LABEL } from '../../../core/utils/mapDefaults'

function ClickHandler({ onChange }: { onChange: (c: [number, number]) => void }) {
  useMapEvents({
    click(e) {
      onChange([e.latlng.lat, e.latlng.lng])
    },
  })
  return null
}

function Recenter({ center }: { center: [number, number] }) {
  const map = useMap()
  useEffect(() => {
    map.setView(center as L.LatLngExpression)
  }, [map, center[0], center[1]])
  return null
}

interface Props {
  /** null = sin ubicación guardada -> se MUESTRA Cochabamba pero NO se persiste hasta fijar/tocar */
  coords: [number, number] | null
  onChange: (c: [number, number]) => void
  onClear?: () => void
  height?: number
}

export const MapPicker: React.FC<Props> = ({ coords, onChange, onClear, height = 160 }) => {
  const display: [number, number] = coords ?? COCHABAMBA_COORDS
  const isPreview = coords === null

  return (
    <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid #e8ecf1' }}>
      <MapContainer
        center={display}
        zoom={13}
        scrollWheelZoom={false}
        zoomControl
        style={{ height, width: '100%' }}
      >
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap" />
        <Recenter center={display} />
        <Marker
          position={display}
          draggable
          eventHandlers={{
            dragend: (e) => {
              const latlng = (e.target as L.Marker).getLatLng()
              onChange([latlng.lat, latlng.lng])
            },
          }}
        />
        <ClickHandler onChange={onChange} />
      </MapContainer>
      <div
        style={{
          padding: '6px 8px',
          background: isPreview ? '#f8f9fb' : '#ecfdf5',
          fontSize: 10.5,
          color: isPreview ? '#7e8aa6' : '#065f46',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontWeight: isPreview ? 500 : 700 }}>
          {isPreview
            ? `Sin pin guardado (vista previa: ${COCHABAMBA_LABEL})`
            : `✓ Pin GPS fijado: ${display[0].toFixed(5)}, ${display[1].toFixed(5)}`}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isPreview ? (
            <button
              type="button"
              onClick={() => onChange(COCHABAMBA_COORDS)}
              style={{
                border: '1px solid #cde8e8',
                background: '#fff',
                color: '#0e7c74',
                borderRadius: 6,
                padding: '2px 7px',
                fontSize: 10.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Fijar pin aquí
            </button>
          ) : onClear ? (
            <button
              type="button"
              onClick={onClear}
              style={{
                border: '1px solid #fecaca',
                background: '#fff',
                color: '#b42318',
                borderRadius: 6,
                padding: '2px 7px',
                fontSize: 10.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Quitar pin
            </button>
          ) : (
            <span style={{ color: '#2d9c9c', fontWeight: 600 }}>Click o arrastra el pin</span>
          )}
        </div>
      </div>
    </div>
  )
}
