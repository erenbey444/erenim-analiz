import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
class ErrorBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() { return this.state.error ? <main className="v2-fatal"><h1>Futbol görünümü açılamadı</h1><p>Sayfayı yeniden yükleyin. Üretim servislerinde değişiklik yapılmadı.</p><button onClick={() => location.reload()}>Yeniden dene</button></main> : this.props.children; }
}
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App/></ErrorBoundary></StrictMode>);
