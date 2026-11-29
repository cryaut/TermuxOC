# Staging verificado y ciclo de vida local

**27 de noviembre de 2026 · F2 en curso · laboratorio**

El ciclo local verifica el manifiesto y usa el [registro de slots](../install/registry.sh) para instalar, actualizar, revertir y desinstalar. La entrada pública requiere una distribución aprobada.

## Piezas

| Archivo | Función |
|---|---|
| [install/manifest.mjs](../install/manifest.mjs) | Parser JSON estricto (sin claves duplicadas, BOM, fracciones ni texto sobrante), esquema con campos exactos y firma Ed25519 desprendida sobre los bytes exactos. |
| [install/lifecycle.mjs](../install/lifecycle.mjs) | Staging, importación mediante un backend inyectado, activación y las cuatro operaciones. Todo cambio del puntero pasa por `oc_registry_transition`. |
| [install/slot-verify.sh](../install/slot-verify.sh) | Verifica bajo el bloqueo el tamaño del artefacto y el SHA-256 del artefacto, el manifiesto y la firma. |
| [install/lifecycle-cli.mjs](../install/lifecycle-cli.mjs) | Entrada de `oc-termux update`, `rollback` y `uninstall`. |
| [install/proot-backend.mjs](../install/proot-backend.mjs) | Adaptador de laboratorio para PRoot-Distro 5.10.3. Comprueba el OCI, vincula el slot con la identidad del contenedor y ejecuta el canario con usuario y directorio de trabajo privados. |
| [install/https-source.mjs](../install/https-source.mjs) | Descarga temporal desde URLs fijadas. Comprueba la firma antes de solicitar el artefacto y exige que el cuerpo coincida con el manifiesto. |

## Flujo

1. `ensureLayout` crea `slots/`, `staging/` y `state/` con modo 0700. El registro vuelve a comprobar propietario y modo.
2. Se lee una sola vez `manifest.json` (máx. 64 KiB) y `manifest.sig`. La firma se comprueba antes de analizar el contenido. Después se valida el esquema y la lista de revocados.
3. Se comprueba espacio (el mayor de 2 GiB o 3 veces los bytes declarados). Si no se puede estimar, se aborta antes de escribir.
4. El artefacto se copia a `staging/<id>` con límite de bytes declarado y SHA-256 en streaming. Un tamaño o hash distinto borra el staging. El backend solo recibe bytes ya verificados.
5. `importArtifact` y `smoke` del backend corren sobre el staging. Un fallo borra solo ese staging.
6. El staging se renombra a `slots/<id>` (`<16 hex del manifiesto>-<nonce>`). Antes de activar, se crea o valida `state/<generación>` como directorio privado. Una operación idempotente repite esa validación.
7. El registro vuelve a leer `active` y `previous` bajo el bloqueo exclusivo y devuelve `ERR_STALE` si la decisión se basó en otros valores. El mismo bloqueo cubre la comprobación de los bytes firmados y el cambio del puntero. Un rechazo confirmado permite descartar únicamente el slot nuevo de la ejecución. Un resultado ambiguo conserva el slot para recuperación.

`install` exige que no haya slot activo. `update` exige uno activo con firma válida y una secuencia superior, o devuelve `NOOP` si el manifiesto activo es idéntico y sigue autorizado. `rollback` comprueba firma, revocación y hash del slot anterior antes del canario y vuelve a verificar los bytes al activarlo. `uninstall` retira el puntero activo y conserva slots, estados y proyectos. La purga explícita de slots y contenedores de laboratorio sigue pendiente.

## Manifiesto

Esquema `oc-termux.manifest/1`, canal `lab`. Campos exactos: `schema`, `channel`, `issuer`, `installerVersion`, `sequence`, `upstream{repository,tag,commit}`, `backend{name,version}`, `guest{arch,libc}`, `profiles`, `pageSizes`, `dependencies[{name,min,maxTested}]`, `artifact{name,url,bytes,sha256,ociDigest}`, `provenance`, `license`, `stateGeneration`. `profiles` debe ser `[]` hasta que exista evidencia Android ARM64 aprobada. `artifact.url` debe ser HTTPS exacta, sin credenciales, consulta ni fragmento, y los bytes están limitados a 512 MiB.

`runHttpsLifecycle` admite instalar y actualizar en laboratorio. Recibe URLs fijas para el manifiesto y la firma y orígenes permitidos para el artefacto. Aplica TLS 1.2 o superior, rechaza redirecciones y limita el total a 15 minutos de descarga. Cada recurso admite un segundo intento solo para fallos transitorios, dentro del mismo presupuesto de tiempo y bytes. El ciclo local vuelve a verificar los archivos y el registro después de la descarga.

## Control de acceso de producción

`PRODUCTION` en `lifecycle.mjs` está congelado con `root`, `trust`, `backend` y `source` en `null`. `main` devuelve el código 4 antes de escribir si falta alguno. Las pruebas inyectan su entorno como parámetro de función y generan una clave Ed25519 efímera. La apertura requiere fijar la clave de distribución y su fuente, completar la integración y aprobar Android ARM64 en el [registro de decisiones](08-DECISIONES.md).

## Decisión de runtime

El bootstrap (`install.sh --plan`, `doctor`, sonda de plataforma) usa Bash y utilidades base. El ciclo usa las API de Node.js que también cubre CI con Node.js 22. El lanzador comprueba primero el perfil y luego la disponibilidad de Node. La simulación APT en el AVD x86_64 resolvió `nodejs-lts` sin cambios a paquetes instalados, pero esa simulación no comprobaba compatibilidad binaria. Antes de añadir Node al plan público falta fijar y probar la combinación de versiones en Android ARM64.

## Códigos de salida de `oc-termux update|rollback|uninstall`

| Código | Significado |
|---|---|
| 0 | `OK`, `NOOP` o `COMMITTED_RECOVER`. |
| 2 | Uso incorrecto. |
| 3 | Perfil de plataforma rechazado (misma razón que `--plan`). |
| 4 | Producción cerrada o Node.js ausente. |
| 6 | Fallo del ciclo con el estado anterior conservado. La razón sale por stderr (`ERR_SIGNATURE`, `ERR_HASH`, `ERR_SIZE`, …). |

## Pendiente

- Fijar un servidor HTTPS de distribución y probar su TLS y la recuperación tras un corte real. Las pruebas actuales simulan el transporte.
- Importación y canario con PRoot-Distro 5.10.3 y el artefacto construido en Android ARM64. Las pruebas del adaptador simulan el proceso PRoot.
- Clave de distribución, política de rotación y publicación de la firma.
- Evidencia Android ARM64 (M1 y M2).
- Entrada estable instalada en ruta propia, `doctor` sobre el registro, purga previsualizada y limpieza de staging huérfano con lock.
- Cableado de `install.sh` al `install` del ciclo, tras dependencias.
- Tests de interrupción real (kill a mitad de copia o de commit) y medición de durabilidad.
