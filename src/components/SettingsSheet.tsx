import type { AthleteProfile } from '../core/analytics.ts';
import { IconClose, IconSpark, IconTrash } from './Icons.tsx';

export default function SettingsSheet({
  open, onClose, profile, onProfileChange, theme, onThemeChange, isDemo, onToggleDemo, onLoadSampleData, onClearAll
}: {
  open: boolean; onClose: () => void; profile: AthleteProfile;
  onProfileChange: (p: AthleteProfile) => void;
  theme: 'dark' | 'light'; onThemeChange: (t: 'dark' | 'light') => void;
  isDemo: boolean; onToggleDemo: () => void;
  onLoadSampleData: () => void; onClearAll: () => void;
}) {
  if (!open) return null;
  const set = (patch: Partial<AthleteProfile>) => onProfileChange({ ...profile, ...patch });
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ajustes">
        <div className="sheet-head">
          <div>
            <h3>Ajustes y perfil fisiológico</h3>
            <p className="mut">Personaliza zonas Z1–Z5 y TRIMP de Banister</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><IconClose /></button>
        </div>
        <label className="field">FC máxima (ppm)
          <input type="number" min={120} max={230} value={profile.hrMax}
            onChange={(e) => set({ hrMax: Number(e.target.value) || profile.hrMax })} />
        </label>
        <label className="field">FC en reposo (ppm)
          <input type="number" min={30} max={100} value={profile.hrRest}
            onChange={(e) => set({ hrRest: Number(e.target.value) || profile.hrRest })} />
        </label>
        <label className="field">Sexo (coeficiente Banister)
          <select value={profile.sex} onChange={(e) => set({ sex: e.target.value as AthleteProfile['sex'] })}>
            <option value="male">Masculino</option><option value="female">Femenino</option>
          </select>
        </label>
        <label className="field">Método de zonas
          <select value={profile.zoneMethod} onChange={(e) => set({ zoneMethod: e.target.value as AthleteProfile['zoneMethod'] })}>
            <option value="pctMax">% FC máx</option><option value="karvonen">Karvonen (reserva)</option>
          </select>
        </label>
        <label className="field">Tema
          <select value={theme} onChange={(e) => onThemeChange(e.target.value as 'dark' | 'light')}>
            <option value="dark">OLED oscuro</option><option value="light">Claro</option>
          </select>
        </label>
        <div className="row">
          <button className="sec" onClick={onToggleDemo}><IconSpark /> {isDemo ? 'Salir de demo' : 'Modo demo'}</button>
          <button className="sec" onClick={onLoadSampleData}>Datos de ejemplo</button>
        </div>
        <div className="row">
          <button className="danger" onClick={onClearAll}><IconTrash /> Borrar sesiones e historial</button>
        </div>
      </div>
    </div>
  );
}
