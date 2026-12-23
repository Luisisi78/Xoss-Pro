# XOSS Pro — capacidades y límites

Licencia MIT (ver `LICENSE`).

## Lecturas BLE que intenta consumir

| Servicio / característica | Dato | Disponibilidad |
|---|---|---|
| Heart Rate 0x180D / 0x2A37 | FC, contacto, RR y Energy Expended | Estándar; campos opcionales según flags |
| Battery 0x180F / 0x2A19 | Nivel de batería | Opcional |
| Device Information 0x180A | Fabricante, modelo, serial, firmware, hardware | Opcional |
| Running Speed & Cadence 0x1814 / 0x2A53 | Velocidad, cadencia, zancada, distancia | Opcional; normalmente requiere sensor que implemente RSC |
| Nordic UART Service (NUS) | Memoria interna XOSS por YMODEM | Experimental; solo si el firmware expone los canales esperados |

La app no fuerza ni inventa servicios que el dispositivo no anuncie. El inventario BLE se muestra en Diagnóstico.

## Análisis derivados

- HRV: RMSSD, SDNN, pNN50, Poincaré SD1/SD2, Baevsky, Sample Entropy, DFA α1, espectro LF/HF, EDR respiratoria, SQI y artefactos.
- Entrenamiento: zonas, TRIMP Banister/Edwards, deriva, recuperación HRR, cinética inicial y desacoplamiento FC/velocidad.
- RSC: velocidad/ritmo, cadencia, zancada, distancia medida/integrada.
- Carga: TRIMP móvil de 7/28 días y relación descriptiva aguda/crónica.
- Mañana: línea base personal, SWC, CV7 y test ortostático.

## Funciones de la app

- Grabación en vivo con servicio foreground Android `connectedDevice` y notificación persistente, también con pantalla apagada.
- Exportación por sesión: FIT, CSV científico, RR+UTC, TXT Kubios y JSON.
- Respaldo completo exportar/importar (importar no borra ni duplica).
- intervals.icu opcional: subida manual de sesiones y lecturas matutinas. Nada se envía sin pulsar un botón; la clave API se guarda sin cifrar en el almacenamiento privado de la app.
- Memoria XOSS experimental: listar, leer y descargar archivos FIT del sensor (YMODEM con verificación CRC), subir archivos y editar texto `.json/.txt/.cfg/.ini` con confirmación previa. Sin borrado remoto.
- APK con firma estable si el repositorio tiene el secreto `XOSS_KEYSTORE_B64`: actualizable sin desinstalar.

## Interpretación responsable

No interpretes un único valor de HRV, DFA, LF/HF o recuperación como diagnóstico o umbral fisiológico confirmado. La referencia personal y la estandarización de las mediciones importan más que una comparación aislada. VT1/VT2 deben introducirse a partir de una prueba o método validado; no se deducen automáticamente del DFA.

## Limitaciones reales

- Una banda de FC no es un GPS ni un podómetro RSC salvo que anuncie expresamente ese servicio. Sin GPS/RSC no se pueden calcular distancia, ritmo, altitud, desnivel, potencia de carrera ni mapas a partir de FC/RR solamente. Energy Expended BLE es un campo opcional y depende del fabricante; la estimación por FC se identifica como estimada.
- La memoria/escritura XOSS sigue el protocolo público probado en XOSS G+, **no está validada físicamente en X2 Pro ni en firmware X2P V1.0.81**. Si el firmware no expone NUS compatible, la app se detiene sin enviar comandos.
- El servicio en primer plano reduce, pero no elimina, interrupciones por ahorro de batería de algunos fabricantes.
- El APK es de depuración (debug), pensado para uso personal.
