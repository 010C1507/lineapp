import { useEffect, useState } from 'react';
import { api } from '../api';

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [cfg, setCfg] = useState<{ lineLogin: boolean; devLogin: boolean } | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState(new URLSearchParams(location.search).get('login_error'));

  useEffect(() => { api.authConfig().then(setCfg).catch(() => setErr('Cannot reach the server')); }, []);

  const dev = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api.devLogin(name); onLoggedIn(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="login">
      <div className="login-card">
        <img src="/logo.svg" width={72} height={72} alt="" />
        <h1>Chatra</h1>
        <p className="muted">แชทกับเพื่อน กลุ่ม และลูกค้า LINE OA ในที่เดียว</p>
        {err && <div className="error">{err}</div>}
        {cfg?.lineLogin && (
          <a className="btn btn-line" href="/auth/line/login">
            <span className="line-mark">LINE</span> Log in with LINE
          </a>
        )}
        {cfg && !cfg.lineLogin && !cfg.devLogin && (
          <p className="muted small">LINE Login is not configured yet. Set LINE_LOGIN_CHANNEL_ID and LINE_LOGIN_CHANNEL_SECRET in .env.</p>
        )}
        {cfg?.devLogin && (
          <form onSubmit={dev} className="dev-login">
            <div className="divider"><span>development login</span></div>
            <input placeholder="Display name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
            <button className="btn" disabled={!name.trim()}>Enter</button>
          </form>
        )}
      </div>
    </div>
  );
}
