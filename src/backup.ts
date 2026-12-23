/** Respaldo en un solo archivo. No incluye la clave de intervals.icu. */
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { BACKUP_APP, morningFromRrText, parseBackupJson, safeName, type Backup, type BackupSession, type BackupMorning } from './core/backup.ts';
import { Recorder } from './core/recorder.ts';
import { recorderToFit } from './core/fit.ts';
import { bytesToBase64 } from './core/intervals.ts';
import { listMorning, listSessions, loadSessionPayload, type MorningRecord, type SessionMeta } from './storage.ts';

// Mismas claves que usan storage.ts e intervals.ts
const INDEX = 'xoss_sessions', MORNING = 'xoss_morning', PROFILE = 'xoss_profile', SENT = 'xoss_icu_sent';

const json = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return fallback; }
};
async function read(path: string, encoding?: Encoding): Promise<string | null> {
  try { return (await Filesystem.readFile({ path, directory: Directory.Data, encoding })).data as string; } catch { return null; }
}
const write = (path: string, data: string, encoding?: Encoding) =>
  Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true, encoding });

export async function exportBackup(): Promise<string> {
  const sessions: BackupSession[] = [];
  let missing = 0;
  for (const meta of listSessions()) {
    const payload = await loadSessionPayload(meta);
    const fit = await read(`sessions/${meta.file}`);
    if (!payload && !fit) { missing++; continue; }
    sessions.push({ meta: { ...meta }, payload, fit });
  }
  const morning: BackupMorning[] = [];
  for (const rec of listMorning()) {
    morning.push({ rec: { ...rec }, rr: (await read(`morning/${rec.file}`, Encoding.UTF8)) ?? '' });
  }
  const backup: Backup = {
    app: BACKUP_APP, version: 1, createdMs: Date.now(), sessions, morning,
    profile: json(PROFILE, undefined), icuSent: json(SENT, {})
  };
  const name = `xosspro_respaldo_${new Date().toISOString().slice(0, 10)}.json`;
  const out = await Filesystem.writeFile({ path: name, data: JSON.stringify(backup), directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [out.uri] });
  return `Respaldo con ${sessions.length} sesiones y ${morning.length} lecturas${missing ? ` (${missing} sin archivo)` : ''}.`;
}

/** Fusiona: nunca borra ni sobrescribe lo que ya está en el teléfono. */
export async function importFiles(files: File[]): Promise<string> {
  let added = 0, mornings = 0, skipped = 0;
  const failed: string[] = [];
  for (const f of files) {
    try {
      const text = await f.text();
      let b: Backup;
      if (/_rr.*\.txt$/i.test(f.name)) {
        const m = morningFromRrText(f.name, text);
        if (!m) throw new Error('RR no reconocido');
        b = { app: BACKUP_APP, version: 1, createdMs: 0, sessions: [], morning: [m] };
      } else b = parseBackupJson(text);

      for (const s of b.sessions) {
        const meta = { ...s.meta } as unknown as SessionMeta;
        if (listSessions().some((x) => x.id === meta.id)) { skipped++; continue; }
        meta.file = safeName(meta.file, `xoss_import_${Number(meta.startMs)}.fit`);
        let fit = s.fit;
        if (!fit && s.payload) {
          const p = s.payload;
          const rec = Recorder.from({
            hr: p.hr, rr: p.rr, laps: p.laps, rsc: p.rsc, startMs: meta.startMs,
            endMs: meta.startMs + meta.durSec * 1000, packets: p.hr.length,
            energyKj: meta.energyKj, energySource: meta.energySource
          });
          fit = bytesToBase64(recorderToFit(rec, { sport: meta.sport }));
        }
        await write(`sessions/${meta.file}`, fit!);
        if (s.payload) await write(`sessions/${meta.file}.json`, JSON.stringify(s.payload), Encoding.UTF8);
        localStorage.setItem(INDEX, JSON.stringify([meta, ...listSessions()].sort((a, c) => c.startMs - a.startMs)));
        added++;
      }
      for (const m of b.morning) {
        const rec = { ...m.rec } as unknown as MorningRecord;
        if (listMorning().some((x) => x.id === rec.id)) { skipped++; continue; }
        rec.file = safeName(rec.file, `xoss_morning_${Number(rec.startMs)}_rr.txt`);
        if (m.rr) await write(`morning/${rec.file}`, m.rr, Encoding.UTF8);
        localStorage.setItem(MORNING, JSON.stringify([rec, ...listMorning()].sort((a, c) => c.startMs - a.startMs)));
        mornings++;
      }
      if (b.profile && !localStorage.getItem(PROFILE)) localStorage.setItem(PROFILE, JSON.stringify(b.profile));
      if (b.icuSent) localStorage.setItem(SENT, JSON.stringify({ ...b.icuSent, ...json(SENT, {}) }));
    } catch (e) { failed.push(`${f.name}: ${(e as Error).message}`); }
  }
  return `Importadas ${added} sesiones y ${mornings} lecturas.${skipped ? ` ${skipped} ya existían.` : ''}${failed.length ? ` No se pudo: ${failed.join('; ')}` : ''}`;
}
