# Plan por fases

| Fase | Trabajo y artefactos entregables | Avance |
|---|---|---|
| F0 · Confirmar bases | Crear ADR de backend y distribución. Anclar tag/commit real, inventariar assets y verificar bytes/procedencia. Probar en Linux ARM64 la versión, ayuda y dependencias ELF sin credenciales. Revisar CLI de PRoot-Distro del paquete real, sintaxis, OCI, extractor y scope. Medir bytes y disco. | A01 en prototipo reproducible. Si eliges otro candidato, conserva el informe y repite F0. |
| F1 · Contrato y bootstrap | Añadir install.sh, detector sin efectos en plan, analizador seguro, dependencia mínima, códigos de error y lock. Estructurar `install/`, `launcher/`, `manifests/`, `docs/` y pruebas. Crear adaptador y fixtures. | A02 y A03 en integración con dobles. Fallos de origen y de plataforma visibles. |
| F2 · Staging y ciclo de vida | Construir invitado, fijar procedencia, implementar estado, canario de salud, actualización, rollback y uninstall. Preservar estado de usuario y directorios ajenos. | A03, A05 y A08 con llamadas reales en entornos temporales. |
| F3 · Carpetas y agente | Implementar launcher, política, estado privado, manejo de TTY y logs redactados. Probar repos sintéticos, ruta elegida y archivos persistentes. Testear con proveedor local emulado y comportamiento de herramientas. | A04, A06 y A07 en Linux controlado o fixture de backend y plan equivalente para Android. |
| F4 · Android de laboratorio | Ejecutar matriz de dispositivo emulado y físico desechable, en canal oficial. Repetir con mismos artefactos en equipo independiente. Documentar perfil exacto, consultas de rendimiento y diagnóstico. | A01–A08 en las capas aplicables con mínimo un perfil Android físico y una repetición limpia en Android arm64 desechable. A09 si aplica. |
| F5 · Distribución reproducible | Repetición de release desde CI confiable, auditoría de permisos, SBOM, hashes, manifiesto, recuperación, notas de soporte, bootstrap y guía de inicio. Publicación sujeta a autorización. | A10, aprobación de la publicación y paquete final. Si falta Android o autorización, dejar una candidata local con estado preciso por criterio. |

En todas las fases, registra el estado `NOT_RUN`, `PASS`, `FAIL` o `BLOCKED` por criterio y capa. No borres la evidencia anterior cuando un caso se corrija. Se puede avanzar en tareas independientes de una fase con una dependencia pendiente, sin convertirla en aprobada. Usa la plantilla de decisiones y las razones de errores estables del contrato.

## Corrientes de trabajo independiente

- Construcción y verificación del artefacto pueden avanzar en CI mientras se prepara el laboratorio.
- Directorios y rollback pueden probarse con un backend sintético hasta tener un ejecutable real.
- Si falla PRoot en PTY, TUI o watchers, congela una reproducción benigna mínima y documenta el resultado. Compara otra revisión oficial fija o un backend nativo reproducible autorizado. No sustituyas automáticamente la versión ni omitas el criterio.
