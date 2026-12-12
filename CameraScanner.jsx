import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'

// Scan par la caméra du téléphone (flux vidéo en continu). onScan(code) est appelé pour chaque code lu (même code ignoré pendant 2,5 s).
export default function CameraScanner({ onScan, onClose }) {
  const videoRef = useRef(null)
  const [err, setErr] = useState('')
  const [dernier, setDernier] = useState('')
  const cb = useRef(onScan); cb.current = onScan

  useEffect(() => {
    let controls = null, stop = false
    const vus = new Map()
    ;(async () => {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
        const hints = new Map()
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.ITF, BarcodeFormat.CODE_93, BarcodeFormat.CODABAR, BarcodeFormat.DATA_MATRIX, BarcodeFormat.QR_CODE])
        hints.set(DecodeHintType.TRY_HARDER, true)
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 })
        controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } }, videoRef.current, (result) => {
          if (!result || stop) return
          const code = String(result.getText() || '').trim()
          if (code.length < 5) return
          const now = Date.now()
          if (vus.get(code) && now - vus.get(code) < 2500) return
          vus.set(code, now)
          setDernier(code)
          if (navigator.vibrate) navigator.vibrate(60)
          cb.current(code)
        })
      } catch (e) {
        setErr(e?.name === 'NotAllowedError' ? "Accès à la caméra refusé : autorise la caméra dans les réglages du navigateur." : `Caméra indisponible (${e?.message || e}). Le site doit être ouvert en https.`)
      }
    })()
    return () => { stop = true; try { controls?.stop() } catch {} }
  }, [])

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', color: '#fff' }}>
        <div style={{ fontWeight: 700 }}>Scan caméra</div>
        <button onClick={onClose} style={{ background: 'rgba(255,255,255,.15)', border: 0, color: '#fff', borderRadius: 8, padding: '6px 10px', display: 'flex', alignItems: 'center', gap: 6 }}><X size={16} /> Fermer</button>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <video ref={videoRef} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        <div style={{ position: 'absolute', left: '8%', right: '8%', top: '35%', height: '22%', border: '2px solid #22c55e', borderRadius: 10, boxShadow: '0 0 0 9999px rgba(0,0,0,.35)', pointerEvents: 'none' }} />
      </div>
      <div style={{ padding: 14, color: '#fff', textAlign: 'center', fontSize: 14, minHeight: 48 }}>
        {err ? <span style={{ color: '#fca5a5' }}>{err}</span> : dernier ? <>Dernier code lu : <b>{dernier}</b></> : "Place l'étiquette dans le cadre vert"}
      </div>
    </div>
  )
}
