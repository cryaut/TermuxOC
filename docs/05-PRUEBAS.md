# Pruebas reproducibles y criterios de aceptación

## Ejecutar la suite incluida

Desde la raíz del paquete, con Node.js 22 o superior:

```sh
node tests/run.mjs
node tests/run.mjs --json
node tests/run.mjs --case transaction-1
```

La suite enumera un producto cartesiano fijo, sin semilla, con IDs estables dentro de la versión del catálogo. Los ejes y la precedencia de cada rechazo están en `tests/vectors.mjs`. Cada entrada se deduplica y se compara con el resultado observado del modelo puro `tests/model.mjs`. Si hay una diferencia imprime un contraejemplo con entrada, resultado esperado y observado. El hash del catálogo completo identifica exactamente los casos. Conserva el número de versión y actualízalo si cambias casos o semántica. Se cuentan comparaciones individuales por familia, aunque varias prueben la misma rama del validador. Los controles de mutación modifican la observación de una fixture, comprueban que el comparador la rechaza y se informan aparte. Son controles del comparador.

| Familia | Entradas | Cobertura de la especificación |
|---|---:|---|
| platform | 5.184 | Sistema, UID, canal, ABI del kernel/Android/paquete, API y página. La lista aprobada es sintética. |
| workspace | 480 | Raíz privada, rutas válidas e inválidas, tipo, enlaces e identidad. |
| manifest | 1.440 | Versión de esquema, resultado de verificación de firma, URL, ABI, tamaño y hash esperado. |
| archive | 1.344 | Metadatos del asset de CLI, nombres, tipos, duplicados y límites. Los límites son sintéticos. |
| transaction | 8.064 | Instalación/update/rollback/uninstall, propiedad previa, destino, lock, consentimiento, errores e interrupción. |
| Total | **16.512** | Se ejecutan en modo `MODELO` por defecto. |

La observación de firmas y symlinks en la suite incluida es un valor sintético. La suite evita llamadas de red, APK, ADB, Proot y el sistema de archivos del usuario. No mide criptografía, seguridad contra procesos hostiles, atomicidad física ni compatibilidad de dispositivo. Parte de esos riesgos se verifica en las capas siguientes.

## Conectar la implementación

Crea `tests/implementation-adapter.mjs` como entrada que acepte un JSON UTF-8 por stdin. La entrada es un array de `{id, family, input}`. Llama a las funciones y puntos de entrada reales, montando los colaboradores sintéticos necesarios. Devuelve por stdout exclusivamente un array JSON de `{id, observed}`, con todos los IDs exactamente una vez. Escribe diagnósticos privados en stderr, sin secretos. Cada familia de validación devuelve `{status}` y la familia de transacción también devuelve `active, previous, userFiles, isolated` como en `vectors.mjs`. Los campos de slot traducen el estado observado al vocabulario del escenario. Para verificar `userFiles`, compara snapshots de fixtures antes y después. Traduce códigos de error del producto a razones del contrato. Usa 0 al completar el lote. El runner usa un proceso Node, argumentos separados, sin shell, con 120 segundos de límite. Si el adaptador necesita procesos nuevos por caso, usa lotes por familia o especifica el cambio y mide un límite explícito. Evita importar el modelo, copiar su lógica o recuperar `expected` en el adaptador.

```sh
node tests/run.mjs --adapter tests/implementation-adapter.mjs --json
```

Durante F1, el adaptador acepta la familia `platform`. Ejecuta `node tests/run.mjs --family platform --adapter tests/implementation-adapter.mjs --json` para verificar esa familia en un solo proceso Bash. El catálogo completo se sigue ejecutando en modo modelo. Las familias pendientes producen un error explícito en modo adaptador.

Para la familia transacciones, el contrato incluye precedencia: interrupción previa al lock, lock ocupado, interrupción tras lock, propiedad, operación idempotente/slot, consentimiento, interrupción antes de staging, fallo de preparación, corte antes de commit y corte después de commit. Los cierres sin cambios conservan la tupla previa. La entrada `failure` representa el error de preparación del plan según operación, no exige que rollback/uninstall descarguen nada. Modela esos errores con recursos locales según corresponda. En la fixture `owned` existe un slot anterior verificado. Añade integración real para ausencia de slot previo, registro corrupto y base de datos incompatible.

## Capas exigidas

| Etiqueta | Prueba futura y evidencias mínimas |
|---|---|
| INTEGRACIÓN | Lanzar entradas públicas con directorios temporales nuevos y paquetes minúsculos de laboratorio. Usar hashing y firma reales con clave de prueba y comprobar estados/archivos. Ejercitar falta de binarios, timeout, TLS inválido, HTTP 403/429, bytes truncados, tamaño inesperado y red desconectada. Usar servidor local de prueba o doble de transporte con credenciales ficticias. Añadir fixtures de extracción, enlaces, cuotas, cambio de inode, dos procesos, disco lleno inyectado y corte real en puntos de commit. |
| LINUX_REAL | x86_64 para contrato y lógica portable. ARM64 nativo para hash, inspección estática ELF y ejecución del asset oficial con imagen Debian fijada. Probar `--help`, versión, TUI/PTY de Linux donde sea posible, `run` y CLI de recuperación. Capturar SO, arquitectura y commit del entorno. |
| ANDROID_REAL / emulador | Instalar APK oficial de origen y huella de firma fijados en AVD desechable. Los comandos funcionales deben correr como usuario/proceso de Termux. `adb shell` por sí solo utiliza otro UID. Verificar desde la sesión Termux, con claves desechables. Emular una instalación limpia con permisos de almacenamiento denegados. |
| ANDROID_REAL / físico | Android ARM64 de laboratorio, sin cuenta personal ni datos reales. Probar los mismos assets que en CI, almacenamiento privado, teclado/táctil, tamaños de terminal y volver de segundo plano. Documentar el caso y fuente de logs redactados. Una falla de bajo nivel se registra junto con el perfil exacto y se bloquea su publicación. |

## Matriz Android

| Celda | Propósito | Condición |
|---|---|---|
| M1 · ARM64 AVD, API 34, 4 KiB, F-Droid | Repetición limpia, reinstalación, crash y smoke completo. | Candidata. Registrar SDK, guest ABI y APK exactos. |
| M2 · ARM64 físico, API 35 o superior, 4 KiB, F-Droid | Comprobar condiciones reales, interrupción y UX. | Candidata. Publicar solo perfil exacto aprobado. |
| M3 · ARM64 AVD o físico, 16 KiB | Medir compatibilidad de carga, PTY y dependencias. | Obligatoria antes de anunciar soporte 16 KiB. |
| M4 · APK GitHub, prefijo normal, ARM64 | Confirmar firma, repos, ABI y mismas pruebas. | Obligatoria antes de anunciar este canal. |
| M5 · AVD x86_64 | Cobertura secundaria para API y UI. | No certifica ARM64. Si se publica x64, exigir un perfil Android y assets propios. |
| M6 · 32 bits, Play Store y huella desconocida | Verificar rechazo temprano informado. | Candidatos fuera del alcance inicial. El rechazo sintético también se prueba en escritorio. |

Si M1 y M2 usan API diferentes, declara la cobertura observada de cada uno. Obtén al menos una repetición limpia del perfil de distribución con el artefacto exacto y las dependencias de perfil. Para AVD en CI, confirma host/imagen compatibles y aceleración antes de definir gating. En físico, usa laboratorio efímero con acceso restringido.

## Criterios de aceptación de entrega

| ID | Aprobación observable | Evidencia requerida antes de publicar |
|---|---|---|
| A01 · Plataforma y artefactos | Origen y huella Termux, ABI/API/página detectados. Asset oficial exacto con versión y procedencia verificadas. Tipo ELF, cargador y bibliotecas inspeccionados. | Linux ARM64 y Android perfil habilitado. |
| A02 · Una orden | En Termux limpio con dependencias ausentes, orden documentada desde bootstrap verificado completa la instalación después de describir cambios. `--plan` sin red/escritura. Repetición idempotente y rechazo antes de modificación de perfil falso. Alias ajeno intacto. | Integración y Android. Si APT requiere reparación o actualización de paquetes existentes, diagnóstico y estado preservado. |
| A03 · Integridad | Alterar hash, firma, URL, tamaño o archivo truncado detiene commit. Formato OCI malformado acotado a fixture y pruebas de confinamiento. Los señuelos y slot activo conservan hashes. | Integración y pipeline de artefacto. |
| A04 · Archivos | Usuario aprueba un proyecto propio con espacios y Unicode. Lectura/creación/edición/renombre y diff coinciden byte a byte en el host. Rechazos de ruta fuera de la raíz, enlaces y cambio de identidad sin mutar señuelos. Corre con storage Android denegado. | Integración, Linux y Android perfil habilitado. |
| A05 · Ciclo de vida | Instalar A, staging B, validar B, cambiar a B, regresar a A y verificar estado. Desinstalación conserva proyectos, credenciales/estado y paquetes externos. | Integración y Android. Comparar hashes y códigos de salida. |
| A06 · Operación y recursos | `--version` exacta, `--help`, TUI abre dos veces, teclea, pega texto de fixture, resize y cierra. `run` funciona con proveedor simulado, errores de red legibles, Git y búsqueda. Probar una PTY según capacidades de v2 con programa benigno. Android no instala servicios en segundo plano como requisito. Mide tiempo, disco, tamaño y uso de caché. | Linux ARM64 y Android perfil habilitado. Registra qué funciones opcionales quedan fuera, por ejemplo watcher si no afecta la edición básica. |
| A07 · Política y privacidad | Workspace válido, acceso externo/edición no autorizada/tool shell según perfil bloqueados, plugins/MCP/config no autorizados y canarios protegidos. Ningún secreto impreso. Ningún listener en interfaces públicas. Proveedor simulado recibe solo los datos designados. | Integración y Android con perfil efectivo de OpenCode. |
| A08 · Fallos y recuperación | Dos escritores, corte antes/después de commit, disco bajo, operación reanudada, candidato inválido y slot previo incompatible. Activo siempre comprobable o sin instalación válida con error claro en primera instalación. Proyectos y archivos ajenos intactos. | Integración con fallos inyectados y escenarios críticos repetidos en Android. |
| A09 · Copias compartidas | Selección explícita, permisos denegados, conflictos, entradas de archivo no regular, consistencia y exportación revisada. | Solo si se anuncia la función. Android según canal y versión. |
| A10 · Distribución | CI sin privilegios en PR, laboratorio separado, revisión de release y manifest, hash y atestaciones verificables. Matriz y resultados adjuntos por commit y digest. Ejemplo de inicio reproducido. | Evidencia CI, release candidato y aprobación humana de publicación. |

## Registro mínimo por corrida

Campos: ID, modo de prueba, fecha UTC, versión/suite, hash del catálogo y del instalador, backend, versiones de Android/Termux/PRoot donde apliquen, ABI, página, comandos, casos aprobados/fallidos/omitidos, duración, log redactado y enlace a evidencia. Preserva el código de salida. Mantén privada cualquier evidencia con rutas personales o claves. Sin evidencia ejecutada, el estado es `NOT_RUN` o `BLOCKED`.
