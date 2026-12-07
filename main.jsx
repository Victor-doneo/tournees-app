import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import App from './App'
import { AuthProvider } from './AuthContext'
import './index.css'

// Évite la page blanche : en cas d'erreur d'affichage (ex. ancien navigateur de PDA), on montre le message pour pouvoir le remonter
class ErreurAffichage extends React.Component {
  constructor(p) { super(p); this.state = { erreur: null } }
  static getDerivedStateFromError(erreur) { return { erreur } }
  render() {
    if (!this.state.erreur) return this.props.children
    return (
      <div style={{ padding: 20, fontFamily: 'sans-serif' }}>
        <h3>Un problème d'affichage est survenu</h3>
        <p style={{ fontSize: 13, color: '#6b7280', wordBreak: 'break-word' }}>{String(this.state.erreur && this.state.erreur.message || this.state.erreur)}</p>
        <button onClick={() => window.location.reload()} style={{ padding: '10px 16px', fontSize: 15 }}>Recharger la page</button>
      </div>
    )
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <ErreurAffichage><BrowserRouter>
    <AuthProvider>
      <App />
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            fontFamily: 'DM Sans, sans-serif',
            fontSize: '14px',
            borderRadius: '10px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
          },
          success: { iconTheme: { primary: '#10b981', secondary: 'white' } },
          error: { iconTheme: { primary: '#ef4444', secondary: 'white' } },
        }}
      />
    </AuthProvider>
  </BrowserRouter></ErreurAffichage>
)

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
