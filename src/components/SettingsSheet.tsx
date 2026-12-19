import { useEffect, useState } from 'react';
import type { AthleteProfile } from '../core/analytics.ts';
import { IconClose, IconSpark, IconTrash } from './Icons.tsx';

function Help({ title, children }: { title: string; children: string }) {
  return <details className="metric-help"><summary aria-label={`Información: ${title}`} title={`Información: ${title}`}>ⓘ</summary><div><b>{title}</b><p>{children}</p></div></details>;
}

export default function SettingsSheet({
  open, onClose, profile, onProfileChange, theme, onThemeChange, isDemo, onToggleDemo, onLoadSampleData, onClearAll
}: {
  open: boolean; onClose: () => void; profile: AthleteProfile;
  onProfileChange: (p: AthleteProfile) => void;
  theme: 'dark' | 'light'; onThemeChange: (t: 'dark' | 'light') => void;
  isDemo: boolean; onToggleDemo: () => void;
  onLoadSampleData: () => void; onClearAll: () => void;
}) {
  const [draft, setDraft] = useState<AthleteProfile>(profile);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setDraft(profile); setError(''); } }, [open, profile]);
  if (!open) return null;
  const set = (patch: Partial<AthleteProfile>) => setDraft((p) => ({ ...p, ...patch }));
  const num = (key: keyof AthleteProfile, value: string) => set({ [key]: value === '' ? 0 : Number(value) } as Partial<AthleteProfile>);
  const save = () => {
    if (!Number.isFinite(draft.hrMax) || draft.hrMax < 100 || draft.hrMax > 240) return setError('La FC máxima debe estar entre 100 y 240 ppm.');
    if (!Number.isFinite(draft.hrRest) || draft.hrRest < 25 || draft.hrRest >= draft.hrMax) return setError('La FC en reposo debe ser mayor de 25 y menor que la FC máxima.');
    if (draft.weightKg != null && (draft.weightKg < 25 || draft.weightKg > 250)) return setError('Revisa el peso (25–250 kg).');
    onProfileChange(draft); onClose();
  };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ajustes y perfil fisiológico">
        <div className="sheet-head"><div><h3>Ajustes y perfil fisiológico</h3><p className="mut">Configura tus datos para zonas, TRIMP y estimaciones.</p></div><button className="icon-btn" onClick={onClose} aria-label="Cerrar"><IconClose /></button></div>
        <div className="field-help"><label className="field">FC máxima (ppm)<input type="number" inputMode="numeric" min={100} max={240} step={1} value={draft.hrMax} onChange={(e) => num('hrMax', e.target.value)} /></label><Help title="Frecuencia cardíaca máxima" children="El valor más alto alcanzable. Se usa para calcular zonas y TRIMP. Introduce tu valor medido; 210 ppm es válido. No se limita a fórmulas por edad." /></div>
        <div className="field-help"><label className="field">FC en reposo (ppm)<input type="number" inputMode="numeric" min={25} max={150} step={1} value={draft.hrRest} onChange={(e) => num('hrRest', e.target.value)} /></label><Help title="Frecuencia cardíaca en reposo" children="Mídela en condiciones similares, idealmente al despertar. Es la base del método Karvonen y del cálculo de reserva cardíaca." /></div>
        <div className="field-help"><label className="field">Edad (años)<input type="number" min={10} max={100} value={draft.age ?? ''} onChange={(e) => num('age', e.target.value)} /></label><Help title="Edad" children="Dato descriptivo del perfil. No sustituye una FC máxima medida ni modifica las zonas actuales." /></div>
        <div className="field-help"><label className="field">Peso (kg)<input type="number" min={25} max={250} step="0.1" value={draft.weightKg ?? ''} onChange={(e) => num('weightKg', e.target.value)} /></label><Help title="Peso corporal" children="Se utiliza como dato de perfil y puede alimentar futuras estimaciones energéticas. La energía medida por la banda tiene prioridad." /></div>
        <div className="field-help"><label className="field">Estatura (cm)<input type="number" min={100} max={230} value={draft.heightCm ?? ''} onChange={(e) => num('heightCm', e.target.value)} /></label><Help title="Estatura" children="Dato antropométrico del perfil; no altera por sí solo la estimación de zonas ni TRIMP." /></div>
        <div className="field-help"><label className="field">Sexo (coeficiente Banister)<select value={draft.sex} onChange={(e) => set({ sex: e.target.value as AthleteProfile['sex'] })}><option value="male">Masculino</option><option value="female">Femenino</option></select></label><Help title="Coeficiente Banister" children="Selecciona el coeficiente de la fórmula TRIMP de Banister. Es una aproximación poblacional, no una medición individual." /></div>
        <div className="field-help"><label className="field">Método de zonas<select value={draft.zoneMethod} onChange={(e) => set({ zoneMethod: e.target.value as AthleteProfile['zoneMethod'] })}><option value="pctMax">Porcentaje de FC máxima</option><option value="karvonen">Karvonen (reserva cardíaca)</option></select></label><Help title="Método de zonas" children="% FCmáx calcula cada zona como porcentaje de tu máxima. Karvonen aplica el porcentaje a la reserva (FCmáx − FC reposo) y suma la FC de reposo." /></div>
        <div className="field-help"><label className="field">VT1 estimado (ppm, opcional)<input type="number" min={80} max={230} value={draft.vt1Hr ?? ''} placeholder="Sin configurar" onChange={(e) => set({ vt1Hr: e.target.value === '' ? null : Number(e.target.value) })} /></label><Help title="VT1" children="Frecuencia cardíaca aproximada del primer umbral ventilatorio. Si la conoces por prueba, guárdala aquí como referencia; no cambia automáticamente las zonas estándar." /></div>
        <div className="field-help"><label className="field">VT2 estimado (ppm, opcional)<input type="number" min={80} max={240} value={draft.vt2Hr ?? ''} placeholder="Sin configurar" onChange={(e) => set({ vt2Hr: e.target.value === '' ? null : Number(e.target.value) })} /></label><Help title="VT2" children="Frecuencia cardíaca aproximada del segundo umbral ventilatorio. Idealmente procede de una prueba fisiológica; no debe inferirse solo de DFA α1." /></div>
        {error && <p className="error-text">{error}</p>}
        <div className="row"><button onClick={save}>Guardar perfil</button><button className="sec" onClick={() => { setDraft(profile); setError(''); }}>Restablecer cambios</button></div>
        <div className="field-help"><label className="field">Tema<select value={theme} onChange={(e) => onThemeChange(e.target.value as 'dark' | 'light')}><option value="dark">OLED oscuro</option><option value="light">Claro</option></select></label><Help title="Tema visual" children="Cambia únicamente la apariencia de la aplicación." /></div>
        <div className="row"><button className="sec" onClick={onToggleDemo}><IconSpark /> {isDemo ? 'Salir de demo' : 'Modo demo'}</button><button className="sec" onClick={onLoadSampleData}>Datos de ejemplo</button></div>
        <div className="row"><button className="danger" onClick={onClearAll}><IconTrash /> Borrar sesiones e historial</button></div>
      </div>
    </div>
  );
}
