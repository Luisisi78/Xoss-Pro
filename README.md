# XOSS Pro v0.6

App Android (Capacitor + Vite + React + TypeScript) que se conecta por Bluetooth a una banda de FC
estándar (XOSS X2 Pro, Polar H10…), graba **FC por segundo + intervalos RR (HRV)** y genera un
archivo **.fit** con mensajes `record`, `hrv`, laps y calorías. Todo queda en el teléfono;
nada se envía a la nube salvo que tú pulses subir a intervals.icu.

Licencia: **MIT** (ver `LICENSE`).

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
build web, `cap add android`, parche del servicio en segundo plano
(`tools/android-background/patch_android.py`), firma estable y APK debug. Descarga el artefacto
**xoss-recorder-apk** desde Actions, instálalo y acepta los permisos de Bluetooth/dispositivos
cercanos.

**Firma estable:** si el repositorio tiene el secreto `XOSS_KEYSTORE_B64` (Settings → Secrets and
variables → Actions, tu keystore en base64), el APK se firma siempre con la misma llave y se
puede actualizar sin desinstalar. Sin el secreto, el workflow avisa y firma con una llave
temporal. No subas el keystore al repositorio.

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
npm test            # parser BLE, HRV, encoder FIT, sincronización, respaldo, intervals.icu
npm run typecheck
npm run dev         # vista previa web (sin Bluetooth nativo)
npx cap add android && npm run android:sync && npx cap open android
```

## Estructura

- `src/core/` — lógica pura sin dependencias (Node 22 + Vite): `hr.ts`, `hrv.ts`,
  `analytics.ts`, `recorder.ts`, `fit.ts`, `fit-import.ts`, `morning.ts`, `sync.ts`,
  `xoss-protocol.ts`, `backup.ts`, `intervals.ts`, `demo.ts`.
- `src/components/` — `Charts.tsx`, `DiagnosticsSheet.tsx`, `SessionDetailSheet.tsx`,
  `SettingsSheet.tsx`, `MemorySyncSheet.tsx`, `BackupCard.tsx`, `IntervalsCard.tsx`,
  `MetricLabel.tsx`, `Icons.tsx`.
- `src/ble.ts`, `src/storage.ts`, `src/xossMemorySync.ts`, `src/nativeBackground.ts`,
  `src/backup.ts`, `src/intervals.ts`, `src/App.tsx`, `src/Morning.tsx`.
- `tools/android-background/` — servicio foreground Android y su parche de instalación.
- `tools/verify_fit.py` — verificación de CRC y estructura FIT:
  `python3 tools/verify_fit.py archivo.fit`

## Limitaciones conocidas

- El servicio en primer plano mantiene el proceso con prioridad elevada, pero las capas de
  ahorro de batería de algunos fabricantes aún pueden interrumpir la grabación con pantalla
  apagada. Comprueba la continuidad tras una prueba real.
- La memoria/escritura XOSS es experimental y no está validada en X2 Pro físico (ver abajo).
- Una banda de FC no mide GPS, altitud, ritmo, potencia, temperatura, lactato ni VO2max; la
  disponibilidad de batería, Device Information y RSC depende del firmware.
- El APK es de depuración (debug), suficiente para uso personal; con el secreto de firma la
  firma es estable entre compilaciones.

## Mejoras de perfil, energía y gráficas

- El perfil fisiológico permite editar FC máxima (100–240 ppm; admite 210), FC de reposo, edad, peso, estatura, sexo, método de zonas y referencias opcionales VT1/VT2. Los cambios se validan y guardan al pulsar **Guardar perfil**.
- Las gráficas de FC y Poincaré permiten tocar/deslizar sobre la serie para consultar la muestra y sus valores.
- La energía muestra el campo estándar BLE **Energy Expended** cuando la banda lo transmite. Si no lo transmite, la app puede mostrar una estimación basada en FC, peso, edad y sexo, siempre etiquetada como estimada. No equivale a una medición directa.
- Los indicadores principales incluyen ayuda contextual con definición e interpretación. Los umbrales fisiológicos son orientativos y no diagnósticos.


## XOSS Pro v0.3 — análisis ampliado

### Datos que se aprovechan del sensor

- **Heart Rate Measurement (0x2A37):** FC de 8/16 bits, indicador de contacto, Energy Expended cuando el firmware lo publica y todos los intervalos RR incluidos en el paquete.
- **RR con tiempo reconstruido:** cada intervalo del paquete recibe una marca temporal aproximada individual, en vez de compartir el timestamp de recepción del paquete. La hora del último intervalo se aproxima a la recepción BLE; no es una marca de tiempo de hardware.
- **Battery Service (0x180F):** lectura y notificaciones de batería si están disponibles.
- **Device Information (0x180A):** fabricante, modelo, firmware y hardware cuando el periférico expone esos campos.
- **Running Speed & Cadence (0x1814):** velocidad, cadencia, zancada y distancia únicamente si el dispositivo anuncia ese servicio y envía mediciones. No se asume que la banda pectoral XOSS X2 Pro lo incluya.

### Nuevos análisis

- Calidad de señal RR, RR limpios, artefactos, SDNN y pNN50.
- Resumen RSC: velocidad, ritmo equivalente, cadencia, zancada y distancia. La distancia se integra por velocidad cuando no existe contador de distancia; se etiqueta como integrada.
- Gráfica táctil de velocidad/cadencia/zancada con consulta puntual.
- Desacoplamiento FC/velocidad entre mitades, solo cuando hay señal RSC suficiente. Es descriptivo y sensible a cambios de terreno/ritmo.
- Carga TRIMP Banister de 7 y 28 días, promedio semanal de 28 días y relación descriptiva aguda/crónica.
- Estimación de energía solo cuando faltan datos BLE y existe edad/peso/sexo en el perfil. La fuente queda etiquetada; no es calorimetría.
- Exportación CSV científico, RR+UTC, Kubios, JSON y FIT conservada.

### Límites reales del XOSS X2 Pro

La app no puede obtener datos que el firmware no transmita. El perfil Bluetooth estándar puede dar FC/RR, contacto y energía, pero la disponibilidad exacta de batería, Device Information y RSC depende del firmware y de los servicios que anuncie el periférico. Una banda pectoral no mide por sí sola GPS, altitud, ritmo, potencia, temperatura, lactato, VO2max ni calorías con precisión metabólica. Para GPS/altitud se necesitaría el teléfono o un reloj; para dinámica de carrera, un sensor RSC compatible.

La app Android incluye un servicio foreground `connectedDevice` con notificación persistente durante las sesiones en vivo. Aun así, las capas de ahorro de batería de algunos fabricantes pueden detener procesos; permite actividad en segundo plano y batería sin restricciones.

### Validación

- 22 pruebas de lógica cubren BLE HR/RR/energía, FIT e importación FIT, protocolo YMODEM/CRC XOSS, HRV, DFA, espectro, RSC, RR timestamping, carga, exportaciones, respaldo e intervals.icu.
- El build Android final se ejecuta en GitHub Actions. Tras subir a `main`, revisa que pasen tests, typecheck, Vite build y `gradle assembleDebug` antes de instalar el APK.


## Rediseño visual XOSS Pro v0.4

- Nueva identidad visual OLED premium con paleta grafito/coral y superficies elevadas.
- Navegación inferior fija: Inicio, Entrenamiento, Historial, Laboratorio y Perfil.
- Dashboard de rendimiento con FC en vivo, métricas fisiológicas y resumen de carga.
- Pantalla de entrenamiento enfocada en la grabación, con controles de sesión y zonas.
- Historial rediseñado con tarjetas de actividad y acceso directo al análisis de cada sesión.
- Laboratorio separado para HRV, DFA α1, Poincaré, espectro y lectura matutina.
- Perfil con resumen fisiológico y acceso a configuración del atleta y diagnóstico BLE.
- Diseño adaptable a móviles Android, con márgenes de área segura y hojas modales optimizadas.

La actualización es principalmente visual y de navegación; conserva la lógica de BLE, almacenamiento, exportaciones y cálculos existentes.


## Grabación en segundo plano y memoria autónoma X2 Pro

### Grabación con el teléfono
Al iniciar una sesión, Android inicia un servicio en primer plano de tipo `connectedDevice` con una notificación persistente. Esto mantiene el proceso de XOSS Pro con prioridad elevada mientras la banda transmite por BLE, incluso con la pantalla apagada. Al detener/guardar la sesión, el servicio se detiene. En algunos fabricantes Android puede ser necesario permitir actividad en segundo plano y batería sin restricciones para XOSS Pro. No fuerces el cierre desde Ajustes > Aplicaciones.

El servicio no sustituye una conexión BLE nativa propia: mantiene el proceso Android activo mientras la conexión BLE de Capacitor entrega las notificaciones a la app. El sistema o las políticas agresivas del fabricante todavía pueden interrumpirla; comprueba la continuidad de la sesión después de una prueba con pantalla apagada.

### Memoria interna del XOSS X2 Pro
La documentación oficial indica que la X2 Pro guarda aproximadamente 48 horas de actividad y permite elegir Auto Mode o Manual Mode desde la app oficial XOSS. Al terminar, hay que volver a conectar el sensor a XOSS para sincronizar y consultar la lista de entrenamientos. Si se supera la capacidad, los datos nuevos sobrescriben los antiguos.

### Importador experimental de memoria FIT
La interfaz de sincronización intenta detectar Nordic UART Service (NUS) y los canales de control/datos usados por el protocolo YMODEM de otros dispositivos XOSS. Consulta el espacio, solicita `filelist.txt` y, como alternativa, `workouts.json`; descarga cada `.fit`, verifica secuencia YMODEM, CRC16/ARC, tamaño y CRC FIT, guarda el original en `Directory.Data/xoss-memory/` e importa FC/RR/laps al historial para su análisis. Los archivos ya importados se omiten por nombre. La escritura/subida experimental se describe al final; no hay borrado remoto.

**Compatibilidad no certificada:** el protocolo público usado como referencia fue probado por su autor en XOSS G+ (ciclocomputador), no en X2 Pro. La documentación del X2 Pro confirma almacenamiento autónomo de FIT y sincronización en la app XOSS, pero no publica los UUID ni el protocolo de transferencia. Por ello, XOSS Pro solo intenta la transferencia si detecta los tres canales NUS esperados; si no están presentes, se detiene sin enviar comandos y muestra el inventario GATT para adaptar el protocolo. La compatibilidad real con el firmware X2P V1.0.81 debe confirmarse con una prueba física.

El importador reconstruye mensajes FIT estándar de frecuencia cardíaca, HRV y laps. Si el archivo del sensor no contiene RR, no inventa HRV: la sesión aparecerá sin esos indicadores. El original descargado se conserva aparte; la sesión de XOSS Pro genera su propio FIT normalizado para análisis/exportación.

La memoria independiente del sensor no debe confundirse con el registro en segundo plano del teléfono: son dos rutas distintas.


### Referencias de protocolo y atribución
- XOSS X2 PRO Instructions for Use: https://help.xoss.co/hc/support/articles/1694686144-x2-pro-support
- `ekspla/xoss_sync` (MIT), referencia pública de YMODEM/NUS en XOSS G+: https://github.com/ekspla/xoss_sync
- La implementación TypeScript de XOSS Pro adapta lectura y escritura YMODEM del proyecto de referencia. La escritura es experimental y no incorpora borrado remoto.

## Respaldo y actualizaciones

*Perfil → Respaldo de datos*: exporta todo a un archivo e impórtalo en otra instalación. Importar no borra ni duplica.

Para actualizar sin desinstalar, crea en GitHub el secreto `XOSS_KEYSTORE_B64` (Settings → Secrets and variables → Actions) con tu keystore en base64. No subas el keystore al repositorio.

## intervals.icu (opcional)

1. En intervals.icu → *Settings*, copia tu clave API (al final de la página).
2. En XOSS Pro → *Perfil* → *intervals.icu*, pégala y pulsa *Conectar cuenta*.
3. Sube una sesión desde *Historial → Analizar sesión*, o una lectura matutina desde su historial.

Nada se envía sin pulsar un botón. La clave se guarda sin cifrar en el almacenamiento privado de la app. Para distribuir la app a terceros, intervals.icu pide OAuth.


## Memoria XOSS: lectura, descarga y escritura experimental

- La selección BLE usa el prefijo amplio `XOSS` y conserva el nombre anunciado real del periférico para identificarlo en el resultado; no se intenta leer la dirección MAC, que Android normalmente oculta a las aplicaciones BLE.
- El parser de recepción trabaja sobre el **flujo de bytes TX**, no sobre notificaciones BLE sueltas: Android puede partir un bloque YMODEM en cualquier byte, y los bytes de handshake (ACK/NAK/'C'/EOT) solo se reconocen entre bloques. Incluye timeout de escritura BLE, reintentos con NAK del bloque inicial, espera a que el firmware arranque su emisor YMODEM y progreso de descarga en bytes.
- La descarga distingue bloques nuevos, repetidos y fuera de secuencia. Si llega de nuevo el bloque anterior (ACK perdido), lo confirma sin añadirlo dos veces; los bloques inválidos o futuros reciben NAK y se cancelan tras reintentos limitados.
- `Leer archivos` consulta `filelist.txt` / `workouts.json`; se puede leer un archivo y descargarlo con el protocolo YMODEM.
- `Subir archivo local` implementa `FILE_SEND` + YMODEM con bloque inicial, bloques de datos, ACK/NAK y handshake EOT.
- El editor integrado permite modificar archivos de texto `.json`, `.txt`, `.cfg` e `.ini` recuperados del sensor y volver a subirlos. Los FIT/binarios no se convierten a texto: deben subirse como archivos completos.
- No se implementa borrado remoto. La subida y modificación pueden reemplazar un archivo con el mismo nombre, por lo que se solicita confirmación antes de enviar una modificación.
- **Advertencia:** el protocolo de escritura está documentado en XOSS Sync para XOSS G+; no está validado físicamente con XOSS X2 Pro ni con firmware X2P V1.0.81. No subir archivos de sistema/configuración críticos hasta probar con un archivo prescindible y disponer de una copia. Si el firmware no expone NUS compatible, la aplicación se detiene sin enviar comandos.
