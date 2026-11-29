# Registro de decisiones y alcance

| Decisión | Estado inicial | Condición que cambiaría la decisión |
|---|---|---|
| D01 · PRoot Debian/glibc como backend inicial | Propuesto para el MVP de laboratorio. | Asset Bionic upstream con soporte explícito, verificaciones y suite Android aprobada, o fallo reproducible de PRoot en capacidad obligatoria. |
| D02 · Empezar con v2.4.2 | Candidato documental con assets y hashes observados. | Se revoca el release, falla integridad o un criterio obligatorio requiere otra etiqueta. Repite evidencia del asset nuevo. |
| D03 · F-Droid y ARM64 en perfil de inicio | Objetivo de QA. | Extender por cada canal, API, tamaño de página y userland comprobados. Una incompatibilidad puede reducir perfil y queda documentada. |
| D04 · Proyectos privados con bind individual | Diseño por defecto. | Si el bind o tiempo de revalidación falla en un perfil, prueba flujo de copia privada con comparación explícita antes de cambiar el contrato público. |
| D05 · CLI/TUI, sin daemon persistente | Diseño por defecto. | Servicio explícito fuera del MVP solo con alcance, autenticación, pruebas de red y aprobación. |
| D06 · Almacenamiento compartido opcional | A09 pendiente fuera de base. | Probar importación/exportación explícitas por canal Android antes de ofrecer. |
| D07 · Bootstrap guardado y verificado | Diseño de distribución. | Atajo remoto solo si conserva un ancla verificable previa a cualquier ejecución. |
| D08 · Shell del agente con aprobación puntual por defecto | Decidido por el usuario el 2026-11-28; sustituye a «denegada por defecto». Perfil en `guest/supervised-config.json`. Comprobado contra el esquema y las reglas publicadas de OpenCode v2; la prueba de comportamiento con el invitado ARM64 sigue pendiente (ver `evidencia/PERFIL-SUPERVISADO.md`). | Volver a `deny` si una aprobación puntual no se puede acotar, si OpenCode cambia el esquema de `permissions`/`policies` o si la prueba de comportamiento en ARM64 falla. |
| D09 · Instalación local en el teléfono (`install.sh --local`) | Decidido por el usuario el 2026-11-28 para poder usar OpenCode sin esperar a una distribución firmada. Camino independiente de `PRODUCTION`, que sigue cerrado. Verifica en el teléfono el SHA-256 del binario oficial y usa un Debian fijado por digest. No hay firma de distribución ni reversión por slots. Ver `evidencia/INSTALACION-LOCAL.md`. | Retirarlo cuando exista una distribución firmada y validada en ARM64, si PRoot-Distro cambia `install`, `login` o `copy`, o si la primera ejecución en un Android real muestra que el contenedor no es seguro de abrir. |
| D10 · Python y entregables en la instalación local | Debian aporta Python y bibliotecas de documentos y web. La rueda de PowerPoint conserva su nombre y se verifica contra `manifests/python-extras.json`. El instalador prueba la generación de PDF y PPTX. `export` comparte un archivo, `serve` ofrece solo `salida/web` en loopback con un enlace por sesión y `pkg` solicita confirmación para paquetes de Debian. | Revisar las bibliotecas o la vista previa si la prueba física de ARM64 detecta incompatibilidades. |

## Plantilla para guardar evidencia de una decisión

- ID, fecha y fase.
- Estado y razón breve.
- Versiones, commit o digest, fuente primaria y fecha de consulta.
- Alternativas evaluadas y resultados reproducibles.
- Compatibilidad exacta, coste o riesgo residual y cómo revertir.
- Criterios de aceptación afectados, evidencia, dueño y bloqueo pendiente.

## Plantilla de soporte publicable

| Perfil | APK/canal/build | Android API y kernel | ABI Android y Termux | Página | Artefacto SHA-256 | Resultado físico/AVD | Alcance y límites |
|---|---|---|---|---|---|---|---|
| candidato inicial | Pendiente | Pendiente | ARM64 esperado | 4 KiB esperados | Pendiente | NOT_RUN | No anunciar disponibilidad. |
