# XOSS Recorder v0.2

App Android (Capacitor + Vite + React + TypeScript) que se conecta por Bluetooth a una banda de FC
estándar (XOSS X2 Pro, Polar H10…), graba **FC por segundo + intervalos RR (HRV)** y genera un
archivo **.fit** con mensajes `record`, `hrv`, laps y calorías. Todo queda en el teléfono.

## Novedades v0.2

- **Extracción BLE pasiva ampliada**: FC 8/16 bits, contacto con piel, energía kJ y flags (0x2A37);
  batería (0x2A19); Device Information (0x180A); Running Speed & Cadence (0x2A53) si el firmware
  lo expone; panel de Diagnóstico BLE solo lectura/notificación.
- **Motor fisiológico**: SQI clasificado (contacto, perdidos/dobles, extrasístoles, fuera de
  rango), Poincaré SD1/SD2, índice de Baevsky, Sample Entropy, DFA α1 (VT1≈0.75, VT2≈0.50),
  espectro Lomb-Scargle VLF/LF/HF con frecuencia respiratoria EDR.
- **Entreno**: zonas Z1–Z5 (% FC máx o Karvonen), TRIMP Banister y Edwards, Lap/Descanso con
  HRR 30/60/120 s y constante τ, on-kinetics y deriva cardíaca.
- **Mañana**: banda SWC ±0.5 DE, rango normal ±0.75 DE, media 7d, CV7 y test ortostático
  (2 min tumbado + aviso sonoro + 2 min de pie, ΔFC e índice 30:15).
- **UI OLED oscuro/coral** (tema claro opcional), gráficos Canvas sin librerías, detalle de
  sesión con exportación .fit, .csv científico, RR+UTC, .txt Kubios y .json. Modo demo y
  datos de ejemplo en Ajustes.

## Compilar en GitHub

El workflow `.github/workflows/android-ci.yml` corre con cada push a `main`: tests, typecheck,
build web, `cap add android` y APK debug. Descarga el artefacto **xoss-recorder-apk** desde
Actions, instálalo y acepta los permisos de Bluetooth/dispositivos cercanos.

## Uso

Ponte la banda (se enciende al detectar el pulso) y cierra la app de XOSS: la banda solo
admite una conexión. *Conectar banda* → *Grabar* → *Detener y guardar*. Cada sesión queda en
la lista; *Detalle* abre métricas y exportaciones. Si la app se cierra a mitad de una sesión,
la próxima vez ofrece recuperarla.

## Lectura matutina de HRV (pestaña «Mañana»)

1. Acuéstate boca arriba, relajado, banda húmeda y conectada. Pulsa *Iniciar lectura*.
2. Primero 60 s de estabilización (se descartan), luego 2, 3 o 5 min de medición.
3. Resultado: RMSSD, ln(RMSSD), FC en reposo y % de artefactos. Si la señal es incompleta o
   hay más de 5 % de artefactos, la lectura se marca no válida y no entra en tu línea base.
4. Tras 5 lecturas válidas compara contigo mismo: rango normal = media ± 0.75 DE de tus
   últimas 30 lecturas, más el promedio de 7 días. Es una tendencia personal, no un diagnóstico.
5. *RR para Kubios* exporta los RR crudos en texto (un valor en ms por línea).

## Desarrollo local

```bash
npm install
npm test            # parser BLE, HRV, encoder FIT, sincronización
npm run typecheck
npm run dev         # vista previa web (sin Bluetooth nativo)
npx cap add android && npm run android:sync && npx cap open android
```

## Estructura

- `src/core/` — lógica pura sin dependencias (Node 22 + Vite): `hr.ts`, `hrv.ts`,
  `analytics.ts`, `recorder.ts`, `fit.ts`, `morning.ts`, `sync.ts`, `demo.ts`.
- `src/components/` — `Charts.tsx`, `DiagnosticsSheet.tsx`, `SessionDetailSheet.tsx`,
  `SettingsSheet.tsx`, `Icons.tsx`.
- `src/ble.ts`, `src/storage.ts`, `src/App.tsx`, `src/Morning.tsx`.
- `tools/verify_fit.py` — verificación de CRC y estructura FIT:
  `python3 tools/verify_fit.py archivo.fit`

## Limitaciones conocidas

- Mantiene la pantalla encendida mientras graba; aún no hay servicio en primer plano, así que
  con la pantalla apagada Android puede pausar la grabación.
- El APK es de depuración (firma debug), suficiente para uso personal.

## Mejoras de perfil, energía y gráficas

- El perfil fisiológico permite editar FC máxima (100–240 ppm; admite 210), FC de reposo, edad, peso, estatura, sexo, método de zonas y referencias opcionales VT1/VT2. Los cambios se validan y guardan al pulsar **Guardar perfil**.
- Las gráficas de FC y Poincaré permiten tocar/deslizar sobre la serie para consultar la muestra y sus valores.
- La energía muestra el campo estándar BLE **Energy Expended** cuando la banda lo transmite. Si no lo transmite, la app puede mostrar una estimación basada en FC, peso, edad y sexo, siempre etiquetada como estimada. No equivale a una medición directa.
- Los indicadores principales incluyen ayuda contextual con definición e interpretación. Los umbrales fisiológicos son orientativos y no diagnósticos.
