# Proteger el repositorio de TermuxOC

Se necesita acceso de administración a `cryaut/TermuxOC`. GitHub permite reglas de ramas y etiquetas en repositorios públicos con Free y en repositorios privados con Pro, Team o Enterprise Cloud. Mantén la visibilidad que elegiste para tu repositorio. [Planes y reglas de GitHub](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)

## Activar las reglas

1. Comprueba que `main` existe en GitHub y es la rama predeterminada. Si el repositorio está vacío, publica primero una base revisada en `main`. Publica el cambio del actualizador en su propia rama y abre un pull request.
2. Espera a que el contrato de planificación termine con éxito. En la pestaña **Checks** del pull request verifica los nombres de las comprobaciones de GitHub Actions. La plantilla espera `Modelo en ubuntu-24.04`, `Modelo en windows-2025` y `bootstrap`. [Requisitos de los checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
3. Abre **Settings → Rules → Rulesets**. Importa [main.json](../.github/rulesets/main.json), elige **GitHub Actions** como origen de cada comprobación y guarda el ruleset activo. Si ya existe un ruleset equivalente, conserva sus protecciones y añade lo que falte.
4. Importa [release-tags.json](../.github/rulesets/release-tags.json) como ruleset activo de etiquetas. Permite crear una etiqueta nueva y bloquea mover o borrar las etiquetas `termuxoc-r*`. Corrige una publicación con un número nuevo. [Importar y editar reglas](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/managing-rulesets-for-a-repository)

La regla de `main` exige pull request, comprobaciones exitosas con la base al día y conversaciones resueltas. Bloquea borrado y push forzado. La plantilla permite operar con un único mantenedor. Cuando haya otra persona con permisos de escritura, exige una revisión de esa persona.

## Verificar en GitHub

Con GitHub CLI autenticada, consulta la configuración efectiva:

```sh
gh api repos/cryaut/TermuxOC/rules/branches/main --jq '.[].type'
gh api --paginate 'repos/cryaut/TermuxOC/rulesets?targets=tag'
```

Comprueba que la primera consulta incluya `deletion`, `non_fast_forward`, `pull_request` y `required_status_checks`. En la segunda, verifica que el ruleset de etiquetas esté activo y alcance las etiquetas de publicación. La pantalla **Settings → Rules → Rulesets** permite confirmar el patrón y el origen de los checks. [API de reglas](https://docs.github.com/en/rest/repos/rules)
