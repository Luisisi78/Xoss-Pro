# XOSS Pro — capacidades y límites

## Lecturas BLE que intenta consumir

| Servicio / característica | Dato | Disponibilidad |
|---|---|---|
| Heart Rate 0x180D / 0x2A37 | FC, contacto, RR y Energy Expended | Estándar; campos opcionales según flags |
| Battery 0x180F / 0x2A19 | Nivel de batería | Opcional |
| Device Information 0x180A | Fabricante, modelo, serial, firmware, hardware | Opcional |
| Running Speed & Cadence 0x1814 / 0x2A53 | Velocidad, cadencia, zancada, distancia | Opcional; normalmente requiere sensor que implemente RSC |

La app no fuerza ni inventa servicios que el dispositivo no anuncie. El inventario BLE se muestra en Diagnóstico.

## Análisis derivados

- HRV: RMSSD, SDNN, pNN50, Poincaré SD1/SD2, DFA α1, espectro LF/HF, EDR respiratoria, SQI y artefactos.
- Entrenamiento: zonas, TRIMP Banister/Edwards, deriva, recuperación HRR y cinética inicial.
- RSC: velocidad/ritmo, cadencia, zancada, distancia medida/integrada y desacoplamiento FC/velocidad.
- Carga: TRIMP móvil de 7/28 días y relación descriptiva aguda/crónica.

## Interpretación responsable

No interpretes un único valor de HRV, DFA, LF/HF o recuperación como diagnóstico o umbral fisiológico confirmado. La referencia personal y la estandarización de las mediciones importan más que una comparación aislada. VT1/VT2 deben introducirse a partir de una prueba o método validado; no se deducen automáticamente del DFA.

## Limitaciones de hardware

Una banda de FC no es un GPS ni un podómetro RSC salvo que anuncie expresamente ese servicio. Sin GPS/RSC no se pueden calcular distancia, ritmo, altitud, desnivel, potencia de carrera ni mapas a partir de FC/RR solamente. Energy Expended BLE es un campo opcional y depende del fabricante; la estimación por FC se identifica como estimada.
