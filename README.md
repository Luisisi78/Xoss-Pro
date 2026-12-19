# XOSS Recorder

App Android (Capacitor + Vite + React + TypeScript) que se conecta por Bluetooth a una banda de FC
estándar (XOSS X2 Pro, Polar H10…), graba **FC por segundo + intervalos RR (HRV)** y genera un
archivo **.fit** con mensajes `record` y `hrv`. Todo queda en el teléfono.

## Subir a GitHub y obtener el APK

1. Descomprime el zip y crea un repositorio nuevo en GitHub (vacío).
2. Sube **todo el contenido**, incluida la carpeta oculta `.github`:
   ```bash
   cd xoss-recorder
   git init && git add . && git commit -m "XOSS Recorder"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/xoss-recorder.git
   git push -u origin main
   ```
   Si subes por la web y `.github/workflows/android.yml` no aparece, créalo a mano
   (Add file → Create new file) pegando el contenido de ese archivo.
3. En el repo: pestaña **Actions → Build Android APK**. Corre solo con cada push o con *Run workflow*.
4. Al terminar (unos 5–10 min), abre la ejecución y descarga el artefacto **xoss-recorder-apk**
   (zip con `app-debug.apk`).
5. Pasa el APK al teléfono, instálalo (permite "instalar apps desconocidas") y acepta los permisos
   de Bluetooth/dispositivos cercanos al abrir.

## Uso

- Ponte la banda (se enciende al detectar el pulso) y **cierra la app de XOSS**: la banda solo admite una conexión.
- *Conectar banda* → *Grabar* → *Detener y guardar*. Cada sesión queda en la lista; *Compartir .fit* abre
  el menú de Android (Drive, Strava, correo…).
- Si la app se cierra a mitad de una sesión, la próxima vez ofrece recuperarla.

## Lectura matutina de HRV (pestaña «Mañana»)

La banda mide con electrodos (señal eléctrica), así que sus intervalos RR son más limpios que los de un reloj óptico.

1. Acuéstate boca arriba, relajado, banda húmeda y conectada. Pulsa *Iniciar lectura*.
2. Primero 60 s de estabilización (se descartan), luego 2, 3 o 5 min de medición.
3. Resultado: RMSSD, ln(RMSSD), FC en reposo y % de artefactos. Si la señal es incompleta o hay
   más de 5 % de artefactos, la lectura se marca no válida y no entra en tu línea base.
4. Tras 5 lecturas válidas compara contigo mismo: rango normal = media ± 0.75 DE de tus últimas 30
   lecturas, más el promedio de 7 días. Es una tendencia personal, no un diagnóstico: un día aislado
   dice poco y conviene medir siempre a la misma hora y en la misma postura.
5. *RR para Kubios* exporta los RR crudos en texto (un valor en ms por línea) para analizarlos en Kubios HRV.

## Desarrollo local

```bash
npm install
npm test            # parser BLE, HRV, encoder FIT, sincronización
npm run typecheck
npm run dev         # vista previa web (sin Bluetooth nativo)
npx cap add android && npm run android:sync && npx cap open android
```

## Estructura

- `src/core/` — lógica pura sin dependencias: `hr.ts` (parser 0x2A37), `hrv.ts`, `recorder.ts`,
  `fit.ts` (encoder FIT), `sync.ts` (desfase entre dos series de FC).
- `src/ble.ts`, `src/storage.ts`, `src/App.tsx` — Bluetooth, archivos y UI.
- `tools/verify_fit.py` — verifica CRC y estructura de un .fit: `python3 tools/verify_fit.py archivo.fit`.

## Limitaciones conocidas

- Mantiene la pantalla encendida mientras graba; aún no hay servicio en primer plano, así que con la
  pantalla apagada Android puede pausar la grabación.
- El APK es de depuración (firma debug), suficiente para uso personal.
