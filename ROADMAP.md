# Roadmap de prz-factory

Objetivo final: mandas una idea al tablero y la fábrica la devuelve como un cambio redactado, construido, revisado por un panel de expertos y mergeado (o esperando tu aprobación si toca el negocio), ejecutando los agentes en Orca.

Scripts en Node (sin Python, sin dependencias) para tener un solo runtime.

---

## Fase 0 · Fundaciones ✅

- [x] Tablero local, CLI `factory`, skill `factory-board`, tests (`d806263`)
- [x] `.gitattributes` con finales de línea LF
- [x] `factory.config.json`: rama base, ramas protegidas y `verify` (comandos que prueban el build; los usa el merge gate)
- [x] `factory install [destino]`: copia los skills a `<destino>/.claude/skills/` (solo pisa los que gestiona la fábrica) y crea el config si falta.
- [x] `factory doctor`: comprueba node, git, Orca, config, tablero y skills instalados.

## Fase 1 · Tablero v2: la tarjeta como contrato ✅

- [x] Formato de tarjeta: Problem · Context · Fix · Acceptance Criteria · Risk (las dependencias van en el campo `blockedBy`, no en el cuerpo). `factory lint` aplica los criterios deterministas de `lint.md`: secciones, checklist, palabras vagas, huecos de plantilla, TODO/etc. y nivel de riesgo. Una tarjeta con errores no entra en Ready.
- [x] Dependencias (`blockedBy: [ids]`, sin ciclos): una tarjeta no sale de Ready hacia trabajo hasta que sus dependencias están en Done. `factory next` da la cola.
- [x] Labels que enrutan: `qa` se salta Building; `bug` y `feature` (o sin label) se construyen.
- [x] Orden manual dentro de cada columna (arrastrar para reordenar = prioridad; `move --before`).
- [x] Campos de ejecución en la tarjeta (`run`): rama, worktree, commit revisado, worker de Orca.
- [x] Web: editar tarjeta (título, cuerpo, labels, dependencias), crear tarjetas desde la plantilla, avisos de lint y de bloqueo.
- [x] Los criterios de lint que requieren juicio (ambigüedad, tamaño, título y cuerpo que no cuadran, decisiones que faltan) están en el skill `factory-lint` (Fase 5), que pregunta al usuario.

## Fase 2 · Lanes: build, QA y review ✅

Un skill por lane, sobre tres comandos comunes: `factory start` (claim y checkout en el worktree del worker), `factory verify` y `factory handoff` (comentario, move y release en una sola escritura; cada lane solo puede pasar la tarjeta a columnas concretas).

- [x] `factory-build`: rama `factory/<id>-<slug>`, cambio mínimo seguro con tests primero, commit, pasa a QA. Nunca mergea.
- [x] `factory-qa`: ejecuta `verify`, registro de qué test cubre cada criterio de aceptación, casos límite, "test the tests" y pasada de seguridad sobre el diff. Si algo falla, vuelve a Building con el motivo. Trabaja en detached y nunca commitea.
- [x] `factory-review`: primero su propia pasada (hipótesis antes de leer al builder), recuerda los hallazgos R1… de rondas anteriores y pasa por el merge gate.
- [x] `factory merge <id> --sha <revisado>` (merge gate): mutex, tarjeta en Review, head = commit revisado, rama que contiene la base, política de merge humano (riesgo High, labels sensibles, diff > `merge.maxLines`), `verify` sobre ese commit exacto y fast-forward de la base (sigue el checkout donde esté la base). Mueve la tarjeta según el resultado; exit codes 0/6/7/8/9/10.
- [x] Formato de commits, comentarios de lane y tabla de hallazgos en `skills/factory-board/references/writing-standard.md`.
- [x] Revisión: contador de rebotes en el store (la décima ronda fallida pasa a blocked con `needs-you`; antes era la cuarta, ver Fase 15), las tarjetas `qa` se cierran por el gate sin merge, y el exit 10 libera la tarjeta.
- [x] Aprobar merges humanos desde la web: botón "Aprobar y mergear" y `POST /api/cards/:id/approve` (Fase 6).

## Fase 3 · Orquestador sobre Orca ✅

- [x] Skill `factory-run`: lee la cola, reserva cada tarjeta con un claim antes de despachar, lanza un worker de Orca por tarjeta y lane con el spec que genera `factory spec` y termina su turno. Cuando Orca le despierta, reconcilia el tablero y despacha lo siguiente.
- [x] Un worktree por tarjeta: build lo crea (`new-top-level`), y QA y review lo reutilizan (`path:`). Así el setup del repo corre una vez y el merge gate encuentra el commit exacto limpio para verificar.
- [x] Regla de oro: el orquestador nunca construye, prueba ni arregla; solo despacha y reporta.
- [x] `factory status` (snapshot de solo lectura, con claims colgados) y `factory stop` (libera los claims y lista los dispatches que hay que parar).
- [x] Límite de workers simultáneos (`maxWorkers`): `factory plan` solo llena los huecos libres, terminando trabajo (review, qa) antes de empezar más.
- [x] Recuperación: `factory reclaim` libera una tarjeta cuyo worker terminó sin traspasarla; a la segunda, blocked con `needs-you`.
- [x] Probado de verdad: la tarjeta #1 (`factory --version`) recorrió build → qa → review → merge con workers de Orca y aterrizó en `main` (`58d0552`).
- [x] Revisión: `factory dispatched` evita la carrera al registrar el dispatch, y el skill libera las terminales de los workers ya reconciliados.

## Fase 4 · Guard hooks ✅

Un único script autocontenido (`hooks/factory-guard.mjs`, sin imports de `src/`) que `factory install` copia a `.claude/hooks/` y cablea en `.claude/settings.json` sin tocar los hooks del usuario. Recibe JSON por stdin; sale con 2 y un motivo para bloquear.

- [x] `secrets`: bloquea leer o escribir `.env*` (menos `.env.example` y similares), claves, `id_rsa`, credenciales; en Bash/PowerShell solo con verbos que leen (`cat`, `Get-Content`, `curl -d @…`).
- [x] `key-literals`: bloquea escribir claves con pinta de reales (Anthropic, OpenAI, AWS, GitHub, Slack, Google, Stripe, claves privadas).
- [x] `protected-push`: force-push a ramas protegidas, bloqueado para todos; en worktrees de workers además commit, push, switch, `branch -f` o `update-ref` sobre la base. El checkout de la persona trabaja con normalidad.
- [x] `delete-outside`: borrados recursivos (`rm -r`, `Remove-Item -Recurse`, `rd /s`) solo dentro del proyecto o de la carpeta temporal; nunca el proyecto entero ni el home.
- [x] `factory cleanup [--apply]`: worktrees `factory-<id>`, ramas `factory/*` y `<usuario>/factory-<id>` de tarjetas ya terminadas, solo si están mergeadas y sin ningún cambio (ni archivos sin trackear), y las carpetas temporales de verify. Usa `orca worktree rm` si Orca está. Al iniciar sesión, un hook solo avisa (no borra).
- [x] Probado en vivo: el hook bloqueó una lectura de `.env` en esta misma sesión, y `cleanup --apply` limpió el worktree y las ramas de la tarjeta #1 también en Orca.
- [x] Revisión: `doctor` comprueba que los guards estén cableados; las copias instaladas se commitean en este repo (los workers en worktrees nuevos las necesitan) y un test vigila que coincidan con la fuente.

## Fase 5 · Entrada de trabajo y onboarding ✅

- [x] Skill `factory-onboard`: doctor, install, demostrar `verify` ejecutándolo (y proponer los comandos del CI del proyecto si falla), política de merge, bloque para agentes, commit con permiso.
- [x] `factory agents-md`: bloque gestionado entre marcadores en `CLAUDE.md` (o `AGENTS.md`) con las reglas del proyecto; nunca toca el resto del archivo.
- [x] Detección de `verify` para npm/pnpm/yarn/bun, Cargo, Go, Python y Makefile.
- [x] Skill `factory-collect` + `factory add --source <tipo>:<huella>`: verifica cada problema, lo archiva como tarjeta en backlog y deduplica por huella ("visto otra vez" si hay una abierta, `recurrence` si la anterior ya estaba hecha).
- [x] Skill `factory-lint`: los criterios de lint que requieren juicio, preguntando al usuario.
- [x] Revisión: el lint ignora la sección `## Evidence` (los stack traces y los TODO citados bloqueaban Ready); la web muestra cuántas veces se ha visto un hallazgo.

## Fase 6 · Calidad y extras ✅

- [x] Evals por skill: `evals/cases/*.json` (setup del tablero y de git por lane, prompt = el mismo `factory spec` que recibe un worker, graders deterministas) sobre el fixture `evals/fixtures/shop`. `factory eval` las ejecuta con Claude Code headless; el harness se prueba en CI con un agente falso.
- [x] CI (`.github/workflows/test.yml`): tests en Linux, macOS y Windows con Node 22 y 24, más comprobación de que las copias instaladas coinciden.
- [x] Panel del tablero como plugin de Orca (`orca-plugin/`): un worker lee el tablero de cada repo abierto en Orca y el panel se actualiza en vivo. Solo lectura.
- [x] Integración opcional con GitHub: `factory pr` sube la rama y abre o actualiza el PR; con `github.pushBase` el merge gate sube la base tras el fast-forward (GitHub marca el PR como mergeado).
- [x] Aprobar desde la web los merges que esperan a una persona, fijados al commit revisado (pendiente de la Fase 2).
- [x] Revisión: la aprobación exige la etiqueta `merge-approval`, que solo pone el gate. `needs-you` también marca tarjetas que rebotaron, y esas nunca deben poder mergearse.

## Fase 7 · De la idea al merge: Spec Writer, panel de reviewers y solicitudes ✅

El proceso que pidió el usuario: manda una tarjeta con sus palabras, un Spec Writer la redacta, un Builder la construye, varios reviewers expertos la revisan en paralelo, y se mergea sola si es un cambio pequeño o le llega una solicitud si afecta al negocio. Sustituye a la cadena build → QA → review de la Fase 2.

- [x] Columna `spec` y lane `spec` (skill `factory-spec`): la idea entra en texto libre (`factory add --column spec`, botón "+ Nueva idea"), el Spec Writer lee el código, redacta la tarjeta, clasifica su impacto en el negocio y la pasa a Ready él solo. Si falta una decisión, la manda a blocked con las preguntas. Puede dividirla en tarjetas que nacen ya en Ready.
- [x] Panel de revisión en paralelo: un reviewer por lente (`review.lenses`: qa, security, code, ops), cada uno en su worktree y sobre el mismo commit. Claims por lente, `factory verdict` (pass, fail, escalar a una persona) y un checklist por lente en `skills/factory-review/references/lenses.md`. Un fallo devuelve la tarjeta a building y cierra la ronda; el veredicto que completa el panel ejecuta el merge gate.
- [x] Negocio: labels `auth`, `payments`, `pricing`, `schema`, `ops` (y `needs-human`), `merge.humanPaths` (rutas sensibles que el gate comprueba en el diff, diga lo que diga la tarjeta) y la lente `ops`, que escala lo que el Spec Writer no marcó. Los agentes pueden subir una tarjeta a revisión humana, nunca bajarla.
- [x] El merge gate exige el panel completo sobre el head (exit 11 si falta alguna lente).
- [x] Solicitudes: franja en la web con los merges que esperan aprobación y las tarjetas que esperan respuesta; `factory status` las separa (`approvals`, `needsYou`) y el coordinador avisa de cada una en cuanto aparece. Un handoff a blocked pone `needs-you`, y salir de blocked la quita.
- [x] El lane `qa` queda solo para las tarjetas `qa` (prueban la base y se cierran por el gate); en las tarjetas construidas, QA es una lente del panel.
- [x] Coordinador: `plan` despacha una acción por lente y las ideas de spec; `status`, `reclaim`, `stop` y `dispatched` entienden los claims por lente. `cleanup` reconoce los worktrees `factory-<id>-<lens>`.
- [x] Evals nuevas: `spec-empty-cart`, `spec-pricing-is-business`, `review-qa-missing-test`, `review-code-merge`, `review-ops-escalates-pricing`.
- [x] Probado de extremo a extremo con el CLI real en un repo temporal: una tarjeta pequeña se mergea sola al aprobar la cuarta lente, y una de precios queda en blocked esperando la aprobación. Web comprobada en el navegador de Orca.
- [x] Guía de uso paso a paso: `docs/GUIA.md`.
- [x] Cada paso consulta ponytail ([DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), MIT), incluido en `skills/` para que todos los workers lo tengan: el Spec Writer recorta el alcance con su escalera ("¿tiene que existir?"), el Builder la aplica a cada línea y deja una línea `Skipped:`, y cada reviewer carga `ponytail-review`. En la lente `code`, el código que no debería existir es un Blocker.

## Fase 8 · Grok y otros agentes ✅

Para no gastar cuota de Claude en todo, cada lane puede correr en otro agente de Orca. El usuario pidió los reviewers en Grok 4.7 con esfuerzo alto.

- [x] `agents` en `factory.config.json`: agente, modelo y esfuerzo por lane; `plan` los devuelve en `launch` y `factory-run` los usa. Este repo: reviewers en Grok 4.7 alto.
- [x] Los guard hooks entienden los eventos de Grok (`toolName`/`toolInput` y sus nombres de herramienta), además de los de Claude Code.
- [x] El spec de cada worker no depende de que su agente cargue solo las reglas y las skills: dice que lea `CLAUDE.md` y da la ruta absoluta de cada skill.
- [x] `factory doctor` comprueba que Grok esté instalado y que el repo sea de confianza para Grok (la confianza del checkout principal cubre todos sus worktrees).
- [x] El coordinador sabe reintentar un worker que se quedó sin cuota (`usageLimitReached`) en vez de liberar la tarjeta.
- [x] Probado de verdad: la tarjeta #6 recorrió spec (Claude) → build (Claude) → panel de cuatro reviewers en Grok 4.7 en paralelo → merge gate, que la retuvo para una persona por tocar `src/store.mjs`.

## Fase 9 · Modelos por paso y agente de merge ✅

- [x] Builder en Claude Sonnet 5.5 (`agents.build`). Para lo que le supera, lanza un subagente de Claude Opus 5.5; el skill `factory-build` fija cuándo (razonamiento difícil, un bug sin explicar, un cambio entre módulos, una tarjeta devuelta con un Blocker) y cómo (encargo acotado, sin CLI `factory`; el builder revisa, commitea y lo cita).
- [x] Agente de merge: columna y lane `merge` entre review y done (skill `factory-merge`). El veredicto que completa el panel ya no mergea: pasa la tarjeta a `merge`. El agente mira el impacto en el negocio (solo puede subir el listón), escribe para la persona qué cambia, por qué se le pregunta y cómo deshacerlo, y ejecuta el merge gate, que mergea solo o deja la solicitud en el tablero.
- [x] El gate acepta solo tarjetas en `merge`. Un head movido o un panel incompleto vuelven a `review`; un checkout de la base sucio pasa a blocked con `needs-you`.
- [x] Modelo del agente de merge: Claude Haiku 5.5 (`agents.merge`). Lee, decide y ejecuta un comando, sin escribir código; la red de seguridad son las reglas fijas del gate y la lente `ops`.
- [x] Evals: `merge-lands`, `merge-escalates-pricing`; `review-code-merge` pasa a `review-code-pass` (termina en `merge`).

## Fase 10 · Skills automáticas y Spec Writer en Sonnet ✅

- [x] Las descripciones de todas las skills de la fábrica describen la tarea (con frases de ejemplo en español e inglés), no solo su nombre, para que el agente las coja solo. Ninguna es de uso manual. Un test lo vigila.
- [x] Probado con Claude Sonnet 5.5: con peticiones en lenguaje natural que no nombran la skill, eligió la correcta en 8 de 9. La novena (qué hay en el tablero) la resolvió directamente con `factory list`, sin skill.
- [x] Spec Writer en Claude Sonnet 5.5 (`agents.spec`), con un subagente Opus 5.5 para las tarjetas difíciles de redactar (`factory-spec` fija cuándo).

## Fase 11 · Instalar sin instalar nada ✅

- [x] `install` copia el runtime de la fábrica al proyecto (`.prz-factory/`): el proyecto ya no depende de un clon de este repo ni de `npm link`, y cada worktree tiene el CLI porque la carpeta se commitea.
- [x] Un solo comando desde cualquier repo: `npx -y github:Tortillaa/prz-factory install .`, o un prompt para el agente: «Instala prz-factory en este repositorio: ejecuta `npx -y github:Tortillaa/prz-factory install .` y después sigue la skill factory-onboard que se acaba de instalar.».
- [x] Skills, spec de los workers, hook de SessionStart y `doctor` usan `node .prz-factory/bin/factory.mjs` cuando `factory` no está en el PATH. `doctor` solo marca Grok como fallo si alguna lane corre en Grok.
- [x] Probado: un repo vacío queda listo con `npm exec` sobre este repo local, `doctor` en verde, y el tablero se usa desde un worktree.
- [x] Subir `main` a GitHub (PR #1).

## Fase 12 · El repo como fuente de reglas, roles y skills ✅

- [x] `README.md` reorganizado en tres apartados, con una tabla cada uno: reglas para los agentes (y qué código hace cumplir cada una), roles de agentes (columna, cómo termina, skill y modelo) y skills (quién la usa y para qué).
- [x] Instrucciones de despliegue en el README: requisitos, desplegar en un proyecto, arrancar, actualizar, quitar y publicar una versión.
- [x] Plugin de Orca: `install` lo copia a `.prz-factory/orca-plugin`, así se instala desde cualquier proyecto sin clonar este repo. Instrucciones en el README, en la guía y en `orca-plugin/README.md`.
- [x] `test/readme.test.mjs` falla si el README deja fuera una skill, un rol, una lente o un guard.

## Fase 13 · Validación: de prototipo a uso profesional

La mecánica está probada (tests, CI, una tarjeta real, evals del agente de merge y del Builder). Falta demostrar el flujo completo con agentes reales y medir su coste antes de usarla sin supervisión en otros repos. Cada paso deja sus números en `docs/VALIDACION.md`.

- [x] **1 · Cerrar la #6.** Aprobada por la persona el 2026-11-14: el gate la rebasó él mismo sobre `main` (sin volver al Builder ni al panel, mismo `patch-id`) y aterrizó en `db63e8a`. Primer recorrido real de "pide aprobación → apruebas → se mergea". La #8 aterrizó igual (`5bd5ea0`). La #9 tenía conflictos: volvió al Builder, que la rebasó, el panel la aprobó en una ronda y aterrizó con aprobación en `a56ec49`.
- [x] **2 · Una ejecución completa en este repo.** Dos o tres ideas pequeñas y reales con `/factory-run`: una inocente, que debe mergearse sola, y otra que toque una ruta sensible, que debe llegar como solicitud. Medir tiempo por paso, cuota y errores. Hecho el 2026-11-15: la #11 (riesgo Low, solo `public/index.html`) recorrió spec → build → panel ligero (qa, code) → merge y **el gate la mergeó sin persona** (`b7a0098`) en 12 min de punta a punta, con 5 workers y 14.7 min de worker. Las tarjetas sensibles (#9 y #10, `hooks/**`) llegaron como solicitud. El advisor no se llamó, como debía en una tarjeta fácil: falta verlo en una difícil.
- [x] **2b · Las 5 evals pendientes con agentes reales** (las 8 pasan, ver `docs/VALIDACION.md`): `spec-empty-cart` y `spec-pricing-is-business` (Sonnet), `review-code-pass`, `review-ops-escalates-pricing` y `review-qa-missing-test` (Grok 4.7).
- [x] **5 · Puntos flacos vistos en la ejecución del paso 2**, todos arreglados:
  - [x] **Supervisión de workers.** Un reviewer seguía trabajando (y gastando cuota) cuando otra lente ya había cerrado la ronda. Ahora la reserva que otra mano cierra deja un huérfano en `status.toStop`, y el coordinador lo para (`worker-stop` + `worker-release` + `factory stopped`).
  - [x] **Nombres de worker repetidos entre rondas.** Un reviewer de la ronda 2 actuó con la reserva de la ronda 3 porque se llamaban igual. Ahora el nombre lleva la ronda (`review-qa-8-r3`) y el tablero rechaza al sobrante.
  - [x] **Terminales y worktrees acumulados en Orca.** Los intentos parados no se liberaban y los worktrees de tarjetas terminadas se quedaban. El coordinador ahora libera siempre, limpia al arrancar y ejecuta `factory cleanup --apply` tras cada merge.
  - [x] **El Builder no pedía ayuda a Opus** aunque la tarjeta volviera dos veces. El spec del Builder dice ahora cuántas veces ha vuelto y que empiece por un subagente Opus.
  - [x] **Cada merge obligaba a rebase y revisión completa** de las tarjetas en vuelo. Ahora el gate rebasa él mismo en un worktree temporal y mergea sin volver a build ni al panel cuando no hay conflictos y el cambio es el mismo que se revisó (mismo `patch-id`); `verify` corre sobre el commit rebasado. Una aprobación de la persona sigue valiendo.
  - [x] **El panel no cabía con `maxWorkers: 4`** y era lo que más workers consumía (28 de 41). Ahora una tarjeta de riesgo Low sin etiqueta de negocio pasa por un panel ligero (`review.light`: qa y code), y `maxWorkers` puede ser un límite por agente de Orca (este repo: claude 3, grok 4).
  - [x] **Un cambio sin commitear en el checkout de la persona bloqueaba los merges.** Ahora decide git: el merge se hace si no toca esos archivos, y la tarjeta solo pasa a blocked si los toca.
  - [x] **Arreglos de seguridad por lista negra no convergían** (la #8). La lente `security` informa ahora del tipo de fallo con su causa raíz y todas sus variantes, y el Spec Writer pide "denegar por defecto" en toda tarjeta que bloquea o valida algo.
  - [x] **Formato de commits sin comprobar.** El handoff del Builder a review rechaza commits nuevos sin `Card: #N` e imprime cómo arreglarlo.
  - [x] **El coordinador hacía cuatro pasos a mano por worker.** `factory dispatch` hace el paso entero: para los workers de rondas cerradas, libera los terminales de los que terminaron y lanza lo que diga `plan`.
  - [x] **No se podía medir el coste.** `factory dispatch` registra cada worker (inicio, fin, modelo, cómo acabó) y `factory report` da workers y minutos por rol, modelo y tarjeta. Los tokens siguen sin medirse: Orca no los da.
  - [x] **El guard se equivocaba con `cd`.** Ahora evalúa la carpeta de un `cd X &&` o `git -C X`; otro repo se juzga solo, y un worker que entra en otro checkout del mismo repo sigue siendo worker.

## Fase 14 · Modelo de amenaza y protección en el servidor ✅

La #8 (guard) y la #9 (hook `pre-push`) no convergían: cada ronda, el reviewer de seguridad encontraba otra forma de saltarse una barrera local (sintaxis de shell, alias, `--no-verify`, grafts, `send-pack`…). Todo lo que corre en la máquina se puede deshacer desde ella.

- [x] **Modelo de amenaza decidido:** las barreras locales protegen contra errores, no contra un agente que se las salta a propósito. Escrito en las tarjetas #8, #9 y #10, en la lente `security` (un bypass deliberado no es un Blocker; se apunta como fuera de alcance) y en el Spec Writer (toda barrera de seguridad lleva su modelo de amenaza en Context).
- [x] **Las tres barreras locales en `main`:** guard del force-push (#8, `5bd5ea0`), hook `pre-push` que deniega por defecto lo que no sea fast-forward sobre una rama protegida (#9, `a56ec49`) y rechazo de cualquier actualización de una rama protegida desde un worktree de worker, con `pushBase` empujando desde el checkout principal (#10, `2b23537`). La #10 pasó el panel en una sola ronda.
- [x] **Garantía en el servidor:** el repo pasa a público y `main` queda protegida en GitHub contra force-push y borrado, también para administradores.

## Fase 15 · Coste de la review

Datos de `factory report` tras #8 y #9: 42 workers y 483 min, de los que la review se llevó 466 min (97 %) y 136 min en rondas ya cerradas. La #8 necesitó 10 rondas de panel y la #9, 4. El límite de vueltas (`MAX_BOUNCES`) no frena un bucle que pasa por blocked y vuelve.

- [x] **Límite de rondas:** `store.MAX_ROUNDS = 10` (decisión del usuario, 2026-11-14). La décima ronda fallida pasa la tarjeta a blocked con `needs-you`, en vez de la cuarta vuelta de antes. Las rondas se cuentan sobre todo el historial, así que tras desbloquearla, el siguiente fallo vuelve a pararla.
- [x] **Advisor en vez de subagente Opus** (decisión del usuario, 2026-11-15): Spec Writer y Builder siguen en Sonnet 5.5 y consultan a su advisor, Claude Fable 5.2 (`"advisorModel": "fable"` en `.claude/settings.json`, porque Orca no tiene flag para pasarlo por worker). Las skills dicen cuándo, y eso manda sobre el consejo del propio advisor de llamarlo en cada tarea. Ni el agente de merge ni el coordinador lo usan. En un proyecto sin `advisorModel` (`install` no lo pone, porque se factura aparte) vuelven al subagente Opus.

## Fase 16 · Instalar desde GitHub con git clone

- [x] El repo es público: la instalación ya no usa `npx` sino `git clone --depth 1 https://github.com/Tortillaa/prz-factory.git .prz-factory-src`, `node .prz-factory-src/bin/factory.mjs install .` y borrar el clon. El clon va dentro del proyecto para que el guard `delete-outside` deje borrarlo. Actualizados README, GUIA, la skill `factory-onboard`, el aviso de `doctor` y CLAUDE.md; `test/readme.test.mjs` comprueba el comando y que no quede `npx`. Probado en un proyecto vacío: `doctor` en verde y sin restos del clon.

- [x] **Skill global `prz-factory-init`** (`user-skills/`): `factory install --user` la deja en `~/.claude/skills/` una vez por máquina, y en cualquier repo basta con decir "inicializa prz-factory" o "actualiza prz-factory". Probada con tests (instala, actualiza, respeta una skill propia, no llega a los proyectos) y la copia vendida en `.prz-factory/` también puede ejecutar `install --user`.

## Fase 17 · Presentación pública

- [x] README de proyecto público: badges (CI, licencia, Node, sin dependencias), por qué existe, diagrama del flujo, resultados reales con agentes, inicio rápido en tres pasos, y después la referencia (despliegue, plugin, reglas, roles, skills, uso diario, desarrollo).
- [x] Archivo `LICENSE` (MIT): el README y `package.json` lo declaraban pero faltaba el archivo.
- [x] `docs/VALIDACION.md` al día: cierre del paso 2 (#6, #8, #9, #10 y #11) y los problemas que quedaron arreglados.

## Fase 18 · Plugin de Orca sólido

Probado en un Orca real (1.4.259) con un plugin de diagnóstico: el panel instalado no mostraba ningún tablero. Seis tarjetas, construidas y revisadas por la fábrica, todas mergeadas solas:

- [x] **#12** El worker descartaba los workspaces con `hostId: "local"`, que son todos los de esta máquina: el panel nunca mostraba nada.
- [x] **#17** Orca para un worker inactivo a los ~6 min y con él los vigilantes: el panel se congelaba. Un elemento de barra de estado ("N te esperan") lo mantiene en marcha. Comprobado: 8 min sin parada y la barra cambia en vivo.
- [x] **#13** Un `board.json` roto se muestra con su error en vez de "No factory board", y las columnas desconocidas salen aparte.
- [x] **#14** Descubrimiento en vivo (`workspace.created`/`removed`, tableros que aparecen, vigilantes que sobran) con un único estado "último snapshot": cinco rondas parcheando carreras hasta escribir esa regla en la tarjeta; la sexta, con el advisor, convergió.
- [x] **#15** `factory serve` escribe `serve.json` (puerto y pid); el botón abre el puerto real o enseña el comando. Comprobado con `--port 4799`.
- [x] **#16** El panel separa "Aprobar merge" de "Contestar", muestra el progreso de cada lente y está en español.
- [x] Backlog: #18 (dos `## Risk` y `lensesFor` duplicada), #19 (subir la versión del plugin), #20 ("1 te espera" en singular): hechas en la Fase 19.

## Fase 19 · El panel de Orca sustituye a la web

Decisión del usuario: el plugin deja de ser de solo lectura y pasa a ser un cliente más, como la web; toda escritura va por el CLI `factory` del repo, así que lint, bloqueos y merge gate siguen en un solo sitio.

- [x] **#19, #20, #18** Versión del plugin obligatoria en cada cambio (test), "1 te espera" en singular, `panelTotal` alineado con `lensesFor` y test de paridad.
- [x] **#21** Acciones del worker (ver, crear, editar, mover, comentar, aprobar) a través del CLI. High + `auth`: tres rondas del panel completo y aprobación del usuario tras probarlas contra el tablero real en Orca.
- [x] **#22, #25** Ficha de tarjeta con comentarios, mover (con "Forzar"), editar y aprobar; una respuesta tardía de otra tarjeta se descarta y cada botón se bloquea mientras actúa.
- [x] **#23** Crear una idea o una tarjeta completa desde el panel.
- [x] **#24, #27** Portada: "Te esperan" (aprobar y contestar) y "En curso" primero, nueva idea plegada, buscador; estado por repo y tarjeta. Plugin 0.7.1 instalado.
- [x] `factory-build` prohíbe entregar con `verify` en rojo y "el arreglo en el siguiente commit" (#22, #24).

## Fase 20 · Diseño de interfaz con unslop

- [x] `skills/unslop` copiada sin modificar de [heydamir/unslop](https://github.com/heydamir/unslop) (CC BY 4.0, commit `620163e`, con su `LICENSE` y el crédito a Damir Sokolovsky en el README). Scripts revisados antes de distribuirlos: un servidor solo en 127.0.0.1 y borrados limitados a su carpeta de fotogramas.
- [x] Conectada a la cadena cuando una tarjeta cambia una pantalla: el Spec Writer audita y escribe la dirección (o bloquea si es un rediseño sin elegir), el Builder la aplica en sus nueve pasadas sin volver a preguntar y la lente `code` pasa su checklist. `run.spec` lo recuerda a spec, build y review; tests de ambas cosas.
- [x] Probada con dos tarjetas reales de la web del tablero (2026-11-16). **Spec Writer: sí.** En la #28, una idea corriente sin una palabra de diseño ("contador de tarjetas en curso en la cabecera"), escribió solo la `Direction` de cinco líneas y decidió pulido ligero sin salirse del alcance; en la #29 ("parece hecha por IA") auditó con `signs.md` (emojis, mayúsculas con tracking, acento por defecto, espaciado fuera de la rejilla), eligió pulir sin rediseñar y no bloqueó, con criterios comprobables. **Builder y lente `code`: a medias.** El resultado de la #28 respeta la dirección, pero ni el Builder ni la lente miraron la pantalla ni citaron unslop.
- [x] Corregido en las skills: el Builder renderiza la pantalla (`orca tab create` + `orca screenshot`, o `orca plugin shot`) y entrega con una línea `Design:`; la lente `code` la mira ella misma y trata la falta de `Design:` como Should fix. Falta volver a probarlo: la #28 está en review (code aprobó, qa pendiente) y la #29 en ready.
- [x] **La #29 lo confirmó: no era la tarjeta.** Con las skills ya corregidas, el Builder aplicó el contenido de unslop (acento único, sin emojis ni mayúsculas, rejilla de 4, ids en mono) pero otra vez ni renderizó ni escribió `Design:`, y se saltó dos criterios de aceptación visuales. Las lentes sí lo hicieron: `code` renderizó la rama y anotó la falta de `Design:`; `qa` comprobó a mano AC4 y AC5 en claro y oscuro y midió el contraste.
- [x] **Arreglo en el código, como `Card: #N`:** `ui.paths` en la config detecta los cambios de pantalla por el diff; `factory handoff` rechaza la entrega sin `Design:` y sin `--screenshot` (que guarda como evidencia del head) salvo `--no-screenshot "<motivo>"`, y `factory verdict` rechaza un `pass` de la lente `code` sin `Design:`. Tests en `test/lanes.test.mjs`.
- [x] Vista en tarjetas reales: los Builders de la #31, #33 y #35 adjuntaron capturas (la #31 en claro y oscuro) y la ficha de la web (#33) las muestra. Cuando el Builder no puede cargar el plugin en Orca (#32, #42), usa `--no-screenshot` y la captura la hace la persona o la Recepción.

## Fase 21 · Sala de control y agentes ordenados

Decisión del usuario (2026-11-16): el trabajo entra por el chat del agente del IDE, no por el tablero; la web y el panel de Orca pasan a ser una sala de control para ver, decidir e inspeccionar.

- [x] **#30** Skill `factory-intake`: la Recepción del chat redacta la tarjeta completa con las reglas del Spec Writer, pregunta las decisiones en el chat y la crea en ready.
- [x] **#32** El panel de Orca deja de crear tarjetas ("Pide cambios al agente de Orca").
- [x] **#31** La web como sala de control: línea de montaje con las estaciones, cifras del día, "Te esperan" con motivos limpios, roles en palabras, cola numerada y "Hecho" por día. Tres rondas: la primera, aprobada por el panel, el usuario la vio plana y la devolvió.
- [x] **#33** Ficha lateral: Markdown renderizado, riel, capturas de evidencia (también con rutas de Windows), Contestar y Mover bajo "Más", teclado.
- [x] **#35, #42** El panel de Orca como sala de control en la barra lateral (plugin 0.10.0): filas compactas, riel sin corchetes, lentes en palabras.
- [x] **#34** `factory agents-md` escribe en el worktree desde el que se ejecuta, no en el checkout de la persona.
- [x] **#40** Los agentes que ya no se usan se eliminan solos: `factory dispatch` limpia al final de cada paso los workspaces de tarjetas en done (también tras un merge con rebase y con el sufijo de Orca).
- [x] **#41** Cada agente lleva el nombre de su rol (`roleTitle`: "Builder #31", "Reviewer qa #31") como título de la tarea, nombre del workspace y pestaña de la terminal. Falta verlo en un arranque real.
- [x] **#39** `verify` corre sin `FACTORY_BOARD`: aprobar desde la web hizo que un test de evals creara tarjetas en el tablero real (#36 a #38, aparcadas en backlog como basura). Mergeada con la aprobación del usuario (319a21f).
- [x] **#43** Quitar la lista "En marcha" de la web, que repite las tarjetas de la línea de montaje.
- [x] **#44** Las tareas en segundo plano de la sesión se cortan a las dos horas: arrancar `factory serve` en una terminal de Orca para que el tablero web no se caiga.
- [x] `orca terminal rename` falla con los workers: Orca los abre como sesiones de agente, no como terminales. El nombre del rol llega por `--task-title` y `--display-name`; quitar el rename o cambiarlo por lo que Orca acepte para una sesión.
- [x] **#45** Los tests de dispatch y cleanup usan `fs.realpathSync.native` para la carpeta temporal: la CI de la PR #8 fallaba en macOS (`/private/var`) y Windows (nombre corto `RUNNER~1`).

## Fase 23 · Sin tablero de control

Decisión del usuario: el repo es la fuente de las skills propias, los guard hooks, los lanes con agentes de Orca y su merge gate, y la memoria de sesión de RSC Harness. No hay tablero de control: el estado de las tarjetas vive en un JSON interno que solo tocan el CLI, los lanes y el gate.

- [x] **#55** Quitar la web del tablero y el plugin de Orca.
- [x] **#56** Memoria de sesión copiada de RSC Harness 4.2.2 y cableada en `install`.
- [x] **#57** Roadmap y CLAUDE.md sin tablero de control; se descartan las fases pendientes de piloto, presupuesto de review, plugin y tablero web.
- [x] **#58** `factory update` y aviso de versión nueva en `doctor`: `install` guarda en `.prz-factory/.factory-managed` el commit instalado.
- [x] **#59** `factory delete <id> --yes`: borra una tarjeta solo cuando la persona lo pide; se niega con un claim en vuelo o con dependientes abiertos, y no reutiliza ids. Mergeada con la aprobación del usuario (toca `src/store.mjs`).
- [x] **#60** La escritura del tablero reintenta `EPERM`/`EACCES` al crear el lock y `EPERM`/`EACCES`/`EBUSY` en el `rename`, dentro del plazo del lock (CI de Windows en rojo).

## Pendiente fuera del código

- [x] Recorrer una tarjeta real con workers de Orca por el flujo nuevo (spec → build → panel → merge): tarjeta #6, ver Fase 8.
- [x] Ejecutar todas las evals con un agente real: ver Fase 13, paso 2b.
- [x] Instalar el plugin en Orca (ver "Plugin para Orca" en el README): instalado y aprobado el 2026-11-15 (`local.prz-factory-board` 0.1.0, panel "Factory board" en marcha).
- [x] Subir el repo a GitHub (PR #1).

## Fase 22 · Repaso con ponytail-review

Revisión del repositorio entero tras el error del tablero web (`ENOENT` en `factory-43/public/index.html`).

- [x] **#46** Solo un CLI que no corre en otro worktree del repo anuncia `serve.json`: el servidor de prueba de un builder ya no sustituye al tablero, y un worktree borrado no tumba `serve`.
- [x] **#47** `factory merge --human` solo salta el panel y la política en una tarjeta retenida con `merge-approval`: la regla la cumple el gate, no el skill.
- [x] **#48** `dispatch` deja de llamar a `orca terminal rename`, que siempre fallaba con los workers.
- [x] **#49** `factory show` escribe la ruta de cada captura en vez de `[object Object]`.
- [x] **#50** La línea de montaje parada se encoge a una franja en la web.
- [x] **#51** `serve` compara rutas con `fs.realpathSync.native`: la CI de Windows falla con el nombre corto `RUNNER~1`.
- [x] `.gitignore` no ignora `serve.json` ni `board.json`: el builder de #50 commiteó un `serve.json` de su tablero de prueba.
- [x] ~~El comentario del merge dice "aprobado por una persona" cuando se pasa `--human` sobre una tarjeta que no esperaba aprobación.~~ Descartada por el usuario (#53, 2026-12-02), junto con las tarjetas viejas del clon anterior (#26, #36 a #38).
- [x] Un paso de `factory dispatch` cortado entre `worker-start` y `recordDispatch` deja la reserva sin `dispatch` (pasó con #46): `status` debería señalarla.
